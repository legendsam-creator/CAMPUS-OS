import { randomUUID } from 'node:crypto';
import { createPool } from '../src/db.mjs';
import { applyMigrations } from '../src/migrations.mjs';
import { extractKicdDocumentLinks, inferCurriculumLevelCode, validateKicdCatalogueUrl } from '../src/curriculum-discovery.mjs';

const [sourceId] = process.argv.slice(2);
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
    const catalogueUrl = validateKicdCatalogueUrl(source.canonical_url);
    const response = await fetch(catalogueUrl, { redirect: 'error', headers: { 'user-agent': 'CampusOS-Curriculum-Indexer/1.0 (official-source-only)' } });
    if (!response.ok) throw new Error(`KICD catalogue request failed: HTTP ${response.status}`);
    const html = await response.text();
    if (html.length > 12 * 1024 * 1024) throw new Error('KICD catalogue HTML exceeds the 12 MB safety limit.');
    const documents = extractKicdDocumentLinks(html, catalogueUrl.href);
    let inserted = 0, existing = 0;
    for (const item of documents) {
      const levelCode = inferCurriculumLevelCode(item.title);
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
    process.stdout.write(JSON.stringify({ sourceId, catalogueUrl: catalogueUrl.href, documentsDiscovered: documents.length, inserted, existing }, null, 2) + '\n');
  } catch (error) {
    process.stderr.write(`KICD document discovery failed: ${error.message}\n`);
    process.exitCode = 1;
  } finally { await pool.end(); }
}