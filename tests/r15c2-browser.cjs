const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { chromium } = require('playwright-core');

const url = process.env.CED_BASE_URL || 'http://127.0.0.1:4176';

const pdfA =
  '9cc30e0a62254453e74ed6686c3541d777c277e3d7498fca9fcb53fcbbcdb2d9';

const pdfB =
  '941bdcc2ed529e1409b23ea7f82e8e1ab5ab67a56c9d2dd0cf1fbdd9fbd58b18';

const executablePath = process.env.CED_CHROMIUM_EXECUTABLE || [
  path.join(process.env.ProgramFiles || '',
    'Google/Chrome/Application/chrome.exe'),
  path.join(process.env['ProgramFiles(x86)'] || '',
    'Google/Chrome/Application/chrome.exe'),
  path.join(process.env.ProgramFiles || '',
    'Microsoft/Edge/Application/msedge.exe'),
  path.join(process.env['ProgramFiles(x86)'] || '',
    'Microsoft/Edge/Application/msedge.exe')
].find(file => fs.existsSync(file));

assert.ok(executablePath, 'Browser executable unavailable');

let passed = 0;
let requests = 0;
let rejections = 0;
let recoveries = 0;
let unauthorizedPublications = 0;
let unauthorizedControls = 0;

function check(condition, label) {
  assert.ok(condition, label);
  passed++;
  console.log(`PASS: ${label}`);
}

function exact(actual, expected, label) {
  assert.deepStrictEqual(actual, expected, label);
  passed++;
  console.log(`PASS: ${label}`);
}

function hash(text) {
  return crypto.createHash('sha256')
    .update(text, 'utf8')
    .digest('hex');
}

