import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

// Local development/tests use bot/MLE/scrim/.env. Deployment environments can
// continue to provide DATABASE_URL directly without a file.
try {
  loadEnvFile(path.join(root, '.env'));
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code !== 'ENOENT') throw error;
}

export function createPool(databaseUrl = process.env.DATABASE_URL?.trim()) {
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required (set it in the environment or bot/MLE/scrim/.env)');
  }

  return new Pool({ connectionString: databaseUrl });
}

export type DatabasePool = ReturnType<typeof createPool>;
