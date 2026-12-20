/**
 * Server-only Neon PostgreSQL client (Drizzle ORM + node-postgres Pool).
 * Never import this file from browser code (`src/`).
 */

import pg from 'pg';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.ts';

const { Pool } = pg;

export type MedicalZenDb = NodePgDatabase<typeof schema>;

let cachedPool: pg.Pool | null = null;
let cachedDb: MedicalZenDb | null = null;

export function isDatabaseConfigured(env: Record<string, string | undefined> = process.env): boolean {
  const url = env.DATABASE_URL?.trim();
  return Boolean(url && /^postgres(?:ql)?:\/\//i.test(url));
}

export function getPool(): pg.Pool {
  if (cachedPool) return cachedPool;
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error('DATABASE_NOT_CONFIGURED');
  }
  cachedPool = new Pool({
    connectionString,
    // Keep serverless pool compact for Vercel Functions + Neon pooled endpoints
    max: Number(process.env.PG_POOL_MAX) || 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    ssl: connectionString.includes('localhost') || connectionString.includes('127.0.0.1')
      ? undefined
      : { rejectUnauthorized: true },
  });
  return cachedPool;
}

export function getDb(): MedicalZenDb {
  if (cachedDb) return cachedDb;
  cachedDb = drizzle(getPool(), { schema });
  return cachedDb;
}

export async function withTransaction<T>(fn: (tx: MedicalZenDb) => Promise<T>): Promise<T> {
  const db = getDb();
  return db.transaction(async (tx) => fn(tx as unknown as MedicalZenDb));
}

export async function closeDbPool(): Promise<void> {
  if (cachedPool) {
    await cachedPool.end();
    cachedPool = null;
    cachedDb = null;
  }
}
