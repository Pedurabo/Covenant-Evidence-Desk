'use strict';

const { PdfContentRepository } =
  require('./pdf-content-repository');

const { PostgresPdfContentRepository } =
  require('./postgres-pdf-content-repository');

function createPdfContentRepository(options = {}) {
  const { driver, database } = options;

  if (!database) {
    throw new TypeError('A database instance is required.');
  }

  let repository;

  if (driver === 'sqlite') {
    repository = new PdfContentRepository(database);
  } else if (driver === 'postgres') {
    repository = new PostgresPdfContentRepository(database);
  } else {
    throw new Error(
      'Unsupported PDF repository driver. Use sqlite or postgres.'
    );
  }

  return Object.freeze({
    async register(record) {
      return repository.register(record);
    },

    async get(sha256) {
      return repository.get(sha256);
    },

    async list() {
      return repository.list();
    },

    async reconcile(records) {
      return repository.reconcile(records);
    }
  });
}

module.exports = { createPdfContentRepository };