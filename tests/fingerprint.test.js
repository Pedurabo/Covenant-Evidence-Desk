'use strict';

const assert = require('node:assert/strict');
const { DocumentRegister } = require('../document-register');

const register = new DocumentRegister();

const known = register.register('known.txt', Buffer.from('abc'));

assert.equal(
  known.fingerprint,
  'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
);

assert.equal(known.documentId, known.fingerprint);

console.log('PASS: Known SHA-256 reference vector');

const original = Buffer.from([0, 1, 2, 127, 128, 255]);
const changed = Buffer.from([0, 1, 2, 127, 128, 254]);

const first = register.register('binary.pdf', original);
const second = register.register('binary.pdf', changed);

assert.notEqual(first.fingerprint, second.fingerprint);
assert.equal(first.sizeBytes, original.length);

console.log('PASS: Binary byte sensitivity');

const renamed = register.register('renamed.pdf', original);

assert.equal(renamed.fingerprint, first.fingerprint);
assert.equal(renamed.documentId, first.documentId);
assert.equal(renamed.duplicate, true);

console.log('PASS: Filename-independent fingerprint');

const lf = register.register('lines.txt', Buffer.from('A\nB'));
const crlf = register.register('lines.txt', Buffer.from('A\r\nB'));

assert.notEqual(lf.fingerprint, crlf.fingerprint);

console.log('PASS: Original byte preservation');

const independent = new DocumentRegister();
const repeated = independent.register('binary.pdf', original);

assert.equal(repeated.fingerprint, first.fingerprint);
assert.equal(repeated.documentId, first.documentId);

console.log('PASS: Cross-instance fingerprint consistency');

for (const record of register.list()) {
  assert.match(record.fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(record.documentId, record.fingerprint);
}

console.log('PASS: Fingerprint format and identity integrity');

console.log('M2.4 PASS: SHA-256 fingerprint verification complete.');
