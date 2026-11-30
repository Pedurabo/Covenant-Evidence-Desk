'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { extractPdf } = require('../pdf-extractor');

function makePdf() {
  const stream = text =>
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`;

  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',

    '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',

    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 7 0 R >>',

    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 8 0 R >>',

    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 6 0 R >> >> /Contents 9 0 R >>',

    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',

    stream('BT /F1 12 Tf 50 740 Td (Quarterly statements are due on 2026-11-15.) Tj ET'),

    stream('BT /F1 12 Tf 50 740 Td (Compliance certificate requires Amendment A2.) Tj ET'),

    stream('')
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];

  objects.forEach((object, index) => {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });

  const xref = Buffer.byteLength(pdf);

  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';

  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }

  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\n`;
  pdf += `startxref\n${xref}\n%%EOF\n`;

  return Buffer.from(pdf, 'ascii');
}

async function main() {
  const bytes = makePdf();

  const originalFingerprint = createHash('sha256')
    .update(bytes)
    .digest('hex');

  const result = await extractPdf(bytes);

  assert.equal(result.pageCount, 3);
  assert.equal(result.pages.length, 3);

  console.log('PASS: Genuine PDF parsing');

  assert.deepEqual(
    result.pages.map(page => page.page),
    [1, 2, 3]
  );

  console.log('PASS: Original page numbering');

  assert.ok(result.pages[0].text.includes('2026-11-15'));
  assert.ok(result.pages[1].text.includes('Amendment A2'));
  assert.ok(!result.pages[1].text.includes('2026-11-15'));

  console.log('PASS: Page-specific text isolation');

  assert.equal(result.pages[2].text, '');
  assert.equal(
    result.pages[2].status,
    'NO_EXTRACTABLE_TEXT'
  );

  assert.equal(result.extractedPages, 2);
  assert.equal(result.evidenceGaps, 1);
  assert.equal(result.extractionStatus, 'PARTIAL');

  console.log('PASS: Blank-page evidence gap');

  assert.equal(result.fingerprint, originalFingerprint);

  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    originalFingerprint
  );

  console.log('PASS: Original PDF byte integrity');

  await assert.rejects(
    extractPdf(Buffer.from('Not a PDF')),
    /Invalid PDF signature/
  );

  await assert.rejects(
    extractPdf(Buffer.alloc(0)),
    /non-empty Buffer/
  );

  await assert.rejects(
    extractPdf(Buffer.from('%PDF-1.4\nInvalid document'))
  );

  console.log('PASS: Invalid PDF rejection');

  console.log('M2.5B PASS: PDF extraction acceptance complete.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
