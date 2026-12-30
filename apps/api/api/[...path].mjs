import { createPool } from '../src/db.mjs';
import { buildApp } from '../src/server.mjs';

let appPromise;

async function getApp() {
  if (!appPromise) {
    appPromise = (async () => {
      const pool = createPool(process.env.DATABASE_URL);
      try {
        const app = await buildApp({
          pool,
          jwtSecret: process.env.JWT_SECRET,
          receiptSigningSecret: process.env.RECEIPT_SIGNING_SECRET,
          webOrigin: process.env.WEB_ORIGIN ?? '*'
        });
        await app.ready();
        return { app, pool };
      } catch (error) {
        await pool.end().catch(() => {});
        throw error;
      }
    })().catch((error) => {
      appPromise = undefined;
      throw error;
    });
  }
  return appPromise;
}

export default async function handler(request, response) {
  const { app } = await getApp();
  app.server.emit('request', request, response);
}
