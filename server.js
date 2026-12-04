'use strict';

const http = require('node:http');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { PersistentPdfRepository } = require('./persistent-pdf-repository');
const { MAX_PDF_BYTES } = require('./pdf-extractor');
const { openDatabase } = require('./database/sqlite-database');
const { createPostgresDatabase } = require('./database/postgres-database');
const { createPdfContentRepository } = require('./database/pdf-content-repository-factory');
const { verifyPostgresMigrations } = require('./database/postgres-migration-verifier');
const { createServerAccess } = require('./server-access');
const { createAccessHttpHandler } = require('./server-http-access');

let pdfRepository;
let database;
let pdfContentRepository;

const port = Number(process.env.CED_PORT ?? 4176);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('CED_PORT must be an integer between 1 and 65535.');
}

const host = `127.0.0.1:${port}`;
const origin = `http://${host}`;
const hash = value => createHash('sha256').update(value).digest('hex');

const sample = {
  documents: [
    {
      name: 'facility.txt',
      text: '=== Page 1 ===\n4.1 Quarterly statements are due on 2026-10-30.\n4.3 The compliance certificate is due on 2026-11-20. Amendment A2 replaces the deadline for this reporting period.'
    },
    {
      name: 'amendment-a1.txt',
      text: '=== Page 1 ===\n2. The quarterly statements deadline in clause 4.1 is replaced by 2026-11-15.'
    }
  ],
  obligations: [
    {
      id: 'QUARTERLY-2026-Q3',
      title: 'Quarterly statements',
      base: {
        file: 'facility.txt', page: 1,
        quote: '4.1 Quarterly statements are due on 2026-10-30.'
      },
      amendment: {
        file: 'amendment-a1.txt', page: 1,
        quote: '2. The quarterly statements deadline in clause 4.1 is replaced by 2026-11-15.'
      },
      proposedDeadline: '2026-11-15'
    },
    {
      id: 'CERTIFICATE-2026-Q3',
      title: 'Compliance certificate',
      base: {
        file: 'facility.txt', page: 1,
        quote: '4.3 The compliance certificate is due on 2026-11-20. Amendment A2 replaces the deadline for this reporting period.'
      },
      amendment: { file: 'amendment-a2.txt' },
      proposedDeadline: ''
    }
  ]
};

function requireText(value, label) {
  if (typeof value !== 'string' || !value.trim()) throw Error(`${label} is required.`);
  return value;
}

function indexDocument(doc) {
  if (doc && Object.hasOwn(doc, 'documentId')) {
    const name = requireText(doc.name, 'Document filename');
    const documentId = doc.documentId;

    if (
      typeof documentId !== 'string' ||
      !/^[a-f0-9]{64}$/.test(documentId)
    ) {
      throw Error('Invalid PDF document identifier.');
    }

    if (Object.hasOwn(doc, 'text')) {
      throw Error('PDF references cannot contain client-supplied text.');
    }

    const record = pdfRepository.describe(documentId);
    const evidence = pdfRepository.evidence(documentId);

    if (!record || !evidence) {
      throw Error(`Registered PDF not found: ${name}`);
    }

    if (!record.filenames.includes(name)) {
      throw Error(`PDF filename does not match registered evidence: ${name}`);
    }

    if (
      record.fingerprint !== documentId ||
      evidence.fingerprint !== documentId
    ) {
      throw Error('PDF evidence fingerprint mismatch.');
    }

    const pages = new Map();
    const pageStatuses = new Map();

    for (const page of evidence.pages) {
      pages.set(page.page, [page.text]);
      pageStatuses.set(page.page, page.status);
    }

    return {
      pages,
      pageStatuses,
      fingerprint: documentId,
      documentId,
      format: 'PDF'
    };
  }

  if (
    typeof doc?.name === 'string' &&
    /\.pdf$/i.test(doc.name)
  ) {
    throw Error('PDF evidence requires a registered document identifier.');
  }
  const name = requireText(doc?.name, 'Document filename');
  const text = requireText(doc?.text, `Text for ${name}`);
  const pages = new Map();
  let page;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const marker = /^=== Page ([1-9]\d*) ===$/.exec(line);
    if (marker) {
      page = Number(marker[1]);
      if (!Number.isSafeInteger(page) || pages.has(page)) {
        throw Error(`${name} contains an invalid or duplicate page marker.`);
      }
      pages.set(page, []);
    } else if (page !== undefined) {
      pages.get(page).push(line);
    } else if (line.trim()) {
      throw Error(`${name} must start with a page marker such as === Page 1 ===.`);
    }
  }
  if (!pages.size) throw Error(`${name} contains no page markers.`);
  return { pages, fingerprint: hash(text) };
}

