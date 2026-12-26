import { createPool } from './db.mjs';
import { applyMigrations } from './migrations.mjs';

const pool = createPool();
try {
  await applyMigrations(pool);
  console.log('CampusOS database migrations completed.');
} catch (error) {
  console.error('Migration failed:', error.message);
  process.exitCode = 1;
} finally {
  await pool.end();
}
