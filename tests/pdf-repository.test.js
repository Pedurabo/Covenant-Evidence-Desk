'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { PdfRepository } = require('../pdf-repository');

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
  const repository = new PdfRepository();
  const bytes = makePdf();

  const fingerprint = createHash('sha256')
    .update(bytes)
    .digest('hex');

  const first = await repository.import(
    'facility.pdf',
    bytes
  );

  assert.equal(first.documentId, fingerprint);
  assert.equal(first.fingerprint, fingerprint);
  assert.equal(first.pageCount, 3);
  assert.equal(first.extractedPages, 2);
  assert.equal(first.evidenceGaps, 1);
  assert.equal(first.extractionStatus, 'PARTIAL');
  assert.equal(first.duplicate, false);
  assert.equal(repository.list().length, 1);

  console.log('PASS: PDF import and registration');

  assert.deepEqual(
    repository.original(first.documentId),
    bytes
  );

  console.log('PASS: Original PDF byte preservation');

  const evidence = repository.evidence(first.documentId);

  assert.ok(
    evidence.pages[0].text.includes('2026-11-15')
  );

  assert.ok(
    evidence.pages[1].text.includes('Amendment A2')
  );

  assert.equal(
    evidence.pages[2].status,
    'NO_EXTRACTABLE_TEXT'
  );

  console.log('PASS: Page-indexed evidence retrieval');

  const duplicate = await repository.import(
    'renamed-facility.pdf',
    bytes
  );

  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.documentId, first.documentId);
  assert.equal(repository.list().length, 1);

  assert.ok(
    duplicate.filenames.includes('renamed-facility.pdf')
  );

  console.log('PASS: Duplicate PDF isolation');

  const revised = Buffer.from(
    bytes.toString('ascii').replace(
      '2026-11-15',
      '2026-11-16'
    ),
    'ascii'
  );

  const second = await repository.import(
    'facility.pdf',
    revised
  );

  assert.notEqual(second.documentId, first.documentId);
  assert.equal(repository.list().length, 2);

  assert.ok(
    repository.evidence(second.documentId)
      .pages[0].text.includes('2026-11-16')
  );

  assert.ok(
    repository.evidence(first.documentId)
      .pages[0].text.includes('2026-11-15')
  );

  console.log('PASS: Revised PDF version isolation');

  const original = repository.original(first.documentId);
  original.fill(0);

  assert.deepEqual(
    repository.original(first.documentId),
    bytes
  );

  evidence.pages[0].text = 'Altered evidence';

  assert.ok(
    repository.evidence(first.documentId)
      .pages[0].text.includes('2026-11-15')
  );

  console.log('PASS: Stored evidence mutation protection');

  await assert.rejects(
    repository.import('invalid.pdf', Buffer.from('Invalid'))
  );

  await assert.rejects(
    repository.import('../invalid.pdf', bytes)
  );

  await assert.rejects(
    repository.import('invalid.txt', bytes)
  );

  assert.equal(repository.list().length, 2);

  console.log('PASS: Invalid import isolation');

  assert.equal(repository.original('missing'), null);
  assert.equal(repository.evidence('missing'), null);
  assert.equal(repository.describe('missing'), null);

  console.log('PASS: Unknown document handling');

  console.log('M2.6C-2 PASS: PDF repository acceptance complete.');
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
