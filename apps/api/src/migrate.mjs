import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createPool } from './db.mjs';

const pool = createPool();
try {
  const migrationPath = new URL('../migrations/001_initial.sql', import.meta.url);
  const sql = await fs.readFile(fileURLToPath(migrationPath), 'utf8');
  await pool.query(sql);
  console.log('CampusOS database migration completed.');
} catch (error) {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
