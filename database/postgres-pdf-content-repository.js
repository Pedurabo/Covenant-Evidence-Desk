'use strict';

const STORAGE_KEY_PREFIX = 'documents/';

function validateRecord(record) {
  if (!record || typeof record !== 'object') {
    throw new TypeError('A PDF repository record is required.');
  }

  const sha256 = record.documentId || record.fingerprint;

  if (
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256) ||
    record.fingerprint !== sha256
  ) {
    throw new Error('A valid matching PDF SHA-256 fingerprint is required.');
  }

  if (
    !Number.isSafeInteger(record.sizeBytes) ||
    record.sizeBytes <= 0
  ) {
    throw new Error('PDF size must be a positive safe integer.');
  }

  if (
    typeof record.name !== 'string' ||
    record.name.trim().length < 1 ||
    record.name.trim().length > 255
  ) {
    throw new Error('PDF filename must contain 1 to 255 characters.');
  }

  if (
    !Array.isArray(record.filenames) ||
    record.filenames.some(name =>
      typeof name !== 'string' ||
      name.trim().length < 1 ||
      name.trim().length > 255
    )
  ) {
    throw new Error('PDF filenames must be an array of valid filenames.');
  }

  if (
    typeof record.importedAt !== 'string' ||
    !record.importedAt.trim()
  ) {
    throw new Error('PDF import timestamp is required.');
  }

  return {
    sha256,
    name: record.name.trim(),
    filenames: [...new Set(
      [record.name, ...record.filenames]
        .map(name => name.trim())
    )],
    sizeBytes: record.sizeBytes,
    importedAt: record.importedAt,
    storageKey: STORAGE_KEY_PREFIX + sha256 + '/original.pdf'
  };
}

function mapRow(row) {
  if (!row) return null;

  return {
    documentId: row.sha256,
    fingerprint: row.sha256,
    name: row.original_filename,
    filenames: JSON.parse(row.filenames_json),
    format: 'PDF',
    mediaType: row.media_type,
    sizeBytes: Number(row.byte_size),
    storageKey: row.storage_key,
    importedAt: row.imported_at
  };
}

class PostgresPdfContentRepository {
  constructor(database) {
    if (
      !database ||
      typeof database.query !== 'function' ||
      typeof database.withTransaction !== 'function'
    ) {
      throw new TypeError(
        'A PostgreSQL database adapter is required.'
      );
    }

    this.database = database;
  }

  async registerWithClient(client, record) {
    const input = validateRecord(record);

    const existingResult = await client.query(
      `SELECT *
       FROM pdf_content_objects
       WHERE sha256 = $1
       FOR UPDATE`,
      [input.sha256]
    );

    const existing = existingResult.rows[0];

    if (existing) {
      if (
        Number(existing.byte_size) !== input.sizeBytes ||
        existing.storage_key !== input.storageKey
      ) {
        throw new Error(
          'Existing PDF fingerprint metadata does not match the imported content.'
        );
      }
    }

    const filenames = [...new Set([
      ...(existing ? JSON.parse(existing.filenames_json) : []),
      ...input.filenames
    ])];

    await client.query(
      `INSERT INTO pdf_content_objects (
         sha256,
         original_filename,
         filenames_json,
         media_type,
         byte_size,
         storage_key,
         imported_at
       )
       VALUES ($1, $2, $3, 'application/pdf', $4, $5, $6)
       ON CONFLICT (sha256)
       DO UPDATE SET
         original_filename = EXCLUDED.original_filename,
         filenames_json = EXCLUDED.filenames_json`,
      [
        input.sha256,
        input.name,
        JSON.stringify(filenames),
        input.sizeBytes,
        input.storageKey,
        input.importedAt
      ]
    );

    const result = await client.query(
      'SELECT * FROM pdf_content_objects WHERE sha256 = $1',
      [input.sha256]
    );

    return mapRow(result.rows[0]);
  }

  async register(record) {
    return this.database.withTransaction(async client => {
      return this.registerWithClient(client, record);
    });
  }

  async get(sha256) {
    if (
      typeof sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(sha256)
    ) {
      throw new Error('A valid PDF SHA-256 fingerprint is required.');
    }

    const result = await this.database.query(
      'SELECT * FROM pdf_content_objects WHERE sha256 = $1',
      [sha256]
    );

    return mapRow(result.rows[0]);
  }

  async list() {
    const result = await this.database.query(
      `SELECT *
       FROM pdf_content_objects
       ORDER BY imported_at, sha256`
    );

    return result.rows.map(mapRow);
  }

  async reconcile(records) {
    if (!Array.isArray(records)) {
      throw new Error('PDF repository records must be an array.');
    }

    await this.database.withTransaction(async client => {
      for (const record of records) {
        await this.registerWithClient(client, record);
      }
    });

    return this.list();
  }
}

module.exports = { PostgresPdfContentRepository };