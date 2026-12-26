import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createPool } from '../src/db.mjs';
import { applyMigrations } from '../src/migrations.mjs';
import { stageCurriculumImport } from '../src/curriculum-import.mjs';

const [sourceId, sourcePath, recordsPath, sourceVersion, parserVersion, documentId] = process.argv.slice(2);
if (![sourceId, sourcePath, recordsPath, sourceVersion, parserVersion].every(Boolean)) {
  process.stderr.write(
    'Usage: npm run curriculum:import-json -- <source-id> <original-source-file> <parsed-records.json> <source-version> <parser-version> [document-id]\n'
  );
  process.exitCode = 2;
} else {
  const pool = createPool();
  try {
    await applyMigrations(pool);
    const [sourceBytes, manifestBytes] = await Promise.all([
      readFile(sourcePath),
      readFile(recordsPath, 'utf8')
    ]);
    const manifest = JSON.parse(manifestBytes);
    const result = await stageCurriculumImport(pool, {
      sourceId,
      sourceSha256: createHash('sha256').update(sourceBytes).digest('hex'),
      sourceVersion,
      parserVersion,
      records: manifest.records,
      warnings: manifest.warnings ?? [],\n      documentId: documentId || null
    });
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    process.stderr.write(`Curriculum import failed: ${error.message}\n`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
