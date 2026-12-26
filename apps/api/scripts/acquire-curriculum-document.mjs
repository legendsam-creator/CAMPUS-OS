import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPool } from '../src/db.mjs';
import { applyMigrations } from '../src/migrations.mjs';
import { detectCurriculumDocumentType, fetchWithSafeRedirects, readLimitedResponse } from '../src/curriculum-acquisition.mjs';
import { validateKicdCatalogueUrl } from '../src/curriculum-discovery.mjs';
import { getSupabaseCurriculumClient } from '../src/supabase-curriculum.mjs';

const [documentId] = process.argv.slice(2);
if (!documentId) { process.stderr.write('Usage: npm run curriculum:acquire -- <document-id>\n'); process.exitCode = 2; }
else {
  const pool = createPool();
  try {
    await applyMigrations(pool);
    const found = await pool.query(\`SELECT d.id, d.source_id, d.canonical_url, d.discovered_from, d.rights_status,
      d.title, d.source_version, s.canonical_url AS source_url, l.code AS level_code, sub.name AS subject_name
      FROM curriculum_documents d
      JOIN curriculum_sources s ON s.id = d.source_id
      LEFT JOIN curriculum_levels l ON l.id = d.level_id
      LEFT JOIN curriculum_subjects sub ON sub.id = d.subject_id
      WHERE d.id = $1\`, [documentId]);
    if (!found.rowCount) throw new Error('Curriculum document was not found.');
    const doc = found.rows[0];
    const catalogue = validateKicdCatalogueUrl(doc.discovered_from);
    if (!['kicd.ac.ke', 'www.kicd.ac.ke'].includes(catalogue.hostname)) throw new Error('Document was not discovered from an official KICD catalogue page.');
    validateKicdCatalogueUrl(doc.source_url);
    const { response, finalUrl } = await fetchWithSafeRedirects(doc.canonical_url);
    if (!response.ok) throw new Error(\`Document download failed: HTTP \${response.status}\`);
    const bytes = await readLimitedResponse(response);
    const { extension, mime } = detectCurriculumDocumentType(response.headers.get('content-type'), bytes, doc.canonical_url);
    const checksum = createHash('sha256').update(bytes).digest('hex');
    const storageKey = \`\${randomUUID()}.\${extension}\`;
    const supabase = getSupabaseCurriculumClient();
    let supabaseRecord = null;

    if (supabase) {
      supabaseRecord = await supabase.uploadOriginal({
        documentId,
        doc,
        bytes,
        extension,
        mime: mime || (extension === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
        checksum,
        finalUrl
      });
    } else {
      const storageDir = resolve(process.env.CURRICULUM_STORAGE_DIR || '.data/curriculum');
      await mkdir(storageDir, { recursive: true });
      await writeFile(join(storageDir, storageKey), bytes, { flag: 'wx', mode: 0o600 });
    }

    const metadata = supabaseRecord ? {
      storageBackend: 'supabase',
      supabaseDocumentId: supabaseRecord.id,
      supabaseStorageBucket: supabaseRecord.bucket,
      supabaseStoragePath: supabaseRecord.storagePath
    } : { storageBackend: 'local' };
    await pool.query(\`UPDATE curriculum_documents SET canonical_url = $1, mime_type = $2, byte_size = $3,
      checksum_sha256 = $4, storage_key = $5, acquisition_status = 'acquired', retrieved_at = now(),
      updated_at = now(), warnings = '[]'::jsonb, metadata = COALESCE(metadata, '{}'::jsonb) || $6::jsonb
      WHERE id = $7\`,
      [doc.canonical_url, mime || (extension === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'),
        bytes.length, checksum, storageKey, JSON.stringify(metadata), documentId]);
    process.stdout.write(JSON.stringify({
      documentId, title: doc.title, finalUrl, byteSize: bytes.length, checksumSha256: checksum,
      storageBackend: supabase ? 'supabase' : 'local',
      supabaseDocumentId: supabaseRecord?.id ?? null,
      supabaseStoragePath: supabaseRecord?.storagePath ?? null,
      rightsStatus: doc.rights_status
    }, null, 2) + '\n');
  } catch (error) {
    await pool.query("UPDATE curriculum_documents SET acquisition_status = 'failed', warnings = jsonb_build_array($1::text), updated_at = now() WHERE id = $2", [error.message, documentId]).catch(() => {});
    process.stderr.write(\`KICD document acquisition failed: \${error.message}\n\`); process.exitCode = 1;
  } finally { await pool.end(); }
}