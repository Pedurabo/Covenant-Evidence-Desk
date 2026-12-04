'use strict';

const { AuthorizationError } = require('./organisation-access-service');

function requireInput(input, label) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError(`${label} details are required.`);
  }

  for (const field of ['userId', 'organisationId', 'workspaceId']) {
    if (typeof input[field] !== 'string' || !input[field].trim()) {
      throw new TypeError(`A valid ${field} is required.`);
    }
  }
}

class WorkflowService {
  constructor(options = {}) {
    const methods = [
      'getObligation',
      'listObligations',
      'createObligation',
      'updateObligation',
      'getEvidence',
      'listEvidence',
      'createEvidence',
      'reviewEvidence'
    ];

    if (
      !options.repository ||
      methods.some(method =>
        typeof options.repository[method] !== 'function'
      )
    ) {
      throw new TypeError('A workflow repository is required.');
    }

    if (
      !options.accessService ||
      typeof options.accessService.authorizeWorkspace !== 'function'
    ) {
      throw new TypeError('An organisation access service is required.');
    }

    this.repository = options.repository;
    this.accessService = options.accessService;
    this.documentService = options.documentService || null;
  }

  async authorize(input, permission) {
    requireInput(input, 'Workflow operation');

    return this.accessService.authorizeWorkspace(
      input.userId,
      input.organisationId,
      input.workspaceId,
      permission
    );
  }

  async getObligation(input) {
    await this.authorize(input, 'obligation:read');

    return this.repository.getObligation(
      input.organisationId,
      input.workspaceId,
      input.id
    );
  }

  async listObligations(input) {
    await this.authorize(input, 'obligation:read');

    return this.repository.listObligations(
      input.organisationId,
      input.workspaceId
    );
  }

  async createObligation(input) {
    await this.authorize(input, 'obligation:manage');

    return this.repository.createObligation({
      ...input,
      actorUserId: input.userId
    });
  }

  async updateObligation(input) {
    await this.authorize(input, 'obligation:manage');

    return this.repository.updateObligation({
      ...input,
      actorUserId: input.userId
    });
  }

  async getEvidence(input) {
    await this.authorize(input, 'evidence:read');

    return this.repository.getEvidence(
      input.organisationId,
      input.workspaceId,
      input.id
    );
  }

  async listEvidence(input) {
    await this.authorize(input, 'evidence:read');

    return this.repository.listEvidence(
      input.organisationId,
      input.workspaceId,
      input.obligationId || null
    );
  }

  async createEvidence(input) {
    await this.authorize(input, 'evidence:submit');

    if (input.documentVersionId) {
      if (!this.documentService ||
          typeof this.documentService.getVersion !== 'function') {
        const error = new Error(
          'Document version validation is unavailable.'
        );
        error.statusCode = 503;
        throw error;
      }

      const version = await this.documentService.getVersion({
        userId: input.userId,
        organisationId: input.organisationId,
        workspaceId: input.workspaceId,
        id: input.documentVersionId
      });

      if (!version) {
        const error = new Error(
          'The document version was not found in this workspace.'
        );
        error.statusCode = 404;
        throw error;
      }
    }

    return this.repository.createEvidence({
      ...input,
      actorUserId: input.userId
    });
  }

  async reviewEvidence(input) {
    await this.authorize(input, 'evidence:review');

    const evidence = await this.repository.getEvidence(
      input.organisationId,
      input.workspaceId,
      input.id
    );

    if (!evidence) {
      const error = new Error('Evidence was not found in this workspace.');
      error.statusCode = 404;
      throw error;
    }

    if (evidence.submittedBy === input.userId) {
      throw new AuthorizationError(
        'Evidence submitters cannot review their own submissions.'
      );
    }

    return this.repository.reviewEvidence({
      ...input,
      reviewerUserId: input.userId
    });
  }
}

module.exports = { WorkflowService };

