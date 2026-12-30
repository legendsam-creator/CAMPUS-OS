import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectCurriculumDocumentType,
  fetchWithSafeRedirects,
  readLimitedResponse,
  validateCurriculumDocumentUrl
} from '../src/curriculum-acquisition.mjs';

test('accepts approved KICD and Google document download hosts', () => {
  assert.equal(validateCurriculumDocumentUrl('https://kicd.ac.ke/design.pdf').hostname, 'kicd.ac.ke');
  assert.equal(validateCurriculumDocumentUrl('https://drive.google.com/uc?id=123').hostname, 'drive.google.com');
  assert.equal(validateCurriculumDocumentUrl('https://doc-12.docs.googleusercontent.com/export').hostname, 'doc-12.docs.googleusercontent.com');
});

test('rejects insecure URLs, untrusted hosts, credentials and unusual ports', () => {
  for (const value of [
    'http://kicd.ac.ke/design.pdf',
    'https://example.com/design.pdf',
    'https://user:pass@drive.google.com/file',
    'https://drive.google.com:8443/file'
  ]) {
    assert.throws(() => validateCurriculumDocumentUrl(value), value);
  }
});

test('follows redirects only when every destination remains allowlisted', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url.href);
    if (calls.length === 1) {
      return new Response(null, { status: 302, headers: { location: 'https://doc-12.docs.googleusercontent.com/download' } });
    }
    return new Response(new Uint8Array([37, 80, 68, 70, 45, 49]), {
      status: 200,
      headers: { 'content-type': 'application/pdf' }
    });
  };
  const result = await fetchWithSafeRedirects('https://drive.google.com/uc?id=123', fetchImpl);
  assert.equal(calls.length, 2);
  assert.equal(result.finalUrl, 'https://doc-12.docs.googleusercontent.com/download');
  assert.equal(result.response.status, 200);
});

test('blocks a redirect to an untrusted host before requesting it', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url.href);
    return new Response(null, { status: 302, headers: { location: 'https://attacker.example/file.pdf' } });
  };
  await assert.rejects(
    fetchWithSafeRedirects('https://drive.google.com/uc?id=123', fetchImpl),
    /allowlist/
  );
  assert.equal(calls.length, 1);
});

test('enforces declared and streamed document size limits', async () => {
  const declaredTooLarge = new Response(new Uint8Array([1]), { headers: { 'content-length': '10' } });
  await assert.rejects(readLimitedResponse(declaredTooLarge, 4), /configured acquisition size limit/);
  const streamedTooLarge = new Response(new Uint8Array([1, 2, 3, 4, 5]));
  await assert.rejects(readLimitedResponse(streamedTooLarge, 4), /configured acquisition size limit/);
});

test('validates PDF and DOCX signatures rather than trusting MIME alone', () => {
  const pdf = Buffer.from('%PDF-1.7');
  assert.deepEqual(detectCurriculumDocumentType('application/pdf', pdf, 'https://kicd.ac.ke/file'), {
    extension: 'pdf',
    mime: 'application/pdf'
  });
  assert.throws(() => detectCurriculumDocumentType('application/pdf', Buffer.from('<html>'), 'https://kicd.ac.ke/file'), /signature/);
  assert.deepEqual(detectCurriculumDocumentType(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    'https://docs.google.com/export'
  ), {
    extension: 'docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  });
  assert.throws(() => detectCurriculumDocumentType(
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    Buffer.from([0x50, 0x4b]),
    'https://docs.google.com/export'
  ), /Unsupported document type/);
  assert.throws(() => detectCurriculumDocumentType('text/html', Buffer.from('<html>'), 'https://kicd.ac.ke/file'), /Unsupported document type/);
});
