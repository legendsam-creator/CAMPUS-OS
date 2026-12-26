import { randomUUID } from 'node:crypto';
import { createPool } from '../src/db.mjs';
import { applyMigrations } from '../src/migrations.mjs';

const [sourceId] = process.argv.slice(2);
const trustedCatalogueHosts = new Set(['kicd.ac.ke', 'www.kicd.ac.ke']);
const trustedFileHosts = new Set([...trustedCatalogueHosts, 'drive.google.com', 'docs.google.com']);
const clean = (value) => value.replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const safeHttpsUrl = (value, hosts) => {
  const url = new URL(value);
  if (url.protocol !== 'https:' || !hosts.has(url.hostname) || url.username || url.password || (url.port && url.port !== '443'))
    throw new Error('The URL is not on an approved HTTPS KICD/document host.');
  return url;
};

if (!sourceId) {
  process.stderr.write('Usage: npm run curriculum:discover -- <curriculum-source-id>\n');
  process.exitCode = 2;
} else {
  const pool = createPool();
  try {
    await applyMigrations(pool);
    const sourceResult = await pool.query('SELECT id, stage, title, canonical_url, source_version, license_status, attribution FROM curriculum_sources WHERE id = $1', [sourceId]);
    if (!sourceResult.rowCount) throw new Error('Curriculum source not found.');
    const source = sourceResult.rows[0];
    const catalogueUrl = safeHttpsUrl(source.canonical_url, trustedCatalogueHosts);
    const response = await fetch(catalogueUrl, { redirect: 'error', headers: { 'user-agent': 'CampusOS-Curriculum-Indexer/1.0 (official-source-only)' } });
    if (!response.ok) throw new Error(`KICD catalogue request failed: HTTP ${response.status}`);
    const html = await response.text();
    if (html.length > 12 * 1024 * 1024) throw new Error('KICD catalogue HTML exceeds the 12 MB safety limit.');
    const anchors = [...html.matchAll(/<a\b[^>]*href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)];
    const found = new Map();
    for (const match of anchors) {
      const label = clean(match[3]);
      if (!label) continue;
      let url;
      try { url = safeHttpsUrl(new URL(match[2].replace(/&amp;/g, '&'), catalogueUrl).toString(), trustedFileHosts); } catch { continue; }
      const isPdf = /\.pdf(?:$|[?#])/i.test(url.href);
      const isDriveFile = url.hostname === 'drive.google.com' && /\/file\/d\//.test(url.pathname);
      const isDocsFile = url.hostname === 'docs.google.com' && /\/document\/d\//.test(url.pathname);
      if (!isPdf && !isDriveFile && !isDocsFile) continue;
      if (isDriveFile) { const id = url.pathname.match(/\/file\/d\/([^/]+)/)?.[1]; if (id) url = new URL(`https://drive.google.com/uc?export=download&id=${encodeURIComponent(id)}`); }
      if (isDocsFile) { const id = url.pathname.match(/\/document\/d\/([^/]+)/)?.[1]; if (id) url = new URL(`https://docs.google.com/document/d/${encodeURIComponent(id)}/export?format=docx`); }
      found.set(url.href, { title: label.slice(0, 500), url: url.href });
    }
    let inserted = 0, existing = 0;
    for (const item of found.values()) {
      const gradeMatch = item.title.match(/(?:Grade\s*)(\d{1,2})/i);
      const levelCode = gradeMatch ? `GRADE-${Number(gradeMatch[1])}` : (/PP1/i.test(item.title) ? 'PP1' : /PP2/i.test(item.title) ? 'PP2' : null);
      let levelId = null, subjectId = null;
      if (levelCode) {
        const level = await pool.query('SELECT id FROM curriculum_levels WHERE code = $1 AND framework_id = (SELECT framework_id FROM curriculum_sources WHERE id = $2)', [levelCode, sourceId]);
        levelId = level.rows[0]?.id ?? null;
        if (levelId) {
          const offered = await pool.query(`SELECT s.id, s.name, s.code FROM curriculum_level_subjects ls JOIN curriculum_subjects s ON s.id = ls.subject_id WHERE ls.level_id = $1`, [levelId]);
          const titleLower = item.title.toLowerCase();
          const alias = { cre: 'christian religious education', hre: 'hindu religious education', ire: 'islamic religious education', ict: 'information communication technology', 'mandarin': 'mandarin chinese' };
          const matchSubject = offered.rows.find((row) => titleLower.includes(row.name.toLowerCase()) || titleLower.includes(row.code.toLowerCase()) || Object.entries(alias).some(([key, value]) => titleLower.includes(key) && row.name.toLowerCase() === value));
          subjectId = matchSubject?.id ?? null;
        }
      }
      const rightsStatus = source.license_status === 'open_license' ? 'open_license' : source.license_status === 'permission_required' ? 'permission_required' : source.license_status === 'public_metadata_only' ? 'metadata_only' : 'unknown';
      const result = await pool.query(`INSERT INTO curriculum_documents
        (id, source_id, level_id, subject_id, title, canonical_url, discovered_from, source_version, rights_status, attribution, metadata)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)
        ON CONFLICT (source_id, canonical_url, source_version) DO NOTHING RETURNING id`,
        [randomUUID(), sourceId, levelId, subjectId, item.title, item.url, catalogueUrl.href, source.source_version, rightsStatus, source.attribution, JSON.stringify({ catalogueTitle: source.title, gradeCode: levelCode })]);
      if (result.rowCount) inserted++; else existing++;
    }
    process.stdout.write(JSON.stringify({ sourceId, catalogueUrl: catalogueUrl.href, documentsDiscovered: found.size, inserted, existing }, null, 2) + '\n');
  } catch (error) {
    process.stderr.write(`KICD document discovery failed: ${error.message}\n`);
    process.exitCode = 1;
  } finally { await pool.end(); }
}