const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const serverPath = path.join(root, 'server.js');
const fixturePath = path.join(
  __dirname,
  'fixtures',
  'r15c2',
  'facility-original.pdf'
);

async function availablePort() {
  const server = net.createServer();

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const port = server.address().port;

  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });

  return port;
}

function sha256(bytes) {
  return crypto.createHash('sha256')
    .update(bytes)
    .digest('hex');
}

async function startServer(port, localAppData) {
  const child = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: {
      ...process.env,
      CED_PORT: String(port),
      LOCALAPPDATA: localAppData
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  let output = '';

  child.stdout.on('data', chunk => {
    output += chunk.toString();
  });

  child.stderr.on('data', chunk => {
    output += chunk.toString();
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;

  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) {
      throw new Error(
        `Server exited during startup.\n${output}`
      );
    }

    try {
      const response = await fetch(baseUrl, {
        signal: AbortSignal.timeout(1500)
      });

      if (response.status === 200) {
        return { child, baseUrl, getOutput: () => output };
      }
    } catch {
      // The server may still be starting.
    }

    await new Promise(resolve => setTimeout(resolve, 150));
  }

  child.kill();

  throw new Error(
    `Server startup timed out.\n${output}`
  );
}

async function stopServer(child) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return;
  }

  const exited = new Promise(resolve => {
    child.once('exit', resolve);
  });

  child.kill();

  const stopped = await Promise.race([
    exited.then(() => true),
    new Promise(resolve =>
      setTimeout(() => resolve(false), 5000)
    )
  ]);

  if (!stopped) {
    child.kill('SIGKILL');
    throw new Error('Test server did not stop cleanly.');
  }
}

test(
  'HTTP PDF import survives a complete server restart',
  { timeout: 30000 },
  async () => {
    const temporaryRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), 'ced-pdf-import-')
    );

    const port = await availablePort();
    const originalPdf = await fs.readFile(fixturePath);
    const expectedHash = sha256(originalPdf);
    const origin = `http://127.0.0.1:${port}`;

    const testEmail = `pdf-import-${process.pid}@example.test`;
    const testPassword = crypto.randomBytes(32).toString('base64url');

    const bootstrapOutput = execFileSync(
      process.execPath,
      [path.join(root, 'bootstrap-admin.js')],
      {
        cwd: root,
        encoding: 'utf8',
        env: {
          ...process.env,
          LOCALAPPDATA: temporaryRoot,
          CED_DATABASE_DRIVER: 'sqlite',
          CED_BOOTSTRAP_ORGANISATION: 'PDF Import Integration Test',
          CED_BOOTSTRAP_WORKSPACE: 'PDF Import Test Workspace',
          CED_BOOTSTRAP_DISPLAY_NAME: 'PDF Import Test Administrator',
          CED_BOOTSTRAP_EMAIL: testEmail,
          CED_BOOTSTRAP_PASSWORD: testPassword
        },
        stdio: ['ignore', 'pipe', 'pipe']
      }
    );

    const organisationId =
      bootstrapOutput.match(/^Organisation ID: ([\w-]+)$/m)?.[1];

    const workspaceId =
      bootstrapOutput.match(/^Workspace ID: ([\w-]+)$/m)?.[1];

    assert.ok(organisationId, 'Test administrator organisation was not created');
    assert.ok(workspaceId, 'Test administrator workspace was not created');

    const workspaceQuery =
      `organisationId=${encodeURIComponent(organisationId)}` +
      `&workspaceId=${encodeURIComponent(workspaceId)}`;

    let running;

    try {
      console.log('\n=== START ISOLATED SERVER ===');

      running = await startServer(port, temporaryRoot);

      console.log('PASS: Isolated server started');

      console.log('\n=== AUTHENTICATE TEST ADMINISTRATOR ===');

      const login = await fetch(`${origin}/api/login`, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          email: testEmail,
          password: testPassword
        })
      });

      const loginBody = await login.json();

      assert.equal(
        login.status,
        200,
        `Test administrator login failed: ${JSON.stringify(loginBody)}`
      );

      const setCookie = login.headers.get('set-cookie') || '';
      const sessionCookie = setCookie.match(/ced_session=([^;]+)/)?.[1];

      assert.ok(sessionCookie, 'Login did not return a session cookie');

      const authenticatedHeaders = {
        Cookie: `ced_session=${sessionCookie}`
      };

      console.log('PASS: Test administrator authenticated');

      console.log('\n=== IMPORT THROUGH HTTP ENDPOINT ===');

      const imported = await fetch(
        `${origin}/pdf/import?${workspaceQuery}`,
        {
          method: 'POST',
          headers: {
            Origin: origin,
            ...authenticatedHeaders,
            'Content-Type': 'application/pdf',
            'X-Document-Name': encodeURIComponent(
              'facility-original.pdf'
            )
          },
          body: originalPdf,
          signal: AbortSignal.timeout(10000)
        }
      );

      const importBody = await imported.json();

      assert.equal(
        imported.status,
        201,
        `Expected HTTP 201, received ${imported.status}: ${
          JSON.stringify(importBody)
        }`
      );

      assert.equal(importBody.documentId, expectedHash);
      assert.equal(importBody.duplicate, false);

      console.log('PASS: HTTP PDF import returned 201');
      console.log('PASS: Imported document SHA-256 is exact');

      console.log('\n=== STOP AND RESTART SERVER ===');

      await stopServer(running.child);
      running = null;

      console.log('PASS: First server stopped');

      running = await startServer(port, temporaryRoot);

      console.log('PASS: Server restarted using same storage');

      console.log('\n=== VERIFY RECOVERED DOCUMENT ===');

      const listing = await fetch(
        `${origin}/pdf/documents?${workspaceQuery}`,
        { headers: authenticatedHeaders }
      );

      assert.equal(listing.status, 200);

      const listingBody = await listing.json();

      assert.ok(
        JSON.stringify(listingBody).includes(expectedHash),
        'Recovered document was not present in the PDF register'
      );

      console.log('PASS: Imported document recovered in register');

      const original = await fetch(
        `${origin}/pdf/documents/${expectedHash}/original?${workspaceQuery}`,
        { headers: authenticatedHeaders }
      );

      assert.equal(
        original.status,
        200,
        'Recovered original PDF endpoint did not return HTTP 200'
      );

      const recoveredBytes = Buffer.from(
        await original.arrayBuffer()
      );

      assert.equal(
        sha256(recoveredBytes),
        expectedHash,
        'Recovered PDF SHA-256 differs from original'
      );

      assert.deepEqual(
        recoveredBytes,
        originalPdf,
        'Recovered PDF bytes differ from uploaded bytes'
      );

      console.log('PASS: Original PDF survived restart byte-for-byte');
      console.log('ALL HTTP PDF IMPORT INTEGRATION CHECKS PASSED');
    } finally {
      if (running) {
        await stopServer(running.child);
      }

      await fs.rm(temporaryRoot, {
        recursive: true,
        force: true
      });
    }
  }
);
