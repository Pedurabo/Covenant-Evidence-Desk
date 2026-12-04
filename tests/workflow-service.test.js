'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { WorkflowService } = require('../workflow-service');
const { AuthorizationError } = require('../organisation-access-service');

function createHarness(options = {}) {
  const calls = [];
  const evidence = options.evidence === undefined
    ? { id: 'evidence-1', submittedBy: 'submitter-1' }
    : options.evidence;

  const repository = {
    getObligation: async (...args) => {
      calls.push(['getObligation', ...args]);
      return null;
    },
    listObligations: async (...args) => {
      calls.push(['listObligations', ...args]);
      return [];
    },
    createObligation: async input => {
      calls.push(['createObligation', input]);
      return input;
    },
    updateObligation: async input => {
      calls.push(['updateObligation', input]);
      return input;
    },
    getEvidence: async (...args) => {
      calls.push(['getEvidence', ...args]);
      return evidence;
    },
    listEvidence: async (...args) => {
      calls.push(['listEvidence', ...args]);
      return [];
    },
    createEvidence: async input => {
      calls.push(['createEvidence', input]);
      return input;
    },
    reviewEvidence: async input => {
      calls.push(['reviewEvidence', input]);
      return input;
    }
  };

  const accessService = {
    authorizeWorkspace: async (...args) => {
      calls.push(['authorizeWorkspace', ...args]);
      if (options.authorizationError) {
        throw options.authorizationError;
      }
      return { allowed: true };
    }
  };

  const documentService = options.documentService || {
    getVersion: async input => {
      calls.push(['getVersion', input]);
      return options.documentVersion === null
        ? null
        : { id: input.id };
    }
  };

  return {
    service: new WorkflowService({
      repository,
      accessService,
      documentService
    }),
    calls
  };
}

const scope = {
  userId: 'session-user-1',
  organisationId: 'org-1',
  workspaceId: 'workspace-1'
};

test('checks read permission before listing obligations', async () => {
  const { service, calls } = createHarness();

  await service.listObligations(scope);

  assert.deepEqual(calls[0], [
    'authorizeWorkspace',
    'session-user-1',
    'org-1',
    'workspace-1',
    'obligation:read'
  ]);
  assert.deepEqual(calls[1], [
    'listObligations',
    'org-1',
    'workspace-1'
  ]);
});

test('does not access the repository when workspace authorization fails', async () => {
  const denial = new AuthorizationError('Permission denied.');
  const { service, calls } = createHarness({
    authorizationError: denial
  });

  await assert.rejects(
    service.listObligations(scope),
    error => error === denial
  );

  assert.equal(
    calls.filter(call => call[0] !== 'authorizeWorkspace').length,
    0
  );
});

test('uses the authenticated user as obligation actor, overriding supplied actor identity', async () => {
  const { service, calls } = createHarness();

  await service.createObligation({
    ...scope,
    actorUserId: 'spoofed-user',
    reference: 'OBL-001',
    title: 'Submit annual report'
  });

  const call = calls.find(item => item[0] === 'createObligation');

  assert.equal(call[1].actorUserId, 'session-user-1');
});

test('uses the authenticated user as evidence submitter', async () => {
  const { service, calls } = createHarness();

  await service.createEvidence({
    ...scope,
    actorUserId: 'spoofed-user',
    submittedBy: 'spoofed-submitter',
    evidenceType: 'document',
    description: 'Supporting document'
  });

  const call = calls.find(item => item[0] === 'createEvidence');

  assert.equal(call[1].actorUserId, 'session-user-1');
});

test('prevents an evidence submitter from reviewing their own submission', async () => {
  const { service, calls } = createHarness({
    evidence: {
      id: 'evidence-1',
      submittedBy: 'session-user-1'
    }
  });

  await assert.rejects(
    service.reviewEvidence({
      ...scope,
      id: 'evidence-1',
      status: 'verified'
    }),
    error => {
      assert.ok(error instanceof AuthorizationError);
      assert.equal(error.statusCode, 403);
      return true;
    }
  );

  assert.equal(
    calls.some(call => call[0] === 'reviewEvidence'),
    false
  );
});

test('uses the authenticated user as reviewer for another user’s evidence', async () => {
  const { service, calls } = createHarness({
    evidence: {
      id: 'evidence-1',
      submittedBy: 'another-user'
    }
  });

  await service.reviewEvidence({
    ...scope,
    id: 'evidence-1',
    reviewerUserId: 'spoofed-reviewer',
    status: 'verified',
    reviewNote: 'Evidence checked'
  });

  const call = calls.find(item => item[0] === 'reviewEvidence');

  assert.equal(call[1].reviewerUserId, 'session-user-1');
  assert.equal(call[1].status, 'verified');
});

test('returns not found when evidence is outside the requested workspace', async () => {
  const { service, calls } = createHarness({ evidence: null });

  await assert.rejects(
    service.reviewEvidence({
      ...scope,
      id: 'missing-evidence',
      status: 'verified'
    }),
    error => error.statusCode === 404
  );

  assert.equal(
    calls.some(call => call[0] === 'reviewEvidence'),
    false
  );
});
test('validates an attached document version before creating evidence', async () => {
  const { service, calls } = createHarness();

  await service.createEvidence({
    ...scope,
    documentVersionId: 'version-1',
    evidenceType: 'document',
    description: 'Signed agreement'
  });

  const versionCall = calls.find(call => call[0] === 'getVersion');
  const evidenceCall = calls.find(call => call[0] === 'createEvidence');

  assert.deepEqual(versionCall[1], {
    userId: scope.userId,
    organisationId: scope.organisationId,
    workspaceId: scope.workspaceId,
    id: 'version-1'
  });
  assert.ok(
    calls.findIndex(call => call[0] === 'getVersion') <
    calls.findIndex(call => call[0] === 'createEvidence')
  );
  assert.equal(evidenceCall[1].actorUserId, scope.userId);
});

test('rejects evidence when its document version is absent from the workspace', async () => {
  const { service, calls } = createHarness({
    documentVersion: null
  });

  await assert.rejects(
    service.createEvidence({
      ...scope,
      documentVersionId: 'missing-version',
      description: 'Supporting evidence'
    }),
    error => error.statusCode === 404
  );

  assert.equal(
    calls.filter(call => call[0] === 'createEvidence').length,
    0
  );
});

test('fails closed when a document version is supplied without a document service', async () => {
  const repository = {
    getObligation: async () => null,
    listObligations: async () => [],
    createObligation: async input => input,
    updateObligation: async input => input,
    getEvidence: async () => null,
    listEvidence: async () => [],
    createEvidence: async input => input,
    reviewEvidence: async input => input
  };

  const accessService = {
    authorizeWorkspace: async () => ({ allowed: true })
  };

  const service = new WorkflowService({ repository, accessService });

  await assert.rejects(
    service.createEvidence({
      ...scope,
      documentVersionId: 'version-1',
      description: 'Supporting evidence'
    }),
    error => error.statusCode === 503
  );
});