(async () => {
  const browser = await chromium.launch({
    executablePath,
    headless: true
  });

  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors = [];

    page.on('pageerror', error =>
      errors.push(error.message)
    );

    page.on('dialog', dialog => dialog.accept());

    await page.goto(url, {
      waitUntil: 'domcontentloaded'
    });

    const idle = () =>
      page.waitForFunction(() => !busy && !pdfBusy);

    await idle();

    async function state() {
      return page.evaluate(() => ({
        findings: structuredClone(results),

        snapshot: publishedReviewSnapshot
          ? structuredClone(publishedReviewSnapshot)
          : null,

        current: Boolean(
          publishedReviewSnapshot &&
          isReviewSnapshotCurrent(publishedReviewSnapshot)
        ),

        cards: document.querySelectorAll(
          '#results article'
        ).length,

        buttons: document.querySelectorAll(
          '#results button.deadline-confirmation'
        ).length,

        history: confirmations(),

        rawHistory: localStorage.getItem(storageKey),

        busy,
        pdfBusy
      }));
    }

    async function loadSample(label) {
      const pending = page.waitForResponse(response =>
        response.url() === `${url}/sample` &&
        response.request().method() === 'GET'
      );

      await page.locator('#sample').click();

      const response = await pending;

      exact(
        response.status(),
        200,
        `${label}: sample HTTP 200`
      );

      const sample = await response.json();

      await idle();

      return sample;
    }

    async function review(label) {
      const pending = page.waitForResponse(response =>
        response.url() === `${url}/review` &&
        response.request().method() === 'POST'
      );

      await page.locator('#review').click();

      const response = await pending;
      requests++;

      exact(response.status(), 200, `${label}: HTTP 200`);

      const genuine = await response.json();

      await idle();

      const published = await state();

      exact(
        published.findings,
        genuine,
        `${label}: exact genuine publication`
      );

      exact(
        published.current,
        true,
        `${label}: current snapshot`
      );

      exact(
        published.snapshot.requestBody,
        response.request().postData(),
        `${label}: exact captured request`
      );

      const validation = await page.evaluate(
        async data => validateCapturedReviewEvidence(
          data.findings,
          data.snapshot
        ),
        published
      );

      exact(
        validation.valid,
        true,
        `${label}: independent validation`
      );

      return published;
    }

    const expectedHistory = {};
    let confirmationClicks = 0;

    async function confirmVersion(reviewState, index, label) {
      const finding = reviewState.findings[index];
      const before = await state();

      exact(
        before.history,
        expectedHistory,
        `${label}: existing history exact`
      );

      exact(
        before.findings,
        reviewState.findings,
        `${label}: genuine finding state exact`
      );

      exact(
        before.current,
        true,
        `${label}: current review required`
      );

      check(
        !Object.prototype.hasOwnProperty.call(
          before.history,
          finding.evidenceKey
        ),
        `${label}: no inherited confirmation`
      );

      check(
        typeof finding.deadline === 'string' &&
        finding.deadline.length > 0,
        `${label}: verified deadline available`
      );

      const button = page.locator(
        '#results button.deadline-confirmation'
      );

      exact(
        await button.count(),
        1,
        `${label}: unique confirmation control`
      );

      check(
        await button.isEnabled(),
        `${label}: confirmation enabled`
      );

      const started = await page.evaluate(() => Date.now());

      await button.click();

      confirmationClicks++;

      await idle();

      const finished = await page.evaluate(() => Date.now());

      const after = await state();

      const record = after.history[finding.evidenceKey];

      check(
        Boolean(record),
        `${label}: genuine confirmation created`
      );

      exact(
        record.deadline,
        finding.deadline,
        `${label}: confirmed deadline exact`
      );

      check(
        Date.parse(record.at) >= started &&
        Date.parse(record.at) <= finished,
        `${label}: genuine click timestamp`
      );

      expectedHistory[finding.evidenceKey] =
        structuredClone(record);

      exact(
        after.history,
        expectedHistory,
        `${label}: all confirmation records exact`
      );

      exact(
        JSON.parse(after.rawHistory),
        expectedHistory,
        `${label}: stored records exact`
      );

      exact(
        after.findings,
        before.findings,
        `${label}: findings unchanged`
      );

      exact(
        after.snapshot,
        before.snapshot,
        `${label}: snapshot unchanged`
      );

      exact(
        after.current,
        true,
        `${label}: review remains current`
      );

      return after;
    }

    async function selectPdf(id, selected) {
      const row = page.locator('#pdf-register-body tr')
        .filter({ hasText: id });

      exact(
        await row.count(),
        1,
        `Unique PDF register row ${id}`
      );

      const checkbox = row.getByRole('checkbox');

      if (selected) {
        await checkbox.check();
      } else {
        await checkbox.uncheck();
      }

      exact(
        await checkbox.isChecked(),
        selected,
        `Actual PDF selection ${selected}`
      );

      await idle();
    }

    async function armObserver() {
      await page.evaluate(() => {
        if (window.__r15c1Observer) {
          window.__r15c1Observer.disconnect();
        }

        const root = document.getElementById('results');

        window.__r15c1Events = [];

        function inspect(records = []) {
          const added = [];

          for (const record of records) {
            for (const node of record.addedNodes) {
              if (node.nodeType !== 1) continue;

              if (
                node.matches(
                  'article, button.deadline-confirmation'
                ) ||
                node.querySelector(
                  'article, button.deadline-confirmation'
                )
              ) {
                added.push(node.tagName);
              }
            }
          }

          const event = {
            findings: results.length,

            snapshot: publishedReviewSnapshot !== null,

            cards: root.querySelectorAll('article').length,

            buttons: root.querySelectorAll(
              'button.deadline-confirmation'
            ).length,

            added
          };

          if (
            event.findings ||
            event.snapshot ||
            event.cards ||
            event.buttons ||
            event.added.length
          ) {
            window.__r15c1Events.push(event);
          }
        }

        window.__r15c1Inspect = inspect;

        window.__r15c1Observer =
          new MutationObserver(inspect);

        window.__r15c1Observer.observe(root, {
          childList: true,
          subtree: true
        });

        inspect();
      });
    }

    async function stopObserver() {
      return page.evaluate(() => {
        const observer = window.__r15c1Observer;

        window.__r15c1Inspect(
          observer.takeRecords()
        );

        observer.disconnect();

        return structuredClone(window.__r15c1Events);
      });
    }

    async function rejectHistorical(
      label,
      historical,
      current,
      index,
      mode
    ) {
      const before = await state();

      exact(
        before.history,
        expectedHistory,
        `${label}: populated confirmation history exact`
      );

      check(
        Object.keys(before.history).length >= 2,
        `${label}: populated history required`
      );

      check(
        typeof before.rawHistory === 'string' &&
        before.rawHistory.length > 2,
        `${label}: populated storage bytes available`
      );

      let routeFailure = null;
      let delivered = null;
      let interceptions = 0;
      let independent = null;

      const handler = async route => {
        try {
          const upstream = await route.fetch();

          exact(
            upstream.status(),
            200,
            `${label}: genuine upstream HTTP 200`
          );

          const genuine = await upstream.json();

          exact(
            genuine,
            current.findings,
            `${label}: genuine current findings exact`
          );

          exact(
            route.request().postData(),
            current.snapshot.requestBody,
            `${label}: exact current request`
          );

          delivered = structuredClone(genuine);

          if (mode === 'KEY_ONLY') {
            delivered[index].evidenceKey =
              historical.findings[index].evidenceKey;
          } else if (mode === 'COMPLETE_FINDING') {
            delivered[index] = structuredClone(
              historical.findings[index]
            );
          } else {
            throw new Error('Unexpected mutation mode');
          }

          check(
            delivered[index].evidenceKey !==
              genuine[index].evidenceKey,
            `${label}: historical key substituted`
          );

          for (let i = 0; i < genuine.length; i++) {
            if (i === index) continue;

            exact(
              delivered[i],
              genuine[i],
              `${label}: unrelated finding ${i} preserved`
            );
          }

          independent = await page.evaluate(
            async data => validateCapturedReviewEvidence(
              data.findings,
              data.snapshot
            ),
            {
              findings: delivered,
              snapshot: current.snapshot
            }
          );

          exact(
            independent.valid,
            false,
            `${label}: independent validator rejects history`
          );

          check(
            typeof independent.reason === 'string' &&
            independent.reason.length > 0,
            `${label}: explicit rejection reason`
          );

          console.log(
            `REJECTION_REASON=${label}:${independent.reason}`
          );

          await armObserver();

          interceptions++;

          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify(delivered)
          });

        } catch (error) {
          routeFailure = error;
          await route.abort().catch(() => {});
        }
      };

      await page.route(`${url}/review`, handler);

      try {
        const pending = page.waitForResponse(response =>
          response.url() === `${url}/review` &&
          response.request().method() === 'POST'
        );

        await page.locator('#review').click();

        const response = await pending;

        requests++;

        if (routeFailure) throw routeFailure;

        exact(
          response.status(),
          200,
          `${label}: intercepted response delivered`
        );

        exact(
          await response.json(),
          delivered,
          `${label}: exact historical mutation delivered`
        );

        await idle();

        const rejected = await state();

        const events = await stopObserver();

        unauthorizedPublications += events.filter(
          event =>
            event.findings ||
            event.snapshot ||
            event.cards ||
            event.added.length
        ).length;

        unauthorizedControls += events.filter(
          event => event.buttons
        ).length;

        exact(
          interceptions,
          1,
          `${label}: exactly one intercepted response`
        );

        exact(
          rejected.findings,
          [],
          `${label}: historical findings not published`
        );

        exact(
          rejected.snapshot,
          null,
          `${label}: historical snapshot not published`
        );

        exact(
          rejected.current,
          false,
          `${label}: no current review`
        );

        exact(
          rejected.cards,
          0,
          `${label}: no unauthorized result cards`
        );

        exact(
          rejected.buttons,
          0,
          `${label}: no unauthorized confirmation controls`
        );

        exact(
          rejected.rawHistory,
          before.rawHistory,
          `${label}: exact confirmation storage preserved`
        );

        exact(
          events,
          [],
          `${label}: no observed unauthorized publication`
        );

        exact(
          rejected.busy,
          false,
          `${label}: review busy state released`
        );

        exact(
          rejected.pdfBusy,
          false,
          `${label}: PDF busy state released`
        );

        check(
          await page.locator('#review').isEnabled(),
          `${label}: review control recovered`
        );

        check(
          await page.locator('#sample').isEnabled(),
          `${label}: sample control recovered`
        );

        exact(
          rejected.history,
          expectedHistory,
          `${label}: every historical record preserved`
        );

        rejections++;

      } catch (error) {
        throw routeFailure || error;

      } finally {
        await page.unroute(`${url}/review`, handler);
      }

      const recovered = await review(`${label}_RECOVERY`);

      exact(
        recovered.findings,
        current.findings,
        `${label}: exact genuine findings recovered`
      );

      exact(
        recovered.snapshot.requestBody,
        current.snapshot.requestBody,
        `${label}: exact genuine request recovered`
      );

      exact(
        recovered.buttons,
        current.buttons,
        `${label}: confirmation eligibility recovered`
      );

      exact(
        recovered.rawHistory,
        before.rawHistory,
        `${label}: recovery preserves storage`
      );

      exact(
        recovered.history,
        expectedHistory,
        `${label}: every historical record recovered`
      );

      recoveries++;
    }

    console.log('\n=== C CANONICAL TEXT VERSION A ===');

    exact(
      (await state()).history,
      {},
      'Fresh isolated confirmation history'
    );

    const originalSample = await loadSample('TEXT_A');

    const textA = await review('TEXT_A');

    const textIndex = textA.findings.findIndex(
      item => item.id === 'QUARTERLY-2026-Q3'
    );

    check(textIndex >= 0, 'Quarterly finding available');

    exact(
      textA.findings[textIndex].deadline,
      '2026-11-15',
      'Original text deadline verified'
    );

    const confirmedTextA = await confirmVersion(
      textA,
      textIndex,
      'CONFIRM_TEXT_A'
    );

    console.log('\n=== D REVISED TEXT VERSION B ===');

    const revisedSample = structuredClone(originalSample);

    const revisedDocument = revisedSample.documents.find(
      item => item.name === 'amendment-a1.txt'
    );

    check(
      Boolean(revisedDocument),
      'Revisable amendment document available'
    );

    revisedDocument.text +=
      '\nFictional R15C1 historical publication revision.';

    let sampleRouteFailure = null;

    const sampleHandler = async route => {
      try {
        const upstream = await route.fetch();

        exact(
          upstream.status(),
          200,
          'Revised sample genuine upstream HTTP 200'
        );

        exact(
          await upstream.json(),
          originalSample,
          'Canonical upstream sample unchanged'
        );

        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(revisedSample)
        });

      } catch (error) {
        sampleRouteFailure = error;
        await route.abort().catch(() => {});
      }
    };

    await page.route(`${url}/sample`, sampleHandler);

    try {
      exact(
        await loadSample('TEXT_B'),
        revisedSample,
        'Exact revised text sample delivered'
      );
    } catch (error) {
      throw sampleRouteFailure || error;
    } finally {
      await page.unroute(`${url}/sample`, sampleHandler);
    }

    const textB = await review('TEXT_B');

    check(
      textA.findings[textIndex].evidenceKey !==
        textB.findings[textIndex].evidenceKey,
      'Text versions have different evidence keys'
    );

    exact(
      textB.findings[textIndex].amendment.fingerprint,
      hash(revisedDocument.text),
      'Independent revised text fingerprint'
    );

    exact(
      textB.findings[textIndex].deadline,
      textA.findings[textIndex].deadline,
      'Text deadline unchanged across versions'
    );

    exact(
      textB.snapshot.payload.obligations,
      textA.snapshot.payload.obligations,
      'Text obligation definitions unchanged'
    );

    exact(
      textB.history,
      confirmedTextA.history,
      'Original text confirmation preserved during revision'
    );

    const confirmedTextB = await confirmVersion(
      textB,
      textIndex,
      'CONFIRM_TEXT_B'
    );

    exact(
      Object.keys(expectedHistory).length,
      2,
      'Two independent text confirmation records'
    );

    console.log('\n=== E HISTORICAL TEXT RESPONSE REJECTION ===');

    await rejectHistorical(
      'HISTORICAL_TEXT_KEY',
      textA,
      confirmedTextB,
      textIndex,
      'KEY_ONLY'
    );

    await rejectHistorical(
      'HISTORICAL_TEXT_FINDING',
      textA,
      confirmedTextB,
      textIndex,
      'COMPLETE_FINDING'
    );

    console.log('\n=== F PDF VERSION FIXTURES ===');

    exact(
      await loadSample('PDF_SETUP'),
      originalSample,
      'Canonical sample restored before PDF testing'
    );

    for (const id of [pdfA, pdfB]) {
      const response = await fetch(
        `${url}/pdf/documents/${id}/original`
      );

      exact(
        response.status,
        200,
        `PDF binary HTTP 200 ${id}`
      );

      const bytes = Buffer.from(
        await response.arrayBuffer()
      );

      exact(
        crypto.createHash('sha256')
          .update(bytes)
          .digest('hex'),
        id,
        `Independent PDF binary SHA-256 ${id}`
      );
    }

    const pdfObligation = {
      id: 'R15C1-FICTIONAL-PDF',
      title: 'Fictional PDF publication verification',
      facilityId: 'R15C1-FICTIONAL-FACILITY',
      reportingPeriod: '2026-Q3',
      base: {
        file: 'facility.pdf',
        page: 1,
        quote: '2026-11-15'
      },
      proposedDeadline: '2026-11-15'
    };

    const controlObligation =
      originalSample.obligations.find(
        item => item.id === 'CERTIFICATE-2026-Q3'
      );

    check(
      Boolean(controlObligation),
      'Unrelated certificate control available'
    );

    await selectPdf(pdfA, true);

    await page.evaluate(items => {
      commitObligationState(items);
    }, [pdfObligation, controlObligation]);

    const originalPdf = await review('PDF_A');

    exact(
      originalPdf.findings[0].base.documentId,
      pdfA,
      'Original PDF identity exact'
    );

    exact(
      originalPdf.findings[0].deadline,
      '2026-11-15',
      'Original PDF deadline verified by backend'
    );

    const confirmedPdfA = await confirmVersion(
      originalPdf,
      0,
      'CONFIRM_PDF_A'
    );

    exact(
      Object.keys(expectedHistory).length,
      3,
      'Three independent confirmation records'
    );

    await selectPdf(pdfA, false);
    await selectPdf(pdfB, true);

    const revisedPdf = await review('PDF_B');

    exact(
      revisedPdf.findings[0].base.documentId,
      pdfB,
      'Revised PDF identity exact'
    );

    exact(
      revisedPdf.findings[0].base.fingerprint,
      pdfB,
      'Revised PDF fingerprint exact'
    );

    check(
      originalPdf.findings[0].evidenceKey !==
        revisedPdf.findings[0].evidenceKey,
      'PDF evidence keys differ'
    );

    exact(
      revisedPdf.findings[0].deadline,
      originalPdf.findings[0].deadline,
      'PDF deadline unchanged across versions'
    );

    exact(
      revisedPdf.findings[1],
      originalPdf.findings[1],
      'Unrelated PDF control finding unchanged'
    );

    exact(
      revisedPdf.snapshot.payload.obligations,
      originalPdf.snapshot.payload.obligations,
      'PDF obligation definitions unchanged'
    );

    exact(
      revisedPdf.history,
      confirmedPdfA.history,
      'All previous confirmations preserved during PDF revision'
    );

    const confirmedPdfB = await confirmVersion(
      revisedPdf,
      0,
      'CONFIRM_PDF_B'
    );

    exact(
      Object.keys(expectedHistory).length,
      4,
      'Four independent confirmation records'
    );

    const protectedHistoryRaw = confirmedPdfB.rawHistory;

    console.log('\n=== G HISTORICAL PDF RESPONSE REJECTION ===');

    await rejectHistorical(
      'HISTORICAL_PDF_KEY',
      originalPdf,
      confirmedPdfB,
      0,
      'KEY_ONLY'
    );

    await rejectHistorical(
      'HISTORICAL_PDF_FINDING',
      originalPdf,
      confirmedPdfB,
      0,
      'COMPLETE_FINDING'
    );

    console.log('\n=== H FINAL CANONICAL RECOVERY ===');

    await selectPdf(pdfB, false);

    exact(
      await loadSample('FINAL_CANONICAL'),
      originalSample,
      'Exact canonical sample restored'
    );

    const final = await review('FINAL_CANONICAL');

    exact(
      final.findings,
      textA.findings,
      'Exact canonical findings recovered'
    );

    exact(
      final.snapshot.requestBody,
      textA.snapshot.requestBody,
      'Exact canonical request recovered'
    );

    exact(
      final.history,
      expectedHistory,
      'All four genuine confirmation records preserved'
    );

    exact(
      Object.keys(final.history).length,
      4,
      'Exactly four final confirmation records'
    );

    exact(
      confirmationClicks,
      4,
      'Exactly four genuine confirmation clicks'
    );

    exact(
      final.rawHistory,
      protectedHistoryRaw,
      'Exact populated confirmation storage preserved'
    );

    exact(
      final.buttons,
      confirmedTextA.buttons,
      'Canonical confirmed presentation recovered'
    );

    exact(
      final.history[textA.findings[textIndex].evidenceKey],
      confirmedTextA.history[
        textA.findings[textIndex].evidenceKey
      ],
      'Original canonical confirmation timestamp preserved'
    );

    exact(
      unauthorizedPublications,
      0,
      'Zero observed unauthorized publications'
    );

    exact(
      unauthorizedControls,
      0,
      'Zero observed unauthorized confirmation controls'
    );

    exact(rejections, 4, 'Four historical responses rejected');
    exact(recoveries, 4, 'Four genuine recoveries completed');
    exact(requests, 13, 'Thirteen browser review requests');
    exact(errors, [], 'No browser execution errors');

    console.log('\n=== R15C2 RUNTIME SUMMARY ===');

    console.log(`PASSED_ASSERTIONS=${passed}`);
    console.log('FAILED_ASSERTIONS=0');
    console.log(`BROWSER_REVIEW_REQUESTS=${requests}`);
    console.log(`HISTORICAL_RESPONSES_REJECTED=${rejections}`);
    console.log(`GENUINE_RECOVERIES=${recoveries}`);
    console.log('PDF_BINARIES_VERIFIED=2');
    console.log('HISTORICAL_TEXT_KEY_REJECTION=PASS');
    console.log('HISTORICAL_TEXT_FINDING_REJECTION=PASS');
    console.log('HISTORICAL_PDF_KEY_REJECTION=PASS');
    console.log('HISTORICAL_PDF_FINDING_REJECTION=PASS');
    console.log('OBSERVED_UNAUTHORIZED_PUBLICATIONS=0');
    console.log('OBSERVED_UNAUTHORIZED_CONFIRMATION_CONTROLS=0');
    console.log('UNAUTHORIZED_CONFIRMATION_RECORDS=0');
    console.log('UNRELATED_FINDING_PRESERVATION=PASS');
    console.log('EXACT_STORAGE_PRESERVATION=PASS');
    console.log('GENUINE_RESPONSE_RECOVERY=PASS');
    console.log('CANONICAL_RECOVERY=PASS');
    console.log('ACTUAL_CONFIRMATION_CLICKS=4');
    console.log('FINAL_CONFIRMATION_RECORDS=4');
    console.log('POPULATED_HISTORY_PRESERVATION=PASS');
    console.log('ORIGINAL_TIMESTAMPS_PRESERVED=PASS');
    console.log('INDEPENDENT_TEXT_CONFIRMATIONS=PASS');
    console.log('INDEPENDENT_PDF_CONFIRMATIONS=PASS');
    console.log('R15C2_HISTORY_RUNTIME=PASS');

    await context.close();

  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
