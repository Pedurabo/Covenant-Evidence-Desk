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
    documentService: {
      async listDocuments(input) {
        calls.push({ method: 'listDocuments', input });
        return [];
      },
      async createDocument(input) {
        calls.push({ method: 'createDocument', input });
        return { id: 'document-1', ...input };
      },
      async getDocument(input) {
        calls.push({ method: 'getDocument', input });
        return { id: input.id, versions: [], ...input };
      },
      async createVersion(input) {
        calls.push({ method: 'createVersion', input });
        return { id: 'version-1', ...input };
      },
      async getVersion(input) {
        calls.push({ method: 'getVersion', input });
        return { id: input.id, ...input };
      }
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
    },
    agreementService: {
      async listAgreements(input) {
        calls.push({ method: 'listAgreements', input });
        return [];
      },
      async getAgreement(input) {
        calls.push({ method: 'getAgreement', input });
        return { id: input.id, ...input };
      },
      async createAgreement(input) {
        calls.push({ method: 'createAgreement', input });
        return { id: 'agreement-1', ...input };
      },
      async updateAgreement(input) {
        calls.push({ method: 'updateAgreement', input });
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

test('agreement routes reject requests without an authenticated session', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await fetch(
      `${baseUrl}/api/agreements?organisationId=org-1&workspaceId=workspace-1`
    );

    assert.equal(response.status, 401);
    assert.match((await response.json()).error, /authentication/i);
  });
});

test('agreement routes require organisation and workspace context', async () => {
  await withServer(async ({ baseUrl }) => {
    const response = await fetch(`${baseUrl}/api/agreements`, {
      headers: {
        Cookie: `ced_session=${token}`
      }
    });

    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /organisation and workspace/i);
  });
});

test('agreement mutations reject requests from a different origin', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/agreements?organisationId=org-1&workspaceId=workspace-1`,
      {
        method: 'POST',
        headers: {
          Cookie: `ced_session=${token}`,
          Origin: 'http://untrusted.example',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          title: 'Test agreement'
        })
      }
    );

    assert.equal(response.status, 403);
    assert.equal(calls.length, 0);
  });
});

test('agreement listing uses authenticated workspace context', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/agreements?organisationId=org-1&workspaceId=workspace-1`,
      {
        headers: {
          Cookie: `ced_session=${token}`
        }
      }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);

    const call = calls.find(item => item.method === 'listAgreements');
    assert.ok(call);
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
  });
});

test('agreement creation uses session identity and URL workspace scope', async () => {
  await withServer(async ({ baseUrl, origin, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/agreements?organisationId=org-1&workspaceId=workspace-1`,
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
          actorUserId: 'spoofed-actor',
          title: 'Test agreement',
          reference: 'AGR-001'
        })
      }
    );

    assert.equal(response.status, 201);

    const call = calls.find(item => item.method === 'createAgreement');
    assert.ok(call);
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
    assert.equal(call.input.title, 'Test agreement');
    assert.equal(call.input.reference, 'AGR-001');
  });
});

test('agreement update uses route ID and authenticated workspace context', async () => {
  await withServer(async ({ baseUrl, origin, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/agreements/agreement-1?organisationId=org-1&workspaceId=workspace-1`,
      {
        method: 'PATCH',
        headers: {
          Cookie: `ced_session=${token}`,
          Origin: origin,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          id: 'spoofed-agreement-id',
          organisationId: 'spoofed-org',
          workspaceId: 'spoofed-workspace',
          userId: 'spoofed-user',
          actorUserId: 'spoofed-actor',
          title: 'Updated agreement'
        })
      }
    );

    assert.equal(response.status, 200);

    const call = calls.find(item => item.method === 'updateAgreement');
    assert.ok(call);
    assert.equal(call.input.id, 'agreement-1');
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
    assert.equal(call.input.title, 'Updated agreement');
  });
});

