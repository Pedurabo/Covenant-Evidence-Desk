'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DocumentService } = require('../document-service');
const { AuthorizationError } = require('../organisation-access-service');

const scope = {
  userId: 'authenticated-user',
  organisationId: 'org-1',
  workspaceId: 'workspace-1'
};

const sha256 = 'a'.repeat(64);

function createHarness(overrides = {}) {
  const calls = [];
  const repository = {
    createDocument: async input => {
      calls.push(['createDocument', input]);
      return { id: 'doc-1', ...input };
    },
    createVersion: async input => {
      calls.push(['createVersion', input]);
      return { id: 'version-2', ...input };
    },
    getDocument: async (...args) => {
      calls.push(['getDocument', ...args]);
      return { id: 'doc-1', status: 'active', versions: [] };
    },
    listDocuments: async (...args) => {
      calls.push(['listDocuments', ...args]);
      return [];
    },
    getVersion: async (...args) => {
      calls.push(['getVersion', ...args]);
      return { id: args[2] };
    },
    ...overrides.repository
  };

  const accessService = {
    authorizeWorkspace: async (...args) => {
      calls.push(['authorizeWorkspace', ...args]);
      if (overrides.deny) throw new AuthorizationError('Permission denied.');
    }
  };

  const ownershipRecord = {
    documentId: sha256,
    fingerprint: sha256,
    name: 'agreement.pdf',
    mediaType: 'application/pdf',
    sizeBytes: 4096,
    storageKey: `documents/${sha256}/original.pdf`,
    organisationId: scope.organisationId,
    workspaceId: scope.workspaceId
  };

  const ownershipService = {
    get: async input => {
      calls.push(['ownershipGet', input]);
      return overrides.ownership === undefined
        ? ownershipRecord
        : overrides.ownership;
    }
  };

  return {
    service: new DocumentService({
      repository,
      accessService,
      ownershipService
    }),
    calls
  };
}

test('requires valid repository, access and ownership services', () => {
  assert.throws(() => new DocumentService(), /document repository/i);

  assert.throws(() => new DocumentService({
    repository: {
      createDocument() {}, createVersion() {}, getDocument() {},
      listDocuments() {}, getVersion() {}
    }
  }), /workspace access service/i);
});

test('authorizes document reads before repository access', async () => {
  const { service, calls } = createHarness();

  await service.listDocuments(scope);

  assert.deepEqual(calls[0], [
    'authorizeWorkspace',
    scope.userId,
    scope.organisationId,
    scope.workspaceId,
    'document:read'
  ]);
  assert.equal(calls[1][0], 'listDocuments');
});

test('rejects unauthorized reads before repository access', async () => {
  const { service, calls } = createHarness({ deny: true });

  await assert.rejects(
    service.listDocuments(scope),
    AuthorizationError
  );

  assert.equal(calls.filter(call => call[0] === 'listDocuments').length, 0);
});

test('creates a document using authenticated identity and owned PDF metadata', async () => {
  const { service, calls } = createHarness();

  await service.createDocument({
    ...scope,
    title: 'Supplier agreement',
    sha256,
    actorUserId: 'spoofed-user',
    originalFilename: 'spoofed.pdf',
    storageKey: 'untrusted/path.pdf',
    byteSize: 1
  });

  const saved = calls.find(call => call[0] === 'createDocument')[1];

  assert.equal(saved.actorUserId, scope.userId);
  assert.equal(saved.sha256, sha256);
  assert.equal(saved.originalFilename, 'agreement.pdf');
  assert.equal(saved.storageKey, `documents/${sha256}/original.pdf`);
  assert.equal(saved.byteSize, 4096);
  assert.equal(saved.mediaType, 'application/pdf');
});

test('requires an owned PDF before creating a document', async () => {
  const { service, calls } = createHarness({ ownership: null });

  await assert.rejects(
    service.createDocument({ ...scope, title: 'Unowned PDF', sha256 }),
    error => error.statusCode === 404
  );

  assert.equal(calls.filter(call => call[0] === 'createDocument').length, 0);
});

test('rejects inconsistent ownership metadata', async () => {
  const { service, calls } = createHarness({
    ownership: {
      fingerprint: sha256,
      organisationId: scope.organisationId,
      workspaceId: scope.workspaceId,
      name: 'file.pdf',
      mediaType: 'application/pdf',
      sizeBytes: 20,
      storageKey: ''
    }
  });

  await assert.rejects(
    service.createDocument({ ...scope, title: 'Invalid metadata', sha256 }),
    /ownership record is incomplete/
  );

  assert.equal(calls.filter(call => call[0] === 'createDocument').length, 0);
});

test('creates a new version only for an existing workspace document', async () => {
  const { service, calls } = createHarness();

  await service.createVersion({
    ...scope,
    documentId: 'doc-1',
    sha256
  });

  const saved = calls.find(call => call[0] === 'createVersion')[1];

  assert.equal(saved.actorUserId, scope.userId);
  assert.equal(saved.documentId, 'doc-1');
  assert.equal(saved.originalFilename, 'agreement.pdf');
  assert.equal(saved.storageKey, `documents/${sha256}/original.pdf`);
});

test('rejects version creation when the document is absent', async () => {
  const { service, calls } = createHarness({
    repository: {
      getDocument: async () => null
    }
  });

  await assert.rejects(
    service.createVersion({
      ...scope,
      documentId: 'missing',
      sha256
    }),
    error => error.statusCode === 404
  );

  assert.equal(calls.filter(call => call[0] === 'ownershipGet').length, 0);
  assert.equal(calls.filter(call => call[0] === 'createVersion').length, 0);
});

test('retrieves a version within the authenticated workspace scope', async () => {
  const { service, calls } = createHarness();

  await service.getVersion({ ...scope, id: 'version-1' });

  assert.deepEqual(calls[0], [
    'authorizeWorkspace',
    scope.userId,
    scope.organisationId,
    scope.workspaceId,
    'document:read'
  ]);
  assert.deepEqual(calls[1], [
    'getVersion',
    scope.organisationId,
    scope.workspaceId,
    'version-1'
  ]);
});
