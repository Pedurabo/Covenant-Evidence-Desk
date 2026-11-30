'use strict';

const { createHash } = require('node:crypto');

const MAX_PDF_BYTES = 25 * 1024 * 1024;
const MAX_PAGES = 500;

async function extractPdf(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
    throw new Error('PDF content must be a non-empty Buffer.');
  }

  if (bytes.length > MAX_PDF_BYTES) {
    throw new Error('PDF exceeds the 25 MiB import limit.');
  }

  if (!bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) {
    throw new Error('Invalid PDF signature.');
  }

  const fingerprint = createHash('sha256')
    .update(bytes)
    .digest('hex');

  const pdfjs = await import(
    'pdfjs-dist/legacy/build/pdf.mjs'
  );

  const loadingTask = pdfjs.getDocument({
    data: Uint8Array.from(bytes),
    isEvalSupported: false,
    useSystemFonts: true,
    stopAtErrors: true
  });

  const pages = [];

  try {
    const pdf = await loadingTask.promise;

    if (pdf.numPages > MAX_PAGES) {
      throw new Error('PDF exceeds the 500-page import limit.');
    }

    for (let number = 1; number <= pdf.numPages; number++) {
      let page;

      try {
        page = await pdf.getPage(number);
        const content = await page.getTextContent();

        let text = '';

        for (const item of content.items) {
          if (typeof item.str !== 'string') continue;

          text += item.str;
          text += item.hasEOL ? '\n' : ' ';
        }

        text = text.replace(/[ \t]+\n/g, '\n').trim();

        pages.push({
          page: number,
          text,
          status: text.length
            ? 'EXTRACTED'
            : 'NO_EXTRACTABLE_TEXT'
        });

      } catch {
        pages.push({
          page: number,
          text: '',
          status: 'EXTRACTION_FAILED'
        });
      } finally {
        if (page) page.cleanup();
      }
    }

    const extractedPages = pages.filter(
      page => page.status === 'EXTRACTED'
    ).length;

    return {
      fingerprint,
      sizeBytes: bytes.length,
      pageCount: pdf.numPages,
      extractedPages,
      evidenceGaps: pdf.numPages - extractedPages,
      extractionStatus:
        extractedPages === pdf.numPages
          ? 'COMPLETE'
          : extractedPages === 0
            ? 'UNREADABLE'
            : 'PARTIAL',
      pages
    };

  } finally {
    await loadingTask.destroy();
  }
}

module.exports = {
  extractPdf,
  MAX_PDF_BYTES,
  MAX_PAGES
};
