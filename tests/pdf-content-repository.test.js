
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { openDatabase } = require('../database/sqlite-database');
const { PdfContentRepository } = require('../database/pdf-content-repository');

function makeRecord(overrides = {}) {
  const fingerprint = 'a'.repeat(64);

  return {
    documentId: fingerprint,
    fingerprint,
    name: 'agreement.pdf',
    filenames: ['agreement.pdf'],
    sizeBytes: 4096,
    importedAt: '2026-12-03T10:00:00.000Z',
    ...overrides
  };
}

function setup() {
  const database = openDatabase({ filename: ':memory:' });
  return {
    database,
    repository: new PdfContentRepository(database)
  };
}

test('registers and retrieves PDF content metadata', () => {
  const { database, repository } = setup();

  try {
    const saved = repository.register(makeRecord());

    assert.equal(saved.documentId, 'a'.repeat(64));
    assert.equal(saved.sizeBytes, 4096);
    assert.equal(
      saved.storageKey,
      'documents/' + 'a'.repeat(64) + '/original.pdf'
    );
    assert.deepEqual(saved.filenames, ['agreement.pdf']);
  } finally {
    database.close();
  }
});

test('duplicate registration updates filenames without duplicating content', () => {
  const { database, repository } = setup();

  try {
    repository.register(makeRecord());

    const updated = repository.register(makeRecord({
      filenames: ['agreement.pdf', 'renamed-agreement.pdf']
    }));

    assert.deepEqual(
      updated.filenames,
      ['agreement.pdf', 'renamed-agreement.pdf']
    );
    assert.equal(repository.list().length, 1);
  } finally {
    database.close();
  }
});

test('rejects invalid fingerprints and metadata', () => {
  const { database, repository } = setup();

  try {
    assert.throws(
      () => repository.register(makeRecord({ fingerprint: 'invalid' })),
      /Invalid PDF content metadata/
    );

    assert.throws(
      () => repository.register(makeRecord({ sizeBytes: 0 })),
      /Invalid PDF content metadata/
    );

    assert.equal(repository.list().length, 0);
  } finally {
    database.close();
  }
});

test('reconciliation registers recovered filesystem records transactionally', () => {
  const { database, repository } = setup();

  try {
    const first = makeRecord();
    const secondHash = 'b'.repeat(64);

    const second = makeRecord({
      documentId: secondHash,
      fingerprint: secondHash,
      name: 'second.pdf',
      filenames: ['second.pdf']
    });

    const result = repository.reconcile([first, second]);

    assert.equal(result.length, 2);
    assert.equal(repository.get(secondHash).name, 'second.pdf');
  } finally {
    database.close();
  }
});

test('failed reconciliation rolls back the entire catalog update', () => {
  const { database, repository } = setup();

  try {
    const first = makeRecord();
    const invalid = makeRecord({
      documentId: 'not-a-fingerprint',
      fingerprint: 'not-a-fingerprint'
    });

    assert.throws(
      () => repository.reconcile([first, invalid]),
      /valid PDF document fingerprint/
    );

    assert.equal(repository.list().length, 0);
  } finally {
    database.close();
  }
});