test('agreement retrieval uses the route ID and workspace scope', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/agreements/agreement-1?organisationId=org-1&workspaceId=workspace-1`,
      {
        headers: {
          Cookie: `ced_session=${token}`
        }
      }
    );

    assert.equal(response.status, 200);

    const call = calls.find(item => item.method === 'getAgreement');
    assert.ok(call);
    assert.equal(call.input.id, 'agreement-1');
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
  });
});


test('document routes reject requests without an authenticated session', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/documents?organisationId=org-1&workspaceId=workspace-1`
    );

    assert.equal(response.status, 401);
    assert.match((await response.json()).error, /authentication/i);
    assert.equal(calls.length, 0);
  });
});

test('document listing uses authenticated workspace context', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/documents?organisationId=org-1&workspaceId=workspace-1`,
      {
        headers: {
          Cookie: `ced_session=${token}`
        }
      }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), []);

    const call = calls.find(item => item.method === 'listDocuments');
    assert.ok(call);
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
  });
});

test('document creation uses authenticated identity and workspace scope', async () => {
  await withServer(async ({ baseUrl, origin, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/documents?organisationId=org-1&workspaceId=workspace-1`,
      {
        method: 'POST',
        headers: {
          Cookie: `ced_session=${token}`,
          Origin: origin,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          userId: 'spoofed-user',
          actorUserId: 'spoofed-actor',
          organisationId: 'spoofed-org',
          workspaceId: 'spoofed-workspace',
          title: 'Imported agreement',
          sha256: 'a'.repeat(64)
        })
      }
    );

    assert.equal(response.status, 201);

    const call = calls.find(item => item.method === 'createDocument');
    assert.ok(call);
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
    assert.equal(call.input.title, 'Imported agreement');
    assert.equal(call.input.sha256, 'a'.repeat(64));
  });
});

test('document mutations reject requests from a different origin', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/documents?organisationId=org-1&workspaceId=workspace-1`,
      {
        method: 'POST',
        headers: {
          Cookie: `ced_session=${token}`,
          Origin: 'http://untrusted.example',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          title: 'Rejected document',
          sha256: 'b'.repeat(64)
        })
      }
    );

    assert.equal(response.status, 403);
    assert.equal(calls.length, 0);
  });
});

test('document version creation uses route document ID and authenticated scope', async () => {
  await withServer(async ({ baseUrl, origin, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/documents/document-1/versions?organisationId=org-1&workspaceId=workspace-1`,
      {
        method: 'POST',
        headers: {
          Cookie: `ced_session=${token}`,
          Origin: origin,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          documentId: 'spoofed-document',
          userId: 'spoofed-user',
          actorUserId: 'spoofed-actor',
          organisationId: 'spoofed-org',
          workspaceId: 'spoofed-workspace',
          sha256: 'c'.repeat(64)
        })
      }
    );

    assert.equal(response.status, 201);

    const call = calls.find(item => item.method === 'createVersion');
    assert.ok(call);
    assert.equal(call.input.documentId, 'document-1');
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
    assert.equal(call.input.sha256, 'c'.repeat(64));
  });
});

test('document retrieval uses route ID and authenticated workspace scope', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/documents/document-1?organisationId=org-1&workspaceId=workspace-1`,
      {
        headers: {
          Cookie: `ced_session=${token}`
        }
      }
    );

    assert.equal(response.status, 200);

    const call = calls.find(item => item.method === 'getDocument');
    assert.ok(call);
    assert.equal(call.input.id, 'document-1');
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
  });
});

test('document version retrieval uses route ID and authenticated workspace scope', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(
      `${baseUrl}/api/document-versions/version-1?organisationId=org-1&workspaceId=workspace-1`,
      {
        headers: {
          Cookie: `ced_session=${token}`
        }
      }
    );

    assert.equal(response.status, 200);

    const call = calls.find(item => item.method === 'getVersion');
    assert.ok(call);
    assert.equal(call.input.id, 'version-1');
    assert.equal(call.input.userId, 'authenticated-user');
    assert.equal(call.input.organisationId, 'org-1');
    assert.equal(call.input.workspaceId, 'workspace-1');
  });
});

test('document routes require organisation and workspace context', async () => {
  await withServer(async ({ baseUrl, calls }) => {
    const response = await fetch(`${baseUrl}/api/documents`, {
      headers: {
        Cookie: `ced_session=${token}`
      }
    });

    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /organisation and workspace/i);
    assert.equal(calls.length, 0);
  });
});
