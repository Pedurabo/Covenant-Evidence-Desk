'use strict';

const { createHash } = require('node:crypto');
const { extname } = require('node:path');

class DocumentRegister {
  constructor() {
    this.records = new Map();
  }

  register(name, bytes) {
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('Document filename is required.');
    }

    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new Error('Document content must be a non-empty Buffer.');
    }

    const extension = extname(name).toLowerCase();

    if (!['.pdf', '.txt'].includes(extension)) {
      throw new Error('Unsupported document format.');
    }

    const fingerprint = createHash('sha256')
      .update(bytes)
      .digest('hex');

    const documentId = fingerprint;
    const existing = this.records.get(documentId);

    if (existing) {
      if (!existing.filenames.includes(name)) {
        existing.filenames.push(name);
      }

      return {
        ...structuredClone(existing),
        duplicate: true
      };
    }

    const record = {
      documentId,
      name,
      filenames: [name],
      format: extension.slice(1).toUpperCase(),
      fingerprint,
      sizeBytes: bytes.length,
      pageCount: null,
      extractionStatus: 'PENDING',
      importedAt: new Date().toISOString()
    };

    this.records.set(documentId, record);

    return {
      ...structuredClone(record),
      duplicate: false
    };
  }

  get(documentId) {
    const record = this.records.get(documentId);
    return record ? structuredClone(record) : null;
  }

  list() {
    return Array.from(
      this.records.values(),
      record => structuredClone(record)
    );
  }

  count() {
    return this.records.size;
  }
}

module.exports = { DocumentRegister };
