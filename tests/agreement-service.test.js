'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { AgreementService } = require('../agreement-service');
const { AuthorizationError } = require('../organisation-access-service');

function createHarness(options = {}) {
  const calls = [];

  const repository = {
    getAgreement: async (...args) => {
      calls.push(['getAgreement', ...args]);
      return options.agreement || null;
    },
    listAgreements: async (...args) => {
      calls.push(['listAgreements', ...args]);
      return [];
    },
    createAgreement: async input => {
      calls.push(['createAgreement', input]);
      return input;
    },
    updateAgreement: async input => {
      calls.push(['updateAgreement', input]);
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

  return {
    service: new AgreementService({ repository, accessService }),
    calls
  };
}

const scope = {
  userId: 'session-user-1',
  organisationId: 'org-1',
  workspaceId: 'workspace-1'
};

test('checks read permission before listing agreements', async () => {
  const { service, calls } = createHarness();

  await service.listAgreements(scope);

  assert.deepEqual(calls[0], [
    'authorizeWorkspace',
    'session-user-1',
    'org-1',
    'workspace-1',
    'agreement:read'
  ]);

  assert.deepEqual(calls[1], [
    'listAgreements',
    'org-1',
    'workspace-1'
  ]);
});

test('checks read permission before retrieving an agreement', async () => {
  const { service, calls } = createHarness({
    agreement: { id: 'agreement-1' }
  });

  await service.getAgreement({
    ...scope,
    id: 'agreement-1'
  });

  assert.deepEqual(calls[0], [
    'authorizeWorkspace',
    'session-user-1',
    'org-1',
    'workspace-1',
    'agreement:read'
  ]);

  assert.deepEqual(calls[1], [
    'getAgreement',
    'org-1',
    'workspace-1',
    'agreement-1'
  ]);
});

test('does not access the repository when authorization fails', async () => {
  const denial = new AuthorizationError('Permission denied.');
  const { service, calls } = createHarness({
    authorizationError: denial
  });

  await assert.rejects(
    service.listAgreements(scope),
    error => error === denial
  );

  assert.equal(
    calls.filter(call => call[0] !== 'authorizeWorkspace').length,
    0
  );
});

test('uses authenticated user as creator, overriding supplied actor identity', async () => {
  const { service, calls } = createHarness();

  await service.createAgreement({
    ...scope,
    actorUserId: 'spoofed-user',
    title: 'Service Agreement'
  });

  const call = calls.find(item => item[0] === 'createAgreement');

  assert.equal(call[1].actorUserId, 'session-user-1');
});

test('requires agreement manage permission before creation', async () => {
  const { service, calls } = createHarness();

  await service.createAgreement({
    ...scope,
    title: 'Service Agreement'
  });

  assert.deepEqual(calls[0], [
    'authorizeWorkspace',
    'session-user-1',
    'org-1',
    'workspace-1',
    'agreement:manage'
  ]);
});

test('uses authenticated user as updater, overriding supplied actor identity', async () => {
  const { service, calls } = createHarness();

  await service.updateAgreement({
    ...scope,
    id: 'agreement-1',
    actorUserId: 'spoofed-user',
    title: 'Updated Agreement'
  });

  const call = calls.find(item => item[0] === 'updateAgreement');

  assert.equal(call[1].actorUserId, 'session-user-1');
  assert.equal(call[1].id, 'agreement-1');
});

test('requires agreement manage permission before update', async () => {
  const { service, calls } = createHarness();

  await service.updateAgreement({
    ...scope,
    id: 'agreement-1',
    title: 'Updated Agreement'
  });

  assert.deepEqual(calls[0], [
    'authorizeWorkspace',
    'session-user-1',
    'org-1',
    'workspace-1',
    'agreement:manage'
  ]);
});

test('rejects missing authenticated workspace context', async () => {
  const { service, calls } = createHarness();

  await assert.rejects(
    service.listAgreements({
      userId: 'session-user-1',
      organisationId: 'org-1'
    }),
    TypeError
  );

  assert.equal(calls.length, 0);
});
