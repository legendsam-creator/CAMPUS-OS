import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafeCurriculumStorageKey } from '../src/curriculum-storage.mjs';

test('accepts generated UUID filenames for supported document formats', () => {
  assert.equal(isSafeCurriculumStorageKey('a1234567-b123-4123-8123-a123456789ab.pdf'), true);
  assert.equal(isSafeCurriculumStorageKey('a1234567-b123-4123-8123-a123456789ab.docx'), true);
});

test('rejects paths, malformed UUIDs and unsupported extensions', () => {
  for (const value of [
    '../a1234567-b123-4123-8123-a123456789ab.pdf',
    'a1234567-b123-4123-8123-a123456789ab.pdf/../../secret',
    'a1234567-b123-4123-8123-a123456789ab.exe',
    'not-a-uuid.pdf',
    '',
    null
  ]) {
    assert.equal(isSafeCurriculumStorageKey(value), false, String(value));
  }
});
