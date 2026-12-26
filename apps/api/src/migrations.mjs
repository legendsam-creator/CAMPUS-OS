import fs from 'node:fs/promises';

const migrationsDirectory = new URL('../migrations/', import.meta.url);

export async function applyMigrations(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS campusos_schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )
  `);

  const files = (await fs.readdir(migrationsDirectory))
    .filter((name) => /^\\d+[^/]*\\.sql$/.test(name))
    .sort();

  for (const version of files) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const applied = await client.query(
        'SELECT 1 FROM campusos_schema_migrations WHERE version = $1',
        [version]
      );
      if (applied.rowCount) {
        await client.query('COMMIT');
        continue;
      }

      const sql = await fs.readFile(new URL(version, migrationsDirectory), 'utf8');
      await client.query(sql);
      await client.query(
        'INSERT INTO campusos_schema_migrations (version) VALUES ($1)',
        [version]
      );
      await client.query('COMMIT');
      console.log('Applied CampusOS migration:', version);
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw new Error(`Migration ${version} failed: ${error.message}`, { cause: error });
    } finally {
      client.release();
    }
  }
}
