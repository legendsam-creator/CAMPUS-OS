import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { createPool } from './db.mjs';
import { buildApp } from './server.mjs';

dotenv.config({ path: fileURLToPath(new URL('../../../.env', import.meta.url)) });
const pool = createPool();
const app = await buildApp({
  pool,
  jwtSecret: process.env.JWT_SECRET,
  receiptSigningSecret: process.env.RECEIPT_SIGNING_SECRET,
  webOrigin: process.env.WEB_ORIGIN ?? 'http://localhost:5173'
});
const host = process.env.API_HOST ?? '127.0.0.1';
const port = Number(process.env.API_PORT ?? 4100);
try {
  await app.listen({ host, port });
  console.log('CampusOS API listening on http://' + host + ':' + port);
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
const shutdown = async () => { await app.close(); await pool.end(); process.exit(0); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
