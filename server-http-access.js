'use strict';

const {
  readSessionToken,
  sessionCookie,
  clearedSessionCookie,
  getWorkspaceContext
} = require('./server-access');

function createAccessHttpHandler(options = {}) {
  const {
    serverAccess,
    pdfRepository,
    pdfContentRepository,
    review,
    origin,
    maxPdfBytes
  } = options;

  if (
    !serverAccess?.identityService ||
    !serverAccess?.accessService ||
    !serverAccess?.ownershipService ||
    !serverAccess?.workflowService ||
    !serverAccess?.agreementService ||
    !serverAccess?.documentService ||
    !pdfRepository ||
    !pdfContentRepository ||
    typeof review !== 'function' ||
    typeof origin !== 'string' ||
    !Number.isSafeInteger(maxPdfBytes) ||
    maxPdfBytes < 1
  ) {
    throw new TypeError('HTTP access handler dependencies are incomplete.');
  }

  const send = (response, status, body, headers = {}) => {
    response.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...headers
    });
    response.end(body === null ? '' : JSON.stringify(body));
  };

  const readBody = async (request, limit) => {
    const chunks = [];
    let size = 0;

    for await (const chunk of request) {
      size += chunk.length;

      if (size > limit) {
        const error = new Error('Request body exceeds the allowed size.');
        error.statusCode = 413;
        throw error;
      }

      chunks.push(chunk);
    }

    return Buffer.concat(chunks);
  };

  const readJson = async (request, limit = 1024 * 1024) => {
    const bytes = await readBody(request, limit);

    try {
      return JSON.parse(bytes.toString('utf8'));
    } catch {
      const error = new Error('A valid JSON request body is required.');
      error.statusCode = 400;
      throw error;
    }
  };

  const requireSession = async request => {
    const token = readSessionToken(request);

    if (!token) {
      const error = new Error('Authentication is required.');
      error.statusCode = 401;
      throw error;
    }

    const user = await serverAccess.identityService.validateSession(token);

    if (!user) {
      const error = new Error('Authentication is required.');
      error.statusCode = 401;
      throw error;
    }

    return { token, user };
  };

  const requireSameOrigin = request => {
    if (request.headers.origin !== origin) {
      const error = new Error('Submit this request from the local application.');
      error.statusCode = 403;
      throw error;
    }
  };

  const requireJsonContent = request => {
    if (request.headers['content-type'] !== 'application/json') {
      const error = new Error('A JSON request is required.');
      error.statusCode = 400;
      throw error;
    }
  };

  const safeDocument = record => {
    const safe = {
      documentId: record.documentId,
      fingerprint: record.fingerprint,
      name: record.name,
      filenames: record.filenames,
      format: record.format,
      mediaType: record.mediaType,
      sizeBytes: record.sizeBytes,
      importedAt: record.importedAt,
      pageCount: record.pageCount,
      extractedPages: record.extractedPages,
      evidenceGaps: record.evidenceGaps,
      extractionStatus: record.extractionStatus,
      pages: record.pages
    };

    if (typeof record.duplicate === 'boolean') {
      safe.duplicate = record.duplicate;
    }

    return safe;
  };

  const loginFailures = new Map();
  const LOGIN_FAILURE_LIMIT = 5;
  const LOGIN_WINDOW_MS = 15 * 60 * 1000;

  const handle = async (request, response, url) => {
    const pathname = url.pathname;
    const method = request.method;

    const protectedPdfRoute =
      pathname === '/pdf/documents' ||
      /^\/pdf\/documents\/[a-f0-9]{64}(?:\/original)?$/.test(pathname);

    const protectedRoute =
      pathname.startsWith('/api/') ||
      protectedPdfRoute ||
      pathname === '/pdf/import' ||
      pathname === '/review';

    if (!protectedRoute) return false;

    try {
      if (
        (method === 'POST' || method === 'PATCH') &&
        (pathname === '/api/login' ||
         pathname === '/api/logout' ||
         pathname === '/pdf/import' ||
         pathname === '/review' ||
         /^\/api\/(?:agreements|obligations|evidence|documents|document-versions)(?:\/|$)/.test(pathname))
      ) {
        requireSameOrigin(request);
      }

      if (pathname === '/api/login' && method === 'POST') {
        requireJsonContent(request);
        const body = await readJson(request, 16 * 1024);

        if (
          typeof body?.email !== 'string' ||
          typeof body?.password !== 'string'
        ) {
          return send(response, 400, {
            error: 'Email and password are required.'
          }), true;
        }

        const throttleKey =
          `${request.socket?.remoteAddress || 'unknown'}:` +
          body.email.trim().toLowerCase();

        const now = Date.now();
        let failure = loginFailures.get(throttleKey);

        if (failure && now - failure.startedAt >= LOGIN_WINDOW_MS) {
          loginFailures.delete(throttleKey);
          failure = null;
        }

        if (failure && failure.count >= LOGIN_FAILURE_LIMIT) {
          return send(response, 429, {
            error: 'Too many unsuccessful sign-in attempts. Try again later.'
          }, {
            'Retry-After': String(Math.ceil(
              (LOGIN_WINDOW_MS - (now - failure.startedAt)) / 1000
            ))
          }), true;
        }

        const authenticated = await serverAccess.identityService.authenticate(
          body.email,
          body.password
        );

        if (!authenticated) {
          if (!failure) {
            failure = { count: 0, startedAt: now };
          }

          failure.count += 1;
          loginFailures.set(throttleKey, failure);

          return send(response, 401, {
            error: 'Invalid email or password.'
          }), true;
        }

        loginFailures.delete(throttleKey);

        const user = await serverAccess.identityService.validateSession(
          authenticated.token
        );

        if (!user) {
          return send(response, 401, {
            error: 'Authentication could not be completed.'
          }), true;
        }

        const workspaces = await serverAccess.accessService.listActiveWorkspaces(
          user.id
        );

        return send(response, 200, {
          user,
          workspaces
        }, {
          'Set-Cookie': sessionCookie(
            authenticated.token,
            authenticated.expiresAt
          )
        }), true;
      }

      if (pathname === '/api/session' && method === 'GET') {
        const { token, user } = await requireSession(request);
        const workspaces = await serverAccess.accessService.listActiveWorkspaces(
          user.id
        );

        return send(response, 200, {
          user,
          workspaces
        }), true;
      }

      if (pathname === '/api/logout' && method === 'POST') {
        const token = readSessionToken(request);

        if (token) {
          await serverAccess.identityService.revokeSession(token);
        }

        return send(response, 200, {
          authenticated: false
        }, {
          'Set-Cookie': clearedSessionCookie()
        }), true;
      }

      // Workspace-scoped document and document-version API.
      if (
        pathname === '/api/documents' ||
        pathname.startsWith('/api/documents/') ||
        pathname.startsWith('/api/document-versions/')
      ) {
        const { user } = await requireSession(request);
        const scope = getWorkspaceContext(url);
        const documents = serverAccess.documentService;

        const context = {
          userId: user.id,
          ...scope
        };

        const readDocumentBody = async () => {
          requireJsonContent(request);
          const body = await readJson(request, 256 * 1024);

          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            const error = new Error('A JSON object is required.');
            error.statusCode = 400;
            throw error;
          }

          return body;
        };

        const readDocumentId = value => {
          try {
            return decodeURIComponent(value);
          } catch {
            const error = new Error('The document reference is invalid.');
            error.statusCode = 400;
            throw error;
          }
        };

        if (pathname === '/api/documents') {
          if (method === 'GET') {
            const records = await documents.listDocuments(context);
            return send(response, 200, records), true;
          }

          if (method === 'POST') {
            const body = await readDocumentBody();
            const record = await documents.createDocument({
              ...body,
              ...context
            });
            return send(response, 201, record), true;
          }
        }

        const versionMatch =
          /^\/api\/documents\/([^/]+)\/versions$/.exec(pathname);

        if (versionMatch && method === 'POST') {
          const documentId = readDocumentId(versionMatch[1]);
          const body = await readDocumentBody();
          const record = await documents.createVersion({
            ...body,
            ...context,
            documentId
          });
          return send(response, 201, record), true;
        }

        const documentMatch =
          /^\/api\/documents\/([^/]+)$/.exec(pathname);

        if (documentMatch && method === 'GET') {
          const id = readDocumentId(documentMatch[1]);
          const record = await documents.getDocument({
            ...context,
            id
          });

          if (!record) {
            return send(response, 404, {
              error: 'Document not found in this workspace.'
            }), true;
          }

          return send(response, 200, record), true;
        }

        const versionRecordMatch =
          /^\/api\/document-versions\/([^/]+)$/.exec(pathname);

        if (versionRecordMatch && method === 'GET') {
          const id = readDocumentId(versionRecordMatch[1]);
          const record = await documents.getVersion({
            ...context,
            id
          });

          if (!record) {
            return send(response, 404, {
              error: 'Document version not found in this workspace.'
            }), true;
          }

          return send(response, 200, record), true;
        }

        return send(response, 404, {
          error: 'Unknown document route.'
        }), true;
      }
      // Persistent agreement, obligation and evidence workflow API.
      if (
        pathname === '/api/agreements' ||
        pathname.startsWith('/api/agreements/') ||
        pathname === '/api/obligations' ||
        pathname.startsWith('/api/obligations/') ||
        pathname === '/api/evidence' ||
        pathname.startsWith('/api/evidence/')
      ) {
        const { user } = await requireSession(request);
        const scope = getWorkspaceContext(url);
        const workflow = serverAccess.workflowService;
        const agreements = serverAccess.agreementService;

        const context = {
          userId: user.id,
          ...scope
        };

        const readRecordId = value => {
          try {
            return decodeURIComponent(value);
          } catch {
            const error = new Error('The record reference is invalid.');
            error.statusCode = 400;
            throw error;
          }
        };

        const readWorkflowBody = async () => {
          requireJsonContent(request);
          const body = await readJson(request, 256 * 1024);

          if (!body || typeof body !== 'object' || Array.isArray(body)) {
            const error = new Error('A JSON object is required.');
            error.statusCode = 400;
            throw error;
          }

          return body;
        };

        if (pathname === '/api/agreements') {
          if (method === 'GET') {
            const records = await agreements.listAgreements(context);
            return send(response, 200, records), true;
          }

          if (method === 'POST') {
            const body = await readWorkflowBody();
            const record = await agreements.createAgreement({
              ...body,
              ...context
            });
            return send(response, 201, record), true;
          }
        }

        const agreementMatch =
          /^\/api\/agreements\/([^/]+)$/.exec(pathname);

        if (agreementMatch) {
          const id = readRecordId(agreementMatch[1]);

          if (method === 'GET') {
            const record = await agreements.getAgreement({
              ...context,
              id
            });

            if (!record) {
              return send(response, 404, {
                error: 'Agreement not found in this workspace.'
              }), true;
            }

            return send(response, 200, record), true;
          }

          if (method === 'PATCH') {
            const body = await readWorkflowBody();
            const record = await agreements.updateAgreement({
              ...body,
              ...context,
              id
            });
            return send(response, 200, record), true;
          }
        }

        if (pathname === '/api/obligations') {
          if (method === 'GET') {
            const records = await workflow.listObligations(context);
            return send(response, 200, records), true;
          }

          if (method === 'POST') {
            const body = await readWorkflowBody();
            const record = await workflow.createObligation({
              ...body,
              ...context
            });
            return send(response, 201, record), true;
          }
        }

        const obligationMatch =
          /^\/api\/obligations\/([^/]+)$/.exec(pathname);

        if (obligationMatch) {
          const id = readRecordId(obligationMatch[1]);

          if (method === 'GET') {
            const record = await workflow.getObligation({
              ...context,
              id
            });

            if (!record) {
              return send(response, 404, {
                error: 'Obligation not found in this workspace.'
              }), true;
            }

            return send(response, 200, record), true;
          }

          if (method === 'PATCH') {
            const body = await readWorkflowBody();
            const record = await workflow.updateObligation({
              ...body,
              ...context,
              id
            });
            return send(response, 200, record), true;
          }
        }

        if (pathname === '/api/evidence') {
          if (method === 'GET') {
            const records = await workflow.listEvidence(context);
            return send(response, 200, records), true;
          }

          if (method === 'POST') {
            const body = await readWorkflowBody();
            const record = await workflow.createEvidence({
              ...body,
              ...context
            });
            return send(response, 201, record), true;
          }
        }

        const evidenceMatch =
          /^\/api\/evidence\/([^/]+)(\/review)?$/.exec(pathname);

        if (evidenceMatch) {
          const id = readRecordId(evidenceMatch[1]);

          if (evidenceMatch[2] === '/review' && method === 'POST') {
            const body = await readWorkflowBody();
            const record = await workflow.reviewEvidence({
              ...body,
              ...context,
              id
            });
            return send(response, 200, record), true;
          }

          if (!evidenceMatch[2] && method === 'GET') {
            const record = await workflow.getEvidence({
              ...context,
              id
            });

            if (!record) {
              return send(response, 404, {
                error: 'Evidence not found in this workspace.'
              }), true;
            }

            return send(response, 200, record), true;
          }
        }

        return send(response, 404, {
          error: 'Unknown workflow route.'
        }), true;
      }
      if (pathname.startsWith('/api/')) {
        return send(response, 404, {
          error: 'Unknown API route.'
        }), true;
      }

      if (method === 'OPTIONS' && pathname === '/pdf/import') {
        return send(response, 204, null, {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Content-Type, X-Document-Name',
          'Vary': 'Origin'
        }), true;
      }

      if (method === 'GET' && protectedPdfRoute) {
        const { user } = await requireSession(request);
        const scope = getWorkspaceContext(url);

        if (pathname === '/pdf/documents') {
          const records = await serverAccess.ownershipService.list({
            userId: user.id,
            ...scope
          });

          const enrichedRecords = records.flatMap(ownership => {
            const description = pdfRepository.describe(
              ownership.documentId
            );

            if (!description) return [];

            return [{
              ...ownership,
              ...description,
              organisationId: scope.organisationId,
              workspaceId: scope.workspaceId
            }];
          });

          return send(
            response,
            200,
            enrichedRecords.map(safeDocument)
          ), true;
        }

        const match =
          /^\/pdf\/documents\/([a-f0-9]{64})(\/original)?$/.exec(pathname);

        if (!match) {
          return send(response, 404, {
            error: 'PDF document not found.'
          }), true;
        }

        const documentId = match[1];
        const ownership = await serverAccess.ownershipService.get({
          userId: user.id,
          ...scope,
          sha256: documentId
        });

        if (!ownership) {
          return send(response, 404, {
            error: 'PDF document not found.'
          }), true;
        }

        const record = pdfRepository.describe(documentId);

        if (!record) {
          return send(response, 404, {
            error: 'PDF document not found.'
          }), true;
        }

        if (!match[2]) {
          return send(response, 200, safeDocument({
            ...ownership,
            ...record,
            organisationId: scope.organisationId,
            workspaceId: scope.workspaceId
          })), true;
        }

        const bytes = pdfRepository.original(documentId);

        response.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Length': bytes.length,
          'Content-Disposition': 'inline',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'X-Frame-Options': 'SAMEORIGIN'
        });

        response.end(bytes);
        return true;
      }

      if (pathname === '/pdf/import' && method === 'POST') {
        if (request.headers['content-type'] !== 'application/pdf') {
          return send(response, 400, {
            error: 'A PDF upload is required.'
          }), true;
        }

        const { user } = await requireSession(request);
        const scope = getWorkspaceContext(url);

        await serverAccess.accessService.authorizeWorkspace(
          user.id,
          scope.organisationId,
          scope.workspaceId,
          'pdf:assign'
        );

        const encodedName = request.headers['x-document-name'];

        if (typeof encodedName !== 'string' || !encodedName.trim()) {
          return send(response, 400, {
            error: 'PDF filename is required.'
          }), true;
        }

        let name;

        try {
          name = decodeURIComponent(encodedName);
        } catch {
          return send(response, 400, {
            error: 'PDF filename is invalid.'
          }), true;
        }

        const declaredSize = Number(request.headers['content-length'] || 0);

        if (
          !Number.isSafeInteger(declaredSize) ||
          declaredSize < 0 ||
          declaredSize > maxPdfBytes
        ) {
          request.resume();
          return send(response, 413, {
            error: 'PDF exceeds the import limit.'
          }), true;
        }

        const bytes = await readBody(request, maxPdfBytes);
        const record = await pdfRepository.import(name, bytes);

        await pdfContentRepository.register(record);

        const sha256 = record.documentId || record.fingerprint;

        if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
          throw new Error('Imported PDF did not produce a valid fingerprint.');
        }

        await serverAccess.ownershipService.assign({
          userId: user.id,
          ...scope,
          sha256
        });

        return send(
          response,
          record.duplicate ? 200 : 201,
          safeDocument({
            ...record,
            documentId: sha256,
            fingerprint: sha256
          })
        ), true;
      }

      if (pathname === '/review' && method === 'POST') {
        requireJsonContent(request);

        const { user } = await requireSession(request);
        const scope = getWorkspaceContext(url);

        await serverAccess.accessService.authorizeWorkspace(
          user.id,
          scope.organisationId,
          scope.workspaceId,
          'review:run'
        );

        const input = await readJson(request, 4 * 1024 * 1024);

        if (!Array.isArray(input?.documents)) {
          return send(response, 400, {
            error: 'A documents array is required.'
          }), true;
        }

        for (const document of input.documents) {
          if (!Object.hasOwn(document || {}, 'documentId')) continue;

          if (
            typeof document.documentId !== 'string' ||
            !/^[a-f0-9]{64}$/.test(document.documentId)
          ) {
            return send(response, 400, {
              error: 'A PDF document reference is invalid.'
            }), true;
          }

          const ownership = await serverAccess.ownershipService.get({
            userId: user.id,
            ...scope,
            sha256: document.documentId
          });

          if (!ownership) {
            return send(response, 404, {
              error: 'One or more PDF documents are unavailable in this workspace.'
            }), true;
          }
        }

        return send(response, 200, review(input)), true;
      }

      return send(response, 404, {
        error: 'Unknown route.'
      }), true;
    } catch (error) {
      const status = Number.isInteger(error.statusCode)
        ? error.statusCode
        : error instanceof SyntaxError ? 400 : 500;

      const message = status >= 500
        ? 'The request could not be completed.'
        : error.message;

      const headers = status === 401
        ? { 'Set-Cookie': clearedSessionCookie() }
        : {};

      if (status >= 500) {
        console.error('HTTP access handler error:', error);
      }

      send(response, status, { error: message }, headers);
      return true;
    }
  };

  return handle;
}

module.exports = { createAccessHttpHandler };

