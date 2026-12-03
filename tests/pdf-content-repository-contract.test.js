'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { openDatabase } =
  require('../database/sqlite-database');

const { createPostgresDatabase } =
  require('../database/postgres-database');

const { createPdfContentRepository } =
  require('../database/pdf-content-repository-factory');

function makeRecord(label) {
  const sha256 = crypto.createHash('sha256')
    .update(crypto.randomUUID() + label)
    .digest('hex');

  return {
    documentId: sha256,
    fingerprint: sha256,
    name: label + '.pdf',
    filenames: [label + '.pdf'],
    sizeBytes: 2048,
    importedAt: new Date().toISOString()
  };
}

async function verifyRepositoryContract(repository, label, onRecord = () => {}) {
  const first = makeRecord(label + '-first');
  const second = makeRecord(label + '-second');
  onRecord(first);
  onRecord(second);

  const registered = await repository.register(first);

  assert.equal(registered.documentId, first.documentId);
  assert.deepEqual(
    await repository.get(first.documentId),
    registered
  );

  const duplicate = await repository.register({
    ...first,
    name: label + '-renamed.pdf',
    filenames: [...first.filenames, label + '-renamed.pdf']
  });

  assert.equal(duplicate.name, label + '-renamed.pdf');
  assert.ok(
    duplicate.filenames.includes(label + '-renamed.pdf')
  );

  assert.equal(
    await repository.get('0'.repeat(64)),
    null
  );

  const reconciled = await repository.reconcile([second]);

  assert.ok(
    reconciled.some(row => row.documentId === second.documentId)
  );

  const listed = await repository.list();

  assert.ok(
    listed.some(row => row.documentId === first.documentId)
  );

  assert.ok(
    listed.some(row => row.documentId === second.documentId)
  );
}

test('SQLite and PostgreSQL repository selection', async t => {
  await t.test('rejects unsupported drivers', () => {
    assert.throws(
      () => createPdfContentRepository({
        driver: 'unknown',
        database: {}
      }),
      /Unsupported PDF repository driver/
    );
  });

  await t.test('requires a database instance', () => {
    assert.throws(
      () => createPdfContentRepository({ driver: 'sqlite' }),
      /database instance is required/
    );
  });

  await t.test('SQLite implements the asynchronous repository contract', async t => {
    const database = openDatabase({ filename: ':memory:' });

    t.after(() => database.close());

    const repository = createPdfContentRepository({
      driver: 'sqlite',
      database
    });

    await verifyRepositoryContract(repository, 'sqlite-contract');
  });

  await t.test('PostgreSQL implements the asynchronous repository contract', {
    skip: !process.env.CED_DATABASE_URL
  }, async t => {
    const database = createPostgresDatabase({
      connectionString: process.env.CED_DATABASE_URL,
      poolOptions: { max: 2 }
    });

    const repository = createPdfContentRepository({
      driver: 'postgres',
      database
    });

    const cleanupHashes = [];
    try {
      await verifyRepositoryContract(
        repository,
        'postgres-contract',
        record => cleanupHashes.push(record.documentId)
      );
    } finally {
      try {
        if (cleanupHashes.length) {
          await database.query(
            'DELETE FROM pdf_content_objects WHERE sha256 = ANY($1::text[])',
            [cleanupHashes]
          );
        }
      } finally {
        await database.close();
      }
    }
  });
});