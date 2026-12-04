'use strict';

class PdfOwnershipService {
  constructor(options = {}) {
    if (
      !options.repository ||
      typeof options.repository.assign !== 'function' ||
      typeof options.repository.get !== 'function' ||
      typeof options.repository.list !== 'function' ||
      typeof options.repository.remove !== 'function'
    ) {
      throw new TypeError('A PDF ownership repository is required.');
    }

    if (
      !options.accessService ||
      typeof options.accessService.authorizeWorkspace !== 'function'
    ) {
      throw new TypeError('An organisation access service is required.');
    }

    this.repository = options.repository;
    this.accessService = options.accessService;
    this.clock = options.clock || (() => new Date());
  }

  async authorize(userId, organisationId, workspaceId, permission) {
    if (typeof userId !== 'string' || !userId.trim()) {
      throw new Error('An authenticated user ID is required.');
    }

    return this.accessService.authorizeWorkspace(
      userId,
      organisationId,
      workspaceId,
      permission
    );
  }

  async assign(input) {
    if (!input || typeof input !== 'object') {
      throw new TypeError('PDF ownership assignment details are required.');
    }

    await this.authorize(
      input.userId,
      input.organisationId,
      input.workspaceId,
      'pdf:assign'
    );

    return this.repository.assign(
      input.organisationId,
      input.workspaceId,
      input.sha256,
      input.userId,
      this.clock().toISOString()
    );
  }

  async get(input) {
    if (!input || typeof input !== 'object') {
      throw new TypeError('PDF ownership lookup details are required.');
    }

    await this.authorize(
      input.userId,
      input.organisationId,
      input.workspaceId,
      'pdf:read'
    );

    return this.repository.get(
      input.organisationId,
      input.workspaceId,
      input.sha256
    );
  }

  async list(input) {
    if (!input || typeof input !== 'object') {
      throw new TypeError('Workspace document listing details are required.');
    }

    await this.authorize(
      input.userId,
      input.organisationId,
      input.workspaceId,
      'pdf:read'
    );

    return this.repository.list(
      input.organisationId,
      input.workspaceId
    );
  }

  async remove(input) {
    if (!input || typeof input !== 'object') {
      throw new TypeError('PDF ownership removal details are required.');
    }

    await this.authorize(
      input.userId,
      input.organisationId,
      input.workspaceId,
      'pdf:assign'
    );

    return this.repository.remove(
      input.organisationId,
      input.workspaceId,
      input.sha256
    );
  }
}

module.exports = { PdfOwnershipService };