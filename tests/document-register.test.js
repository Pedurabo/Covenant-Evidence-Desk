'use strict';

const assert = require('node:assert/strict');
const { DocumentRegister } = require('../document-register');

const register = new DocumentRegister();

const original = Buffer.from('Fictional agreement version 1');
const revised = Buffer.from('Fictional agreement version 2');

const first = register.register('facility.txt', original);

assert.equal(first.name, 'facility.txt');
assert.equal(first.format, 'TXT');
assert.equal(first.fingerprint.length, 64);
assert.equal(first.sizeBytes, original.length);
assert.equal(first.extractionStatus, 'PENDING');
assert.equal(first.duplicate, false);
assert.equal(register.count(), 1);

console.log('PASS: Document registration');

const duplicate = register.register('facility.txt', original);

assert.equal(duplicate.duplicate, true);
assert.equal(duplicate.documentId, first.documentId);
assert.equal(register.count(), 1);

console.log('PASS: Duplicate detection');

const renamed = register.register('renamed-facility.txt', original);

assert.equal(renamed.duplicate, true);
assert.equal(renamed.documentId, first.documentId);
assert.equal(register.count(), 1);
assert.ok(renamed.filenames.includes('renamed-facility.txt'));

console.log('PASS: Renamed duplicate detection');

const second = register.register('facility.txt', revised);

assert.notEqual(second.fingerprint, first.fingerprint);
assert.equal(second.duplicate, false);
assert.equal(register.count(), 2);

console.log('PASS: Document version isolation');

assert.throws(() => register.register('invalid.exe', original));
assert.throws(() => register.register('', original));
assert.throws(() => register.register('empty.txt', Buffer.alloc(0)));

console.log('PASS: Invalid document rejection');

assert.equal(register.list().length, 2);
assert.equal(register.get(first.documentId).name, 'facility.txt');
assert.equal(register.get('missing-document'), null);

console.log('PASS: Document retrieval');

const retrieved = register.get(first.documentId);
retrieved.name = 'Modified externally';

assert.equal(register.get(first.documentId).name, 'facility.txt');

console.log('PASS: Register integrity');

console.log('M2.3B PASS: All document register tests passed.');
