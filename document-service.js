'use strict';

function requireInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('Document operation details are required.');
  }

  for (const field of ['userId', 'organisationId', 'workspaceId']) {
    if (typeof input[field] !== 'string' || !input[field].trim()) {
      throw new TypeError(`A valid ${field} is required.`);
    }
  }
}

function notFound(message) {
  const error = new Error(message);
  error.statusCode = 404;
  return error;
}

class DocumentService {
  constructor({ repository, accessService, ownershipService } = {}) {
    const methods = [
      'createDocument',
      'createVersion',
      'getDocument',
      'listDocuments',
      'getVersion'
    ];

    if (
      !repository ||
      methods.some(method => typeof repository[method] !== 'function')
    ) {
      throw new TypeError('A valid document repository is required.');
    }

    if (
      !accessService ||
      typeof accessService.authorizeWorkspace !== 'function'
    ) {
      throw new TypeError('A valid workspace access service is required.');
    }

    if (!ownershipService || typeof ownershipService.get !== 'function') {
      throw new TypeError('A valid PDF ownership service is required.');
    }

    this.repository = repository;
    this.accessService = accessService;
    this.ownershipService = ownershipService;
  }

  async authorize(input, permission) {
    requireInput(input);

    return this.accessService.authorizeWorkspace(
      input.userId,
      input.organisationId,
      input.workspaceId,
      permission
    );
  }

  async getDocument(input) {
    await this.authorize(input, 'document:read');

    return this.repository.getDocument(
      input.organisationId,
      input.workspaceId,
      input.id
    );
  }

  async listDocuments(input) {
    await this.authorize(input, 'document:read');

    return this.repository.listDocuments(
      input.organisationId,
      input.workspaceId
    );
  }

  async getVersion(input) {
    await this.authorize(input, 'document:read');

    return this.repository.getVersion(
      input.organisationId,
      input.workspaceId,
      input.id
    );
  }

  async getOwnedPdf(input) {
    const sha256 = input.sha256;

    if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new TypeError('A valid PDF SHA-256 fingerprint is required.');
    }

    const owned = await this.ownershipService.get({
      userId: input.userId,
      organisationId: input.organisationId,
      workspaceId: input.workspaceId,
      sha256
    });

    if (!owned) {
      throw notFound('The imported PDF was not found in this workspace.');
    }

    if (
      owned.organisationId !== input.organisationId ||
      owned.workspaceId !== input.workspaceId ||
      owned.fingerprint !== sha256 ||
      typeof owned.storageKey !== 'string' ||
      !owned.storageKey.trim() ||
      typeof owned.name !== 'string' ||
      !owned.name.trim() ||
      typeof owned.mediaType !== 'string' ||
      !Number.isSafeInteger(owned.sizeBytes) ||
      owned.sizeBytes <= 0
    ) {
      throw new Error('The workspace PDF ownership record is incomplete or inconsistent.');
    }

    return owned;
  }

  async createDocument(input) {
    await this.authorize(input, 'document:manage');

    const owned = await this.getOwnedPdf(input);

    return this.repository.createDocument({
      organisationId: input.organisationId,
      workspaceId: input.workspaceId,
      actorUserId: input.userId,
      title: input.title,
      sha256: owned.fingerprint,
      originalFilename: owned.name,
      mediaType: owned.mediaType,
      byteSize: owned.sizeBytes,
      storageKey: owned.storageKey
    });
  }

  async createVersion(input) {
    await this.authorize(input, 'document:manage');

    const document = await this.repository.getDocument(
      input.organisationId,
      input.workspaceId,
      input.documentId
    );

    if (!document) {
      throw notFound('The document was not found in this workspace.');
    }

    const owned = await this.getOwnedPdf(input);

    return this.repository.createVersion({
      organisationId: input.organisationId,
      workspaceId: input.workspaceId,
      actorUserId: input.userId,
      documentId: input.documentId,
      sha256: owned.fingerprint,
      originalFilename: owned.name,
      mediaType: owned.mediaType,
      byteSize: owned.sizeBytes,
      storageKey: owned.storageKey
    });
  }
}

module.exports = { DocumentService };
