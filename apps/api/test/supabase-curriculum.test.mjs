import test from 'node:test';
import assert from 'node:assert/strict';
import { createSupabaseCurriculumClient, getSupabaseCurriculumClient } from '../src/supabase-curriculum.mjs';

test('requires a complete server-only Supabase configuration', () => {
  assert.equal(getSupabaseCurriculumClient({}), null);
  assert.ok(getSupabaseCurriculumClient({ SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SECRET_KEY: 'sb_secret_test_key' }));
  assert.throws(() => getSupabaseCurriculumClient({ SUPABASE_URL: 'https://example.supabase.co' }), /SUPABASE_SECRET_KEY/);
  assert.throws(() => createSupabaseCurriculumClient({ url: 'http://example.supabase.co', adminKey: 'secret' }), /HTTPS/);
});

test('uploads an original and upserts its provenance metadata without exposing the key in the URL', async () => {
  const calls = [];
  const client = createSupabaseCurriculumClient({
    url: 'https://project.supabase.co',
    adminKey: 'sb_secret_test_key',
    bucket: 'curriculum-private'
  }, async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/rest/v1/curriculum_sources?')) {
      return new Response(JSON.stringify([{ id: '5b81703c-ac00-4643-9077-d487c3951205' }]), { status: 200 });
    }
    if (String(url).includes('/storage/v1/object/')) return new Response(JSON.stringify({ Key: 'stored' }), { status: 200 });
    if (String(url).includes('/rest/v1/curriculum_documents?')) {
      return new Response(JSON.stringify([{ id: '11111111-1111-4111-8111-111111111111', source_id: '5b81703c-ac00-4643-9077-d487c3951205' }]), { status: 201 });
    }
    throw new Error('Unexpected request');
  });

  const result = await client.uploadOriginal({
    documentId: '22222222-2222-4222-8222-222222222222',
    doc: {
      canonical_url: 'https://kicd.ac.ke/design.pdf',
      title: 'Aviation Technology Grade 10',
      rights_status: 'permission_required',
      source_id: '33333333-3333-4333-8333-333333333333',
      discovered_from: 'https://kicd.ac.ke/catalogue/',
      source_version: 'June 2024',
      level_code: 'GRADE-10',
      subject_name: 'Aviation'
    },
    bytes: Buffer.from('%PDF-1.7'),
    extension: 'pdf',
    mime: 'application/pdf',
    checksum: 'a'.repeat(64),
    finalUrl: 'https://kicd.ac.ke/design.pdf'
  });

  assert.equal(result.id, '11111111-1111-4111-8111-111111111111');
  assert.equal(calls.length, 3);
  assert.equal(calls[1].options.headers['x-upsert'], 'true');
  assert.equal(calls[1].options.headers.apikey, 'sb_secret_test_key');
  assert.equal(calls[1].options.headers.authorization, undefined);
  assert.equal(calls[1].url.includes('sb_secret_test_key'), false);
  assert.equal(calls[2].options.headers.prefer, 'resolution=merge-duplicates,return=representation');
});

test('records page text and comparison results as review-required, never auto-matched', async () => {
  const calls = [];
  const client = createSupabaseCurriculumClient({
    url: 'https://project.supabase.co',
    adminKey: 'server-secret'
  }, async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).includes('/rest/v1/curriculum_extraction_runs?select=id')) {
      return new Response(JSON.stringify([{ id: '44444444-4444-4444-8444-444444444444' }]), { status: 201 });
    }
    return new Response(null, { status: 204 });
  });

  const result = await client.recordExtraction({
    supabaseDocumentId: '11111111-1111-4111-8111-111111111111',
    parserVersion: '1.2.0',
    pages: [{ pageNumber: 1, text: 'This is enough text to require a human comparison.' }, { pageNumber: 2, text: '' }],
    pageCount: 2,
    method: 'text'
  });

  assert.equal(result.pagesPersisted, 2);
  assert.equal(result.comparisonsPersisted, 2);
  const comparisonCall = calls.find((call) => call.url.endsWith('/rest/v1/curriculum_page_comparisons'));
  const comparisons = JSON.parse(comparisonCall.options.body);
  assert.equal(comparisons[0].comparison_status, 'review_required');
  assert.equal(comparisons[1].comparison_status, 'unreadable');
  assert.equal(comparisons[0].original_page_sha256, null);
});

test('legacy service role keys retain the bearer header for backward compatibility', async () => {
  const client = createSupabaseCurriculumClient({
    url: 'https://project.supabase.co',
    adminKey: 'legacy-service-role-jwt'
  }, async (_url, options) => {
    assert.equal(options.headers.apikey, 'legacy-service-role-jwt');
    assert.equal(options.headers.authorization, 'Bearer legacy-service-role-jwt');
    return new Response(JSON.stringify([]), { status: 200 });
  });
  await client.downloadOriginal('documents/example.pdf').catch(() => {});
});
