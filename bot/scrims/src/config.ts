import { config as dotenvConfig } from 'dotenv';

dotenvConfig();

export type LeagueIntegrationMode = 'required' | 'optional' | 'disabled';

interface Config {
  discord: {
    token: string;
    guildId: string;
    clientId: string;
  };
  database: {
    url: string;
    schema: string;
    skipSearchPathOption: boolean;
  };
  queue: {
    checkInTimeout: number;
    mapHistoryDays: number;
    minMapPoolSize: number;
  };
  bans: {
    dodgeBan1: number;
    dodgeBan2: number;
    dodgeBan3: number;
    dodgeWindow: number;
  };
  scrimPoints: {
    perValidScrim: number;
  };
  elo: {
    enableCasualForTesting: boolean;
  };
  leagueApi: {
    baseUrl: string;
    timeoutMs: number;
    writeToken: string;
  };
  leagueIntegration: {
    provider: string;
    mode: LeagueIntegrationMode;
  };
  /** Legacy compatibility view. New code should use leagueIntegration. */
  sprocket: {
    integrationMode: LeagueIntegrationMode;
  };
  appScript: {
    baseUrl: string;
  };
  app: {
    nodeEnv: string;
    port: number;
    logLevel: string;
  };
}

function getEnvVar(key: string, defaultValue?: string): string {
  const value = process.env[key] ?? defaultValue;
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

function getEnvVarWithLegacy(key: string, legacyKey: string, defaultValue?: string): string {
  return getEnvVar(key, process.env[legacyKey] ?? defaultValue);
}

function getEnvNumber(key: string, defaultValue: number): number {
  const value = process.env[key];
  if (!value) return defaultValue;
  const parsed = parseInt(value, 10);
  if (isNaN(parsed)) {
    throw new Error(`Environment variable ${key} must be a number`);
  }
  return parsed;
}

function getEnvNumberWithLegacy(
  key: string,
  legacyKey: string,
  defaultValue: number,
): number {
  const value = process.env[key] ?? process.env[legacyKey];
  if (!value) return defaultValue;
  const parsed = parseInt(value, 10);
  if (isNaN(parsed)) {
    throw new Error(`Environment variable ${key} must be a number`);
  }
  return parsed;
}

function getPositiveEnvInteger(key: string, defaultValue: number): number {
  const parsed = getEnvNumber(key, defaultValue);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`Environment variable ${key} must be a positive integer`);
  }
  return parsed;
}

function getEnvBoolean(key: string, defaultValue = false): boolean {
  const value = process.env[key];
  if (value === undefined) return defaultValue;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new Error(`Environment variable ${key} must be true or false`);
}

function getLeagueIntegrationMode(): LeagueIntegrationMode {
  const value = (
    process.env.LEAGUE_INTEGRATION_MODE ??
    process.env.SPROCKET_INTEGRATION_MODE ??
    'optional'
  ).trim().toLowerCase();

  if (value === 'required' || value === 'optional' || value === 'disabled') {
    return value;
  }
  throw new Error('LEAGUE_INTEGRATION_MODE must be required, optional, or disabled');
}

const leagueIntegrationMode = getLeagueIntegrationMode();

export const config: Config = {
  discord: {
    token: getEnvVar('DISCORD_BOT_TOKEN'),
    guildId: getEnvVar('DISCORD_GUILD_ID'),
    clientId: getEnvVar('DISCORD_CLIENT_ID'),
  },
  database: {
    url: getEnvVar('DATABASE_URL'),
    schema: getEnvVar('DATABASE_SCHEMA', 'trackmania'),
    skipSearchPathOption: getEnvVar('DATABASE_SKIP_SEARCH_PATH_OPTION', 'false') === 'true',
  },
  queue: {
    checkInTimeout: getEnvNumber('QUEUE_CHECK_IN_TIMEOUT', 300),
    mapHistoryDays: getEnvNumber('MAP_HISTORY_DAYS', 14),
    minMapPoolSize: getEnvNumber('MIN_MAP_POOL_SIZE', 10),
  },
  bans: {
    dodgeBan1: getEnvNumber('DODGE_BAN_1', 300),
    dodgeBan2: getEnvNumber('DODGE_BAN_2', 1800),
    dodgeBan3: getEnvNumber('DODGE_BAN_3', 7200),
    dodgeWindow: getEnvNumber('DODGE_WINDOW', 86400),
  },
  scrimPoints: {
    // Keep the current TM assumption at 5 until league policy is confirmed.
    // Change SCRIM_POINTS_PER_VALID_SCRIM without touching application code.
    perValidScrim: getPositiveEnvInteger('SCRIM_POINTS_PER_VALID_SCRIM', 5),
  },
  elo: {
    // Production policy: casual scrims are non-Elo. This exists only so casual
    // scrims can exercise the Elo pipeline during development/testing.
    enableCasualForTesting: getEnvBoolean('ENABLE_CASUAL_ELO_FOR_TESTING', false),
  },
  leagueApi: {
    // Legacy MLETM_* names remain accepted temporarily so existing deployments
    // do not break while secrets/environment configuration are migrated.
    baseUrl: getEnvVarWithLegacy(
      'TM_LEAGUE_API_BASE_URL',
      'MLETM_API_BASE_URL',
      'https://mle-tm-temp-api.mschifanoiii.workers.dev',
    ),
    timeoutMs: getEnvNumberWithLegacy('TM_LEAGUE_API_TIMEOUT_MS', 'MLETM_API_TIMEOUT_MS', 5000),
    writeToken: (process.env.TM_LEAGUE_API_WRITE_TOKEN ?? process.env.MLETM_API_WRITE_TOKEN ?? '').trim(),
  },
  leagueIntegration: {
    // MLE currently uses Sprocket/MLEDB. Other leagues can select another adapter later.
    provider: getEnvVar('LEAGUE_INTEGRATION_PROVIDER', 'mle-sprocket').trim().toLowerCase(),
    mode: leagueIntegrationMode,
  },
  sprocket: {
    // Compatibility for older scripts/tests while they migrate to leagueIntegration.
    integrationMode: leagueIntegrationMode,
  },
  appScript: {
    baseUrl: getEnvVar('APPSCRIPT_BASE_URL'),
  },
  app: {
    nodeEnv: getEnvVar('NODE_ENV', 'development'),
    port: getEnvNumber('PORT', 3000),
    logLevel: getEnvVar('LOG_LEVEL', 'info'),
  },
};
