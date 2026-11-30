'use strict';

const { createHash } = require('node:crypto');
const { DocumentRegister } = require('./document-register');
const { extractPdf, MAX_PDF_BYTES } = require('./pdf-extractor');

const MAX_REPOSITORY_BYTES = 100 * 1024 * 1024;

class PdfRepository {
  constructor() {
    this.register = new DocumentRegister();
    this.sources = new Map();
    this.totalBytes = 0;
    this.importing = false;
  }

  async import(name, bytes) {
    if (
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 255 ||
      /[\\/\x00-\x1f\x7f]/.test(name) ||
      !/\.pdf$/i.test(name)
    ) {
      throw new Error('A valid PDF filename is required.');
    }

    if (!Buffer.isBuffer(bytes) || !bytes.length) {
      throw new Error('PDF content is required.');
    }

    if (bytes.length > MAX_PDF_BYTES) {
      throw new Error('PDF exceeds the import limit.');
    }

    if (this.importing) {
      throw new Error('Another PDF import is in progress.');
    }

    this.importing = true;

    try {
      const original = Buffer.from(bytes);

      const fingerprint = createHash('sha256')
        .update(original)
        .digest('hex');

      const existing = this.sources.get(fingerprint);

      if (existing) {
        const record = this.register.register(name, original);

        return {
          ...this.describe(record.documentId),
          duplicate: true
        };
      }

      if (
        this.totalBytes + original.length >
        MAX_REPOSITORY_BYTES
      ) {
        throw new Error('PDF repository capacity exceeded.');
      }

      const extraction = await extractPdf(original);

      if (extraction.fingerprint !== fingerprint) {
        throw new Error('PDF fingerprint integrity failure.');
      }

      const record = this.register.register(name, original);

      this.sources.set(record.documentId, {
        bytes: original,
        extraction
      });

      this.totalBytes += original.length;

      return {
        ...this.describe(record.documentId),
        duplicate: false
      };
    } finally {
      this.importing = false;
    }
  }

  describe(documentId) {
    const record = this.register.get(documentId);
    const source = this.sources.get(documentId);

    if (!record || !source) return null;

    const extraction = source.extraction;

    return {
      ...record,
      pageCount: extraction.pageCount,
      extractedPages: extraction.extractedPages,
      evidenceGaps: extraction.evidenceGaps,
      extractionStatus: extraction.extractionStatus,
      pages: extraction.pages.map(page => ({
        page: page.page,
        status: page.status
      }))
    };
  }

  list() {
    return this.register.list().map(
      record => this.describe(record.documentId)
    );
  }

  original(documentId) {
    const source = this.sources.get(documentId);

    return source
      ? Buffer.from(source.bytes)
      : null;
  }

  evidence(documentId) {
    const source = this.sources.get(documentId);

    return source
      ? structuredClone(source.extraction)
      : null;
  }
}

module.exports = {
  PdfRepository,
  MAX_REPOSITORY_BYTES
};
