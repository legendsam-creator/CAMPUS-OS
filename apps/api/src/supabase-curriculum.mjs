import { createHash } from 'node:crypto';

const DEFAULT_BUCKET = 'curriculum-private';
const MAX_DOCUMENT_BYTES = 80 * 1024 * 1024;

function encodeStoragePath(path) {
  return path.split('/').map(encodeURIComponent).join('/');
}

function safeFilename(value, extension) {
  const base = String(value || 'curriculum-document')
    .normalize('NFKD').replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '').slice(0, 100) || 'curriculum-document';
  return base.toLowerCase().endsWith('.' + extension) ? base : base + '.' + extension;
}

function driveDocumentId(value) {
  try {
    const url = new URL(value);
    const pathMatch = url.pathname.match(/\/file\/d\/([^/]+)/);
    return pathMatch?.[1] || url.searchParams.get('id');
  } catch {
    return null;
  }
}

function mapRightsStatus(value) {
  if (value === 'open_license' || value === 'open_reuse') return 'open_reuse';
  if (value === 'metadata_only' || value === 'public_metadata_only') return 'metadata_only';
  if (value === 'permission_required') return 'permission_required';
  return 'restricted';
}

export function createSupabaseCurriculumClient({ url, adminKey, bucket = DEFAULT_BUCKET }, fetchImpl = fetch) {
  if (!url || !adminKey) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY (or legacy SUPABASE_SERVICE_ROLE_KEY) are required.');
  const base = new URL(url);
  if (base.protocol !== 'https:' || base.username || base.password || base.pathname !== '/') {
    throw new Error('SUPABASE_URL must be a clean HTTPS project URL.');
  }
  const projectUrl = base.origin;

  async function request(path, { method = 'GET', headers = {}, body, raw = false } = {}) {
    const response = await fetchImpl(projectUrl + path, {
      method,
      headers: {
        apikey: adminKey,
        ...(adminKey.startsWith('sb_secret_') ? {} : { authorization: 'Bearer ' + adminKey }),
        ...(body === undefined || raw ? {} : { 'content-type': 'application/json' }),
        ...headers
      },
      body
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 600);
      throw new Error('Supabase request failed (' + response.status + ') for ' + path.split('?')[0] + ': ' + detail);
    }
    if (response.status === 204) return null;
    if (raw) return Buffer.from(await response.arrayBuffer());
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  async function findSource(doc) {
    const exact = new URLSearchParams({ select: 'id', source_document_url: 'eq.' + doc.canonical_url });
    let rows = await request('/rest/v1/curriculum_sources?' + exact);
    if (rows?.[0]?.id) return rows[0].id;

    const externalId = driveDocumentId(doc.canonical_url);
    if (externalId) {
      const byExternalId = new URLSearchParams({ select: 'id', source_document_id: 'eq.' + externalId });
      rows = await request('/rest/v1/curriculum_sources?' + byExternalId);
      if (rows?.[0]?.id) return rows[0].id;
    }

    if (doc.level_code && doc.subject_name) {
      const bySubject = new URLSearchParams({
        select: 'id',
        level_code: 'eq.' + doc.level_code.replaceAll('-', '_'),
        subject_name: 'ilike.*' + doc.subject_name.replace(/[,*()]/g, '') + '*'
      });
      rows = await request('/rest/v1/curriculum_sources?' + bySubject);
      if (rows?.length === 1) return rows[0].id;
    }
    throw new Error('No matching KICD source record exists in Supabase. Register the exact official document URL or source document ID first.');
  }

  async function uploadOriginal({ documentId, doc, bytes, extension, mime, checksum, finalUrl }) {
    if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > MAX_DOCUMENT_BYTES) {
      throw new Error('Curriculum source bytes are empty or exceed the 80 MB upload limit.');
    }
    const sourceId = await findSource(doc);
    const storagePath = 'documents/' + documentId + '/' + checksum + '.' + extension;
    await request('/storage/v1/object/' + encodeURIComponent(bucket) + '/' + encodeStoragePath(storagePath), {
      method: 'POST',
      raw: true,
      body: bytes,
      headers: {
        'content-type': mime,
        'x-upsert': 'true',
        'cache-control': 'private, max-age=0'
      }
    });

    const payload = {
      source_id: sourceId,
      original_url: doc.canonical_url,
      storage_bucket: bucket,
      storage_path: storagePath,
      filename: safeFilename(doc.title, extension),
      mime_type: mime,
      byte_size: bytes.length,
      sha256: checksum,
      acquisition_status: 'acquired',
      rights_status: mapRightsStatus(doc.rights_status),
      metadata: {
        local_document_id: documentId,
        local_source_id: doc.source_id,
        title: doc.title,
        discovered_from: doc.discovered_from,
        source_version: doc.source_version,
        final_url: finalUrl,
        acquired_at: new Date().toISOString()
      }
    };
    const params = new URLSearchParams({ on_conflict: 'source_id,sha256', select: 'id,source_id,storage_bucket,storage_path,sha256' });
    const rows = await request('/rest/v1/curriculum_documents?' + params, {
      method: 'POST',
      headers: { prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify(payload)
    });
    if (!rows?.[0]?.id) throw new Error('Supabase accepted the upload but did not return a curriculum document record.');
    return { ...rows[0], bucket, storagePath };
  }

  async function downloadOriginal(storagePath) {
    return request('/storage/v1/object/authenticated/' + encodeURIComponent(bucket) + '/' + encodeStoragePath(storagePath), { raw: true });
  }

  async function recordExtraction({ supabaseDocumentId, parserVersion, pages, pageCount, method, warnings = [] }) {
    if (!supabaseDocumentId) throw new Error('Supabase curriculum document ID is missing; reacquire the document with Supabase storage enabled.');
    const runs = await request('/rest/v1/curriculum_extraction_runs?select=id', {
      method: 'POST',
      headers: { prefer: 'return=representation' },
      body: JSON.stringify({
        document_id: supabaseDocumentId,
        parser_version: parserVersion,
        extraction_method: method,
        status: 'running',
        started_at: new Date().toISOString()
      })
    });
    const runId = runs?.[0]?.id;
    if (!runId) throw new Error('Supabase did not return an extraction run ID.');

    try {
      const pageRows = pages.map((page) => ({
        extraction_run_id: runId,
        page_number: page.pageNumber,
        extracted_text: page.text,
        text_sha256: createHash('sha256').update(page.text, 'utf8').digest('hex'),
        page_metadata: { character_count: page.text.length }
      }));
      for (let offset = 0; offset < pageRows.length; offset += 100) {
        await request('/rest/v1/curriculum_pages', {
          method: 'POST',
          headers: { prefer: 'return=minimal' },
          body: JSON.stringify(pageRows.slice(offset, offset + 100))
        });
      }

      const comparisonRows = pageRows.map((page) => ({
        extraction_run_id: runId,
        page_number: page.page_number,
        original_page_sha256: null,
        extracted_text_sha256: page.text_sha256,
        comparison_status: page.extracted_text.length < 20 ? 'unreadable' : 'review_required',
        confidence: null,
        issue_summary: page.extracted_text.length < 20
          ? 'Insufficient extracted text; OCR or manual inspection is required.'
          : 'Text extracted. Visual and semantic comparison against the original page is still required.'
      }));
      for (let offset = 0; offset < comparisonRows.length; offset += 100) {
        await request('/rest/v1/curriculum_page_comparisons', {
          method: 'POST',
          headers: { prefer: 'return=minimal' },
          body: JSON.stringify(comparisonRows.slice(offset, offset + 100))
        });
      }

      await request('/rest/v1/curriculum_extraction_runs?id=eq.' + encodeURIComponent(runId), {
        method: 'PATCH',
        headers: { prefer: 'return=minimal' },
        body: JSON.stringify({
          status: 'completed',
          page_count: pageCount,
          completed_at: new Date().toISOString(),
          error_summary: warnings.length ? warnings.join(' | ').slice(0, 2000) : null
        })
      });
      return { runId, pagesPersisted: pageRows.length, comparisonsPersisted: comparisonRows.length };
    } catch (error) {
      await request('/rest/v1/curriculum_extraction_runs?id=eq.' + encodeURIComponent(runId), {
        method: 'PATCH',
        headers: { prefer: 'return=minimal' },
        body: JSON.stringify({ status: 'failed', error_summary: error.message.slice(0, 2000), completed_at: new Date().toISOString() })
      }).catch(() => {});
      throw error;
    }
  }

  return { bucket, uploadOriginal, downloadOriginal, recordExtraction };
}

export function getSupabaseCurriculumClient(env = process.env, fetchImpl = fetch) {
  const url = env.SUPABASE_URL;
  const adminKey = env.SUPABASE_SECRET_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url && !adminKey) return null;
  if (!url || !adminKey) {
    throw new Error('Set SUPABASE_URL and SUPABASE_SECRET_KEY (or the legacy SUPABASE_SERVICE_ROLE_KEY) to enable Supabase curriculum storage.');
  }
  return createSupabaseCurriculumClient({
    url,
    adminKey,
    bucket: env.SUPABASE_CURRICULUM_BUCKET || DEFAULT_BUCKET
  }, fetchImpl);
}
