
'use strict';

const { withTransaction } = require('./sqlite-transaction');

class PdfContentRepository {
  constructor(database) {
    if (!database || typeof database.prepare !== 'function') {
      throw new Error('A SQLite database handle is required.');
    }

    this.database = database;
  }

  register(record) {
    if (!record || !/^[a-f0-9]{64}$/.test(record.documentId || '')) {
      throw new Error('A valid PDF document fingerprint is required.');
    }

    if (
      record.fingerprint !== record.documentId ||
      !Number.isSafeInteger(record.sizeBytes) ||
      record.sizeBytes <= 0 ||
      typeof record.name !== 'string' ||
      !record.name.trim() ||
      record.name.length > 255 ||
      !Array.isArray(record.filenames) ||
      !record.filenames.length ||
      !record.filenames.every(name =>
        typeof name === 'string' && name.trim() && name.length <= 255
      ) ||
      typeof record.importedAt !== 'string' ||
      !Number.isFinite(Date.parse(record.importedAt))
    ) {
      throw new Error('Invalid PDF content metadata.');
    }

    const storageKey =
      'documents/' + record.documentId + '/original.pdf';

    this.database.prepare(
      "INSERT INTO pdf_content_objects " +
      "(sha256, original_filename, filenames_json, media_type, byte_size, storage_key, imported_at) " +
      "VALUES (?, ?, ?, 'application/pdf', ?, ?, ?) " +
      "ON CONFLICT(sha256) DO UPDATE SET " +
      "original_filename = excluded.original_filename, " +
      "filenames_json = excluded.filenames_json, " +
      "byte_size = excluded.byte_size, " +
      "storage_key = excluded.storage_key"
    ).run(
      record.documentId,
      record.name,
      JSON.stringify([...new Set(record.filenames)]),
      record.sizeBytes,
      storageKey,
      record.importedAt
    );

    return this.get(record.documentId);
  }

  get(sha256) {
    const row = this.database.prepare(
      'SELECT * FROM pdf_content_objects WHERE sha256 = ?'
    ).get(sha256);

    if (!row) return null;

    return {
      documentId: row.sha256,
      fingerprint: row.sha256,
      name: row.original_filename,
      filenames: JSON.parse(row.filenames_json),
      format: 'PDF',
      mediaType: row.media_type,
      sizeBytes: row.byte_size,
      storageKey: row.storage_key,
      importedAt: row.imported_at
    };
  }

  list() {
    return this.database.prepare(
      'SELECT sha256 FROM pdf_content_objects ORDER BY imported_at, sha256'
    ).all().map(row => this.get(row.sha256));
  }

  reconcile(records) {
    if (!Array.isArray(records)) {
      throw new Error('PDF repository records must be an array.');
    }

    withTransaction(this.database, database => {
      for (const record of records) {
        this.register(record);
      }
    });

    return this.list();
  }
}

module.exports = { PdfContentRepository };
