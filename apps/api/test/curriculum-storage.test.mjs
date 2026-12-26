import test from 'node:test';
import assert from 'node:assert/strict';
import { isSafeCurriculumStorageKey, reconstructPdfPageText } from '../src/curriculum-storage.mjs';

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

test('reconstructs PDF text in reading order and preserves separated columns', () => {
  const items = [
    { str: 'Second', transform: [1, 0, 0, 1, 220, 700], width: 38 },
    { str: 'Heading', transform: [1, 0, 0, 1, 20, 700], width: 45 },
    { str: 'Row A', transform: [1, 0, 0, 1, 20, 680], width: 32 },
    { str: 'Value A', transform: [1, 0, 0, 1, 220, 680], width: 42 }
  ];
  assert.equal(reconstructPdfPageText(items), 'Heading\\tSecond\\nRow A\\tValue A');
});

test('falls back safely when PDF text items have no coordinates', () => {
  assert.equal(reconstructPdfPageText([{ str: 'Learning' }, { str: 'Outcome' }]), 'Learning Outcome');
  assert.equal(reconstructPdfPageText([]), '');
});
