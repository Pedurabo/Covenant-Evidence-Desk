'use strict';

const { IdentityAuthRepository } = require('./database/identity-auth-repository');
const { IdentityAuthService } = require('./identity-auth-service');
const { OrganisationAccessRepository } = require('./database/organisation-access-repository');
const { OrganisationAccessService } = require('./organisation-access-service');
const { SqlitePdfOwnershipRepository } = require('./database/sqlite-pdf-ownership-repository');
const { PostgresPdfOwnershipRepository } = require('./database/postgres-pdf-ownership-repository');
const { PdfOwnershipService } = require('./pdf-ownership-service');
const { SqliteWorkflowRepository } = require('./database/sqlite-workflow-repository');
const { PostgresWorkflowRepository } = require('./database/postgres-workflow-repository');
const { WorkflowService } = require('./workflow-service');
const { SqliteAgreementRepository } = require('./database/sqlite-agreement-repository');
const { PostgresAgreementRepository } = require('./database/postgres-agreement-repository');
const { AgreementService } = require('./agreement-service');
const { SqliteDocumentRepository } = require('./database/sqlite-document-repository');
const { PostgresDocumentRepository } = require('./database/postgres-document-repository');
const { DocumentService } = require('./document-service');

const SESSION_COOKIE = 'ced_session';

function createServerAccess({ driver, database }) {
  if (!['sqlite', 'postgres'].includes(driver)) {
    throw new TypeError('Unsupported database driver.');
  }

  if (!database) {
    throw new TypeError('A database connection is required.');
  }

  const identityRepository = new IdentityAuthRepository({
    driver,
    database
  });

  const identityService = new IdentityAuthService(identityRepository);

  const accessRepository = new OrganisationAccessRepository({
    driver,
    database
  });

  const accessService = new OrganisationAccessService(accessRepository, {
    organisationPermissions: {},
    workspacePermissions: {
      workspace_admin: [
        'pdf:read',
        'pdf:assign',
        'review:run',
        'obligation:read',
        'obligation:manage',
        'evidence:read',
        'evidence:submit',
        'evidence:review',
        'agreement:read',
        'agreement:manage',
        'document:read',
        'document:manage'
      ]
    }
  });

  const ownershipRepository = driver === 'sqlite'
    ? new SqlitePdfOwnershipRepository(database)
    : new PostgresPdfOwnershipRepository(database);

  const ownershipService = new PdfOwnershipService({
    repository: ownershipRepository,
    accessService
  });

  const workflowRepository = driver === 'sqlite'
    ? new SqliteWorkflowRepository(database)
    : new PostgresWorkflowRepository(database);



  const agreementRepository = driver === 'sqlite'
    ? new SqliteAgreementRepository(database)
    : new PostgresAgreementRepository(database);

  const agreementService = new AgreementService({
    repository: agreementRepository,
    accessService
  });

  const documentRepository = driver === 'sqlite'
    ? new SqliteDocumentRepository(database)
    : new PostgresDocumentRepository(database);

  const documentService = new DocumentService({
    repository: documentRepository,
    accessService,
    ownershipService
  });

  const workflowService = new WorkflowService({
    repository: workflowRepository,
    accessService,
    documentService
  });

  return Object.freeze({
    identityService,
    accessService,
    ownershipService,
    workflowService,
    agreementService,
    documentService
  });
}

function readSessionToken(request) {
  const header = request.headers.cookie;

  if (typeof header !== 'string' || !header) {
    return null;
  }

  for (const part of header.split(';')) {
    const separator = part.indexOf('=');

    if (separator < 0) continue;

    const name = part.slice(0, separator).trim();

    if (name !== SESSION_COOKIE) continue;

    const value = part.slice(separator + 1).trim();

    return /^[A-Za-z0-9_-]{40,60}$/.test(value)
      ? value
      : null;
  }

  return null;
}

function sessionCookie(token, expiresAt, now = Date.now()) {
  if (
    typeof token !== 'string' ||
    !/^[A-Za-z0-9_-]{40,60}$/.test(token)
  ) {
    throw new TypeError('A valid session token is required.');
  }

  const expiry = new Date(expiresAt).getTime();

  if (!Number.isFinite(expiry) || expiry <= now) {
    throw new TypeError('A valid future session expiry is required.');
  }

  const maxAge = Math.max(0, Math.floor((expiry - now) / 1000));

  return `${SESSION_COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

function clearedSessionCookie() {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}

function getWorkspaceContext(url) {
  const organisationId = url.searchParams.get('organisationId');
  const workspaceId = url.searchParams.get('workspaceId');

  if (
    !organisationId ||
    !organisationId.trim() ||
    !workspaceId ||
    !workspaceId.trim()
  ) {
    const error = new Error('Select an organisation and workspace.');
    error.statusCode = 400;
    throw error;
  }

  return Object.freeze({
    organisationId: organisationId.trim(),
    workspaceId: workspaceId.trim()
  });
}

module.exports = {
  SESSION_COOKIE,
  createServerAccess,
  readSessionToken,
  sessionCookie,
  clearedSessionCookie,
  getWorkspaceContext
};
