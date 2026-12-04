'use strict';

class AgreementService {
  constructor({ repository, accessService }) {
    if (
      !repository ||
      typeof repository.getAgreement !== 'function' ||
      typeof repository.listAgreements !== 'function' ||
      typeof repository.createAgreement !== 'function' ||
      typeof repository.updateAgreement !== 'function'
    ) {
      throw new TypeError('A valid agreement repository is required.');
    }

    if (
      !accessService ||
      typeof accessService.authorizeWorkspace !== 'function'
    ) {
      throw new TypeError('A valid workspace access service is required.');
    }

    this.repository = repository;
    this.accessService = accessService;
  }

  requireInput(input) {
    if (
      !input ||
      typeof input.userId !== 'string' ||
      !input.userId.trim() ||
      typeof input.organisationId !== 'string' ||
      !input.organisationId.trim() ||
      typeof input.workspaceId !== 'string' ||
      !input.workspaceId.trim()
    ) {
      throw new TypeError(
        'Authenticated user, organisation and workspace are required.'
      );
    }
  }

  async authorize(input, permission) {
    this.requireInput(input);

    return this.accessService.authorizeWorkspace(
      input.userId,
      input.organisationId,
      input.workspaceId,
      permission
    );
  }

  async getAgreement(input) {
    await this.authorize(input, 'agreement:read');

    return this.repository.getAgreement(
      input.organisationId,
      input.workspaceId,
      input.id
    );
  }

  async listAgreements(input) {
    await this.authorize(input, 'agreement:read');

    return this.repository.listAgreements(
      input.organisationId,
      input.workspaceId
    );
  }

  async createAgreement(input) {
    await this.authorize(input, 'agreement:manage');

    return this.repository.createAgreement({
      ...input,
      actorUserId: input.userId
    });
  }

  async updateAgreement(input) {
    await this.authorize(input, 'agreement:manage');

    return this.repository.updateAgreement({
      ...input,
      actorUserId: input.userId
    });
  }
}

module.exports = { AgreementService };
