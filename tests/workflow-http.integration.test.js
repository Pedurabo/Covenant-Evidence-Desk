'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { createAccessHttpHandler } = require('../server-http-access');

const token = 'a'.repeat(43);

async function startTestServer() {
  const calls = [];

  const serverAccess = {
    identityService: {
      async validateSession(value) {
        return value === token
          ? { id: 'authenticated-user', email: 'test@example.com' }
          : null;
      }
    },
    accessService: {
      async listActiveWorkspaces() {
        return [];
      }
    },
    ownershipService: {
      async list() { return []; },
      async get() { return null; },
      async assign() {}
    },
    workflowService: {
      async listObligations(input) {
        calls.push({ method: 'listObligations', input });
        return [];
      },
      async createObligation(input) {
        calls.push({ method: 'createObligation', input });
        return { id: 'obligation-1', ...input };
      },
      async getObligation(input) {
        calls.push({ method: 'getObligation', input });
        return null;
      },
      async updateObligation(input) {
        calls.push({ method: 'updateObligation', input });
        return input;
      },
      async listEvidence(input) {
        calls.push({ method: 'listEvidence', input });
        return [];
      },
      async createEvidence(input) {
        calls.push({ method: 'createEvidence', input });
        return { id: 'evidence-1', ...input };
      },
      async getEvidence(input) {
        calls.push({ method: 'getEvidence', input });
        return null;
      },
      async reviewEvidence(input) {
        calls.push({ method: 'reviewEvidence', input });
        return input;
      }
    }
  };

  let handler;

  const server = http.createServer(async (request, response) => {
    await handler(
      request,
      response,
      new URL(request.url, `http://127.0.0.1:${server.address().port}`)
    );
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  handler = createAccessHttpHandler({
    serverAccess,
    pdfRepository: {},
    pdfContentRepository: {},
    review: () => ({}),
    origin: baseUrl,
    maxPdfBytes: 1024 * 1024
  });

  return {
    server,
    baseUrl,
    origin: baseUrl,
    calls
  };
}

async function withServer(callback) {
  const context = await startTestServer();

  try {
    await callback(context);
  } finally {
    await new Promise((resolve, reject) => {
      context.server.close(error => error ? reject(error) : resolve());
    });
  }
}

test('workflow HTTP routes reject requests without an authenticated session', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await fetch(
      `${baseUrl}/api/obligations?organisationId=org-1&workspaceId=workspace-1`
    );

    assert.equal(response.status, 401);
    assert.match((await response.json()).error, /authentication/i);
  });
});

test('workflow HTTP routes require organisation and workspace context', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/obligations`, {
      headers: {
        Cookie: `ced_session=${token}`
      }
    });

    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /organisation and workspace/i);
  });
});

test('workflow mutations reject requests from a different origin', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/obligations?organisationId=org-1&workspaceId=workspace-1`,
      {
        method: 'POST',
        headers: {
          Cookie: `ced_session=${token}`,
          Origin: 'http://untrusted.example',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          reference: 'OBL-001',
          title: 'Test obligation'
        })
      }
    );

    assert.equal(response.status, 403);
    assert.equal(calls.length, 0);
  });
});

test('obligation creation uses session identity and URL workspace scope', async () => {
  await withServer(async ({ baseUrl, origin, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/obligations?organisationId=org-1&workspaceId=workspace-1`,
      {
        method: 'POST',
        headers: {
          Cookie: `ced_session=${token}`,
          Origin: origin,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          organisationId: 'spoofed-org',
          workspaceId: 'spoofed-workspace',
          userId: 'spoofed-user',
          reference: 'OBL-001',
          title: 'Test obligation'
        })
      }
    );

    assert.equal(response.status, 201);

    const call = calls.find(item => item.method === 'createObligation');

    assert.ok(call);
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
    assert.equal(call.input.reference, 'OBL-001');
  });
});




test('evidence submission uses authenticated identity and URL workspace scope', async () => {
  await withServer(async ({ baseUrl, origin, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/evidence?organisationId=org-1&workspaceId=workspace-1`,
      {
        method: 'POST',
        headers: {
          Cookie: `ced_session=${token}`,
          Origin: origin,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          organisationId: 'spoofed-org',
          workspaceId: 'spoofed-workspace',
          userId: 'spoofed-user',
          obligationId: 'obligation-1',
          description: 'Supporting evidence'
        })
      }
    );

    assert.equal(response.status, 201);

    const call = calls.find(item => item.method === 'createEvidence');

    assert.ok(call);
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
    assert.equal(call.input.obligationId, 'obligation-1');
  });
});

test('evidence review uses the record ID from the route and authenticated context', async () => {
  await withServer(async ({ baseUrl, origin, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/evidence/evidence-1/review?organisationId=org-1&workspaceId=workspace-1`,
      {
        method: 'POST',
        headers: {
          Cookie: `ced_session=${token}`,
          Origin: origin,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          id: 'spoofed-evidence-id',
          organisationId: 'spoofed-org',
          workspaceId: 'spoofed-workspace',
          userId: 'spoofed-user',
          status: 'verified',
          reviewNote: 'Evidence reviewed'
        })
      }
    );

    assert.equal(response.status, 200);

    const call = calls.find(item => item.method === 'reviewEvidence');

    assert.ok(call);
    assert.equal(call.input.id, 'evidence-1');
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
    assert.equal(call.input.status, 'verified');
    assert.equal(call.input.reviewNote, 'Evidence reviewed');
  });
});