function verifyCitation(citation, documents) {
  const file = requireText(citation?.file, 'Citation filename');
  const doc = documents.get(file);
  const record = { file, page: citation.page ?? null, quote: citation.quote ?? '' };
  if (!doc) return { ...record, status: 'DOCUMENT_MISSING' };
  const lines = doc.pages.get(citation.page);
  if (!lines) {
    return {
      ...record,
      status: 'PAGE_MISSING',
      fingerprint: doc.fingerprint,
      ...(doc.format === 'PDF'
        ? { documentId: doc.documentId }
        : {})
    };
  }
  if (
    doc.format === 'PDF' &&
    doc.pageStatuses.get(citation.page) !== 'EXTRACTED'
  ) {
    return {
      ...record,
      status: 'PAGE_EVIDENCE_UNAVAILABLE',
      fingerprint: doc.fingerprint,
      documentId: doc.documentId
    };
  }

  const quote = typeof citation.quote === 'string' ? citation.quote.trim() : '';
  if (!quote || !lines.join('\n').includes(quote)) {
    return {
      ...record,
      status: 'EXCERPT_UNVERIFIED',
      fingerprint: doc.fingerprint,
      ...(doc.format === 'PDF'
        ? { documentId: doc.documentId }
        : {})
    };
  }
  return {
    ...record,
    quote,
    status: 'VERIFIED',
    fingerprint: doc.fingerprint,
    ...(doc.format === 'PDF'
      ? { documentId: doc.documentId }
      : {})
  };
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function reviewAmendmentCandidates(item, context) {
  const { id, title, base, index, reviewAsOf } = context;
  const isRecord = value =>
    value !== null && typeof value === 'object' && !Array.isArray(value);
  const isPeriod = value =>
    typeof value === 'string' && /^\d{4}-Q[1-4]$/.test(value);

  if (!Array.isArray(item.amendments)) {
    throw Error('Amendments must be an array.');
  }

  // Include the legacy field when a client sends both forms. A repeated
  // candidate with the same verified deadline cannot create a conflict.
  const candidates = [...item.amendments];
  if (item.amendment != null) candidates.push(item.amendment);

  const applicable = [];
  let invalidScope = false;

  for (const candidate of candidates) {
    if (!isRecord(candidate) ||
        !isPeriod(item.reportingPeriod) ||
        !isPeriod(candidate.reportingPeriod)) {
      invalidScope = true;
      continue;
    }

    if (candidate.reportingPeriod !== item.reportingPeriod) continue;

    if (Object.hasOwn(candidate, 'facilityId')) {
      if (typeof item.facilityId !== 'string' || !item.facilityId.trim() ||
          typeof candidate.facilityId !== 'string' || !candidate.facilityId.trim()) {
        invalidScope = true;
        continue;
      }
      if (candidate.facilityId !== item.facilityId) continue;
    }

    if (Object.hasOwn(candidate, 'effectiveDate')) {
      if (!validDate(candidate.effectiveDate) || !validDate(reviewAsOf)) {
        invalidScope = true;
        continue;
      }
      if (reviewAsOf < candidate.effectiveDate) continue;
    }

    const citation = verifyCitation(candidate, index);
    applicable.push({ citation, proposedDeadline: candidate.proposedDeadline });
  }

  const supportedDates = new Set();
  let unsupportedEvidence = false;

  for (const { citation, proposedDeadline } of applicable) {
    if (citation.status === 'VERIFIED' &&
        validDate(proposedDeadline) &&
        citation.quote.includes(proposedDeadline)) {
      supportedDates.add(proposedDeadline);
    } else {
      unsupportedEvidence = true;
    }
  }

  let deadline = null;
  let amendmentResolution;

  if (supportedDates.size > 1) {
    amendmentResolution = 'CONFLICTING_AMENDMENTS';
  } else if (invalidScope) {
    amendmentResolution = 'INVALID_AMENDMENT_SCOPE';
  } else if (base.status !== 'VERIFIED' || unsupportedEvidence) {
    amendmentResolution = 'UNVERIFIED_EVIDENCE';
  } else if (applicable.length > 0) {
    [deadline] = supportedDates;
    amendmentResolution = 'AMENDMENT_APPLIES';
  } else {
    amendmentResolution = 'BASE_APPLIES';
    if (validDate(item.proposedDeadline) && base.quote.includes(item.proposedDeadline)) {
      deadline = item.proposedDeadline;
    }
  }

  return {
    id,
    title,
    base,
    amendment: applicable[0]?.citation ?? null,
    amendmentResolution,
    deadline,
    evidenceKey: hash(JSON.stringify([
      id, title, base, item.facilityId, item.reportingPeriod, reviewAsOf,
      candidates, applicable, amendmentResolution, deadline
    ]))
  };
}

function review(input) {
  const { documents, obligations, reviewAsOf } = input ?? {};
  if (!Array.isArray(documents) || !Array.isArray(obligations) || !obligations.length) {
    throw Error('Supply a documents array and at least one obligation candidate.');
  }

  const index = new Map();
  for (const doc of documents) {
    const indexed = indexDocument(doc);
    if (index.has(doc.name)) throw Error(`Duplicate document filename: ${doc.name}`);
    index.set(doc.name, indexed);
  }

  const seen = new Set();
  return obligations.map(item => {
    const id = requireText(item?.id, 'Obligation ID');
    const title = requireText(item.title, 'Obligation title');
    if (seen.has(id)) throw Error(`Duplicate obligation ID: ${id}`);
    seen.add(id);

    const base = verifyCitation(item.base, index);
    if (Object.hasOwn(item, 'amendments')) {
      return reviewAmendmentCandidates(item, { id, title, base, index, reviewAsOf });
    }
    const amendment = item.amendment ? verifyCitation(item.amendment, index) : null;
    let applicable = amendment ?? base;
    let date = item.proposedDeadline;
    let scopeComplete = true;
    let amendmentScope = null;

    if (amendment && (
      Object.hasOwn(item, 'reportingPeriod') ||
      Object.hasOwn(item.amendment, 'reportingPeriod') ||
      Object.hasOwn(item.amendment, 'proposedDeadline') ||
      Object.hasOwn(item.amendment, 'effectiveDate')
    )) {
      const period = item.reportingPeriod;
      const amendmentPeriod = item.amendment.reportingPeriod;
      const amendmentDate = item.amendment.proposedDeadline;

      scopeComplete = [period, amendmentPeriod].every(value =>
        typeof value === 'string' && /^\d{4}-Q[1-4]$/.test(value)
      );
      const hasEffectiveDate = Object.hasOwn(item.amendment, 'effectiveDate');
      const effectiveDate = item.amendment.effectiveDate;
      if (hasEffectiveDate) {
        scopeComplete = scopeComplete && validDate(effectiveDate) && validDate(reviewAsOf);
      }

      if (scopeComplete) {
        const amendmentApplies = period === amendmentPeriod &&
          (!hasEffectiveDate || reviewAsOf >= effectiveDate);
        if (amendmentApplies) {
          date = amendmentDate;
        } else {
          applicable = base;
        }
      }

      amendmentScope = [period, amendmentPeriod, amendmentDate];
      if (hasEffectiveDate) amendmentScope.push(effectiveDate);
    }

    const ready = scopeComplete && base.status === 'VERIFIED' &&
      applicable.status === 'VERIFIED' && validDate(date) &&
      applicable.quote.includes(date);
    const evidence = [id, title, base, amendment, date];
    if (amendmentScope) evidence.push(amendmentScope);

    return {
      id, title, base, amendment,
      deadline: ready ? date : null,
      evidenceKey: hash(JSON.stringify(evidence))
    };
  });
}

if (process.argv.includes('--test')) {
  const [quarterly, certificate] = review(sample);
  assert.equal(quarterly.base.status, 'VERIFIED');
  assert.equal(quarterly.amendment.status, 'VERIFIED');
  assert.equal(quarterly.deadline, '2026-11-15');
  assert.equal(certificate.amendment.status, 'DOCUMENT_MISSING');
  assert.equal(certificate.deadline, null);

  const wrongPage = structuredClone(sample);
  wrongPage.obligations[0].amendment.page = 2;
  assert.equal(review(wrongPage)[0].amendment.status, 'PAGE_MISSING');

  const wrongQuote = structuredClone(sample);
  wrongQuote.obligations[0].amendment.quote += ' Unsupported text.';
  assert.equal(review(wrongQuote)[0].amendment.status, 'EXCERPT_UNVERIFIED');
  assert.equal(review(wrongQuote)[0].deadline, null);

  const wrongDate = structuredClone(sample);
  wrongDate.obligations[0].proposedDeadline = '2026-10-30';
  assert.equal(review(wrongDate)[0].deadline, null);

  const updated = structuredClone(sample);
  updated.documents[1].text += '\nDocument version 2.';
  const rerun = review(updated);
  assert.notEqual(rerun[0].evidenceKey, quarterly.evidenceKey);
  assert.equal(rerun[1].evidenceKey, certificate.evidenceKey);

  console.log('PASS: Citation pages, exact excerpts, deadline evidence, missing amendments, and document version isolation.');
} else {
  (async () => {
    const databaseDriver = (
      process.env.CED_DATABASE_DRIVER || 'sqlite'
    ).toLowerCase();

    if (databaseDriver === 'sqlite') {
      database = openDatabase();
      console.log('SQLite database opened and migrations applied.');
    } else if (databaseDriver === 'postgres') {
      database = createPostgresDatabase();

      const verifiedMigrations =
        await verifyPostgresMigrations(database);

      console.log(
        'PostgreSQL database connected; ' +
        verifiedMigrations + ' migration(s) verified.'
      );
    } else {
      throw new Error(
        'CED_DATABASE_DRIVER must be sqlite or postgres.'
      );
    }

    pdfRepository = await PersistentPdfRepository.open();
    console.log('Persistent PDF repository recovered successfully.');

    pdfContentRepository = createPdfContentRepository({
      driver: databaseDriver,
      database
    });

    const reconciledContent = await pdfContentRepository.reconcile(
      pdfRepository.list()
    );

    console.log(
      databaseDriver.toUpperCase() +
      ' PDF content catalog reconciled: ' +
      reconciledContent.length + ' document(s).'
    );

    const serverAccess = createServerAccess({
      driver: databaseDriver,
      database
    });

    const accessHttpHandler = createAccessHttpHandler({
      serverAccess,
      pdfRepository,
      pdfContentRepository,
      review,
      origin,
      maxPdfBytes: MAX_PDF_BYTES
    });

    console.log('Identity, workspace authorization and PDF ownership services initialized.');

    const pagePath = join(__dirname, 'index.html');
  const server = http.createServer(async (request, response) => {
    function send(status, content, type = 'application/json; charset=utf-8') {
      response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      response.end(type.startsWith('application/json') ? JSON.stringify(content) : content);
    }

    if (request.headers.host !== host) return send(403, { error: 'Use the local app address.' });
    try {
      const requestUrl = new URL(request.url, origin);
      const accessHandled = await accessHttpHandler(
        request,
        response,
        requestUrl
      );

      if (accessHandled) return;

      if (
        request.method === 'GET' &&
        request.url.startsWith('/pdfjs/')
      ) {
        const asset = request.url.slice('/pdfjs/'.length);

        const approvedModules = new Set([
          'build/pdf.mjs',
          'build/pdf.worker.mjs'
        ]);

        const approvedResource =
          /^(cmaps|standard_fonts|wasm|iccs)\/[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/
            .test(asset);

        if (
          !approvedModules.has(asset) &&
          !approvedResource
        ) {
          return send(404, {
            error: 'Unknown PDF.js asset.'
          });
        }

        const assetPath = join(
          __dirname,
          'node_modules',
          'pdfjs-dist',
          asset
        );

        let bytes;

        try {
          bytes = readFileSync(assetPath);
        } catch {
          return send(404, {
            error: 'PDF.js asset unavailable.'
          });
        }

        const contentTypes = {
          mjs: 'text/javascript; charset=utf-8',
          wasm: 'application/wasm',
          bcmap: 'application/octet-stream',
          pfb: 'application/octet-stream',
          ttf: 'font/ttf',
          otf: 'font/otf',
          icc: 'application/octet-stream'
        };

        const extension = asset.split('.').pop();

        response.writeHead(200, {
          'Content-Type':
            contentTypes[extension] ||
            'application/octet-stream',
          'Content-Length': bytes.length,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff'
        });

        return response.end(bytes);
      }

      if (request.method === 'GET' && requestUrl.pathname === '/') {
        return send(200, readFileSync(pagePath, 'utf8'), 'text/html; charset=utf-8');
      }
      if (request.method === 'GET' && request.url === '/sample') return send(200, sample);
      if (
        request.method === 'GET' &&
        request.url === '/pdf/documents'
      ) {
        return send(200, pdfRepository.list());
      }

      const pdfRoute = /^\/pdf\/documents\/([a-f0-9]{64})(\/original)?$/
        .exec(request.url);

      if (request.method === 'GET' && pdfRoute) {
        const documentId = pdfRoute[1];
        const record = pdfRepository.describe(documentId);

        if (!record) {
          return send(404, {
            error: 'PDF document not found.'
          });
        }

        if (!pdfRoute[2]) {
          return send(200, record);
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

        return response.end(bytes);
      }

      if (
        request.method === 'OPTIONS' &&
        request.url === '/pdf/import'
      ) {
        if (request.headers.origin !== origin) {
          return send(403, {
            error: 'Submit PDF imports from the local app.'
          });
        }

        response.writeHead(204, {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'POST',
          'Access-Control-Allow-Headers': 'Content-Type, X-Document-Name',
          'Vary': 'Origin'
        });

        return response.end();
      }
      if (
        request.method === 'POST' &&
        request.url === '/pdf/import'
      ) {
        if (
          request.headers.origin !== origin ||
          request.headers['content-type'] !== 'application/pdf'
        ) {
          return send(403, {
            error: 'Submit PDF imports from the local app.'
          });
        }

        const encodedName = request.headers['x-document-name'];

        if (
          typeof encodedName !== 'string' ||
          !encodedName.length
        ) {
          return send(400, {
            error: 'PDF filename is required.'
          });
        }

        const name = decodeURIComponent(encodedName);

        const declaredSize = Number(
          request.headers['content-length'] || 0
        );

        if (declaredSize > MAX_PDF_BYTES) {
          request.resume();

          return send(413, {
            error: 'PDF exceeds the import limit.'
          });
        }

        const pdfChunks = [];
        let pdfSize = 0;
        let exceeded = false;

        for await (const chunk of request) {
          if (exceeded) continue;

          pdfSize += chunk.length;

          if (pdfSize > MAX_PDF_BYTES) {
            exceeded = true;
            pdfChunks.length = 0;
            continue;
          }

          pdfChunks.push(chunk);
        }

        if (exceeded) {
          return send(413, {
            error: 'PDF exceeds the import limit.'
          });
        }

        const record = await pdfRepository.import(
          name,
          Buffer.concat(pdfChunks)
        );

        await pdfContentRepository.register(record);

        return send(
          record.duplicate ? 200 : 201,
          record
        );
      }

      if (request.method !== 'POST' || request.url !== '/review') {
        return send(404, { error: 'Unknown route.' });
      }
      if (request.headers.origin !== origin || request.headers['content-type'] !== 'application/json') {
        return send(403, { error: 'Submit the review from the local app.' });
      }

      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 4 * 1024 * 1024) return send(413, { error: 'Review input exceeds 4 MiB.' });
        chunks.push(chunk);
      }
      return send(200, review(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
    } catch (error) {
      return send(400, { error: error.message });
    }
    });

    let shuttingDown = false;

    async function shutdown(signal) {
      if (shuttingDown) return;
      shuttingDown = true;

      console.log(`${signal} received. Shutting down...`);

      try {
        if (server.listening) {
          await new Promise((resolve, reject) => {
            server.close(error => {
              if (error) reject(error);
              else resolve();
            });
          });
        }

        if (database) {
          await database.close();
          database = null;
        }

        console.log('HTTP server and database closed.');
      } catch (error) {
        console.error('Shutdown failed:', error);
        process.exitCode = 1;
      }
    }

    await new Promise((resolve, reject) => {
      const onListenError = error => reject(error);

      server.once('error', onListenError);

      server.listen(port, '127.0.0.1', () => {
        server.removeListener('error', onListenError);
        resolve();
      });
    });

    server.on('error', error => {
      console.error('HTTP server error:', error);
      shutdown('SERVER_ERROR');
    });

    process.once('SIGINT', () => shutdown('SIGINT'));
    process.once('SIGTERM', () => shutdown('SIGTERM'));

    console.log(`Covenant Evidence Desk is running at ${origin}/`);
    console.log('Press Ctrl+C to stop.');
  })().catch(async error => {
    if (database) {
      try {
        await database.close();
      } catch {
        // Preserve the original startup error.
      }
    }
    console.error('Covenant Evidence Desk startup failed:', error);
    process.exitCode = 1;
  });
}
