import path from 'node:path';
import { loadEnvFile } from 'node:process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

try {
  loadEnvFile(path.join(root, '.env'));
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code !== 'ENOENT') throw error;
}

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function positiveInteger(name: string, fallback: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return value;
}

export interface BotEnvironment {
  discordToken: string;
  discordApplicationId: string;
  discordGuildId: string;
  databaseUrl: string;
  apiBaseUrl: string;
  checkinTimeoutMinutes: number;
}

export function loadBotEnvironment(): BotEnvironment {
  return {
    discordToken: required('DISCORD_TOKEN'),
    discordApplicationId: required('DISCORD_APPLICATION_ID'),
    discordGuildId: required('DISCORD_GUILD_ID'),
    databaseUrl: required('DATABASE_URL'),
    apiBaseUrl: required('TM_LEAGUE_API_BASE_URL'),
    checkinTimeoutMinutes: positiveInteger('CHECKIN_TIMEOUT_MINUTES', 10),
  };
}
