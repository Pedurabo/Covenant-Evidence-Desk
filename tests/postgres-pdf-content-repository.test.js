'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const { createPostgresDatabase } =
  require('../database/postgres-database');

const { PostgresPdfContentRepository } =
  require('../database/postgres-pdf-content-repository');

test('PostgreSQL PDF repository integration', {
  skip: !process.env.CED_DATABASE_URL
}, async t => {
  const database = createPostgresDatabase({
    connectionString: process.env.CED_DATABASE_URL,
    poolOptions: { max: 2 }
  });

  const repository = new PostgresPdfContentRepository(database);
  const cleanupHashes = [];

  function makeRecord(label) {
    const sha256 = crypto.createHash('sha256')
      .update(crypto.randomUUID() + label)
      .digest('hex');

    cleanupHashes.push(sha256);

    return {
      documentId: sha256,
      fingerprint: sha256,
      name: label + '.pdf',
      filenames: [label + '.pdf'],
      sizeBytes: 1024,
      importedAt: new Date().toISOString()
    };
  }

  t.after(async () => {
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
  });

  await t.test('registers and retrieves PDF metadata', async () => {
    const record = makeRecord('integration-register');
    const registered = await repository.register(record);
    const retrieved = await repository.get(record.documentId);

    assert.equal(registered.documentId, record.documentId);
    assert.deepEqual(retrieved, registered);
    assert.equal(retrieved.format, 'PDF');
    assert.equal(retrieved.mediaType, 'application/pdf');
  });

  await t.test('updates duplicate filenames without duplicating content', async () => {
    const record = makeRecord('integration-duplicate');
    await repository.register(record);

    const updated = await repository.register({
      ...record,
      name: 'integration-renamed.pdf',
      filenames: [...record.filenames, 'integration-renamed.pdf']
    });

    assert.equal(updated.name, 'integration-renamed.pdf');
    assert.deepEqual(
      updated.filenames.sort(),
      [record.name, 'integration-renamed.pdf'].sort()
    );

    const result = await database.query(
      'SELECT COUNT(*)::int AS count FROM pdf_content_objects WHERE sha256 = $1',
      [record.documentId]
    );

    assert.equal(result.rows[0].count, 1);
  });

  await t.test('returns null for an unknown fingerprint', async () => {
    const unknown = crypto.createHash('sha256')
      .update(crypto.randomUUID())
      .digest('hex');

    assert.equal(await repository.get(unknown), null);
  });

  await t.test('lists registered records', async () => {
    const first = makeRecord('integration-list-first');
    const second = makeRecord('integration-list-second');

    await repository.register(first);
    await repository.register(second);

    const records = await repository.list();
    const ids = records.map(record => record.documentId);

    assert.ok(ids.includes(first.documentId));
    assert.ok(ids.includes(second.documentId));
  });

  await t.test('reconciles filesystem records', async () => {
    const first = makeRecord('integration-reconcile-first');
    const second = makeRecord('integration-reconcile-second');

    const records = await repository.reconcile([first, second]);

    assert.ok(records.some(row => row.documentId === first.documentId));
    assert.ok(records.some(row => row.documentId === second.documentId));
  });

  await t.test('rolls back failed reconciliation', async () => {
    const valid = makeRecord('integration-rollback-valid');
    const invalid = makeRecord('integration-rollback-invalid');
    invalid.name = '';

    await assert.rejects(
      () => repository.reconcile([valid, invalid]),
      /filename/
    );

    assert.equal(await repository.get(valid.documentId), null);
  });
});