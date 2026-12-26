import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createPool } from '../src/db.mjs';
import { applyMigrations } from '../src/migrations.mjs';

const [documentId] = process.argv.slice(2);
const maxBytes = 80 * 1024 * 1024;
const allowedHosts = new Set(['kicd.ac.ke', 'www.kicd.ac.ke', 'drive.google.com', 'docs.google.com', 'drive.usercontent.google.com', 'docs.googleusercontent.com']);
function checkedUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !allowedHosts.has(url.hostname) || url.username || url.password || (url.port && url.port !== '443'))
    throw new Error('Document URL or redirect is outside the approved HTTPS host allowlist.');
  return url;
}
async function fetchWithSafeRedirects(value) {
  let url = checkedUrl(value);
  for (let hop = 0; hop <= 4; hop++) {
    const response = await fetch(url, { redirect: 'manual', headers: { 'user-agent': 'CampusOS-KICD-Document-Acquirer/1.0' } });
    if (![301, 302, 303, 307, 308].includes(response.status)) return { response, finalUrl: url.href };
    const location = response.headers.get('location');
    if (!location || hop === 4) throw new Error('Document redirect chain is invalid or too long.');
    url = checkedUrl(new URL(location, url).href);
  }
  throw new Error('Document redirect limit exceeded.');
}
async function readLimited(response) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new Error('Document exceeds the 80 MB acquisition limit.');
  if (!response.body) throw new Error('Document response has no body.');
  const reader = response.body.getReader();
  const chunks = []; let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) { await reader.cancel(); throw new Error('Document exceeds the 80 MB acquisition limit.'); }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

if (!documentId) { process.stderr.write('Usage: npm run curriculum:acquire -- <document-id>\n'); process.exitCode = 2; }
else {
  const pool = createPool();
  try {
    await applyMigrations(pool);
    const found = await pool.query(`SELECT d.id, d.canonical_url, d.discovered_from, d.rights_status, d.title,
      s.canonical_url AS source_url FROM curriculum_documents d JOIN curriculum_sources s ON s.id = d.source_id WHERE d.id = $1`, [documentId]);
    if (!found.rowCount) throw new Error('Curriculum document was not found.');
    const doc = found.rows[0];
    const catalogue = checkedUrl(doc.discovered_from);
    if (!['kicd.ac.ke', 'www.kicd.ac.ke'].includes(catalogue.hostname)) throw new Error('Document was not discovered from an official KICD catalogue page.');
    checkedUrl(doc.source_url);
    const { response, finalUrl } = await fetchWithSafeRedirects(doc.canonical_url);
    if (!response.ok) throw new Error(`Document download failed: HTTP ${response.status}`);
    const bytes = await readLimited(response);
    const mime = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    let extension;
    if (mime === 'application/pdf' || bytes.subarray(0, 5).toString() === '%PDF-') {
      if (bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error('The response claims to be a PDF but its file signature is invalid.');
      extension = 'pdf';
    } else if ((mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || /\.docx(?:$|[?#])/i.test(doc.canonical_url)) && bytes[0] === 0x50 && bytes[1] === 0x4b) {
      extension = 'docx';
    } else {
      throw new Error(`Unsupported document type (${mime || 'unknown'}). Only PDF and DOCX are accepted.`);
    }
    const checksum = createHash('sha256').update(bytes).digest('hex');
    const storageDir = resolve(process.env.CURRICULUM_STORAGE_DIR || '.data/curriculum');
    await mkdir(storageDir, { recursive: true });
    const storageKey = `${randomUUID()}.${extension}`;
    await writeFile(join(storageDir, storageKey), bytes, { flag: 'wx', mode: 0o600 });
    await pool.query(`UPDATE curriculum_documents SET canonical_url = $1, mime_type = $2, byte_size = $3,
      checksum_sha256 = $4, storage_key = $5, acquisition_status = 'acquired', retrieved_at = now(),
      updated_at = now(), warnings = '[]'::jsonb WHERE id = $6`,
      [doc.canonical_url, mime || (extension === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), bytes.length, checksum, storageKey, documentId]);
    process.stdout.write(JSON.stringify({ documentId, title: doc.title, finalUrl, byteSize: bytes.length, checksumSha256: checksum, storageKey, rightsStatus: doc.rights_status }, null, 2) + '\n');
  } catch (error) {
    await pool.query("UPDATE curriculum_documents SET acquisition_status = 'failed', warnings = jsonb_build_array($1::text), updated_at = now() WHERE id = $2", [error.message, documentId]).catch(() => {});
    process.stderr.write(`KICD document acquisition failed: ${error.message}\n`); process.exitCode = 1;
  } finally { await pool.end(); }
}