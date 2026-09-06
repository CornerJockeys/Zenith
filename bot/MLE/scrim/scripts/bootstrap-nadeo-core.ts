import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  NadeoCoreBootstrapper,
  NadeoLiveServicesClient,
} from '@tm-league/room-provisioning';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function requiredPositiveInteger(name: string): number {
  const value = Number(required(name));
  if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
  return value;
}

function repoRoot(): string {
  return path.resolve(process.cwd(), '../../..');
}

function requireAbsoluteOutsideRepo(name: string, configuredPath: string): string {
  if (!path.isAbsolute(configuredPath)) {
    throw new Error(`${name} must be an absolute path`);
  }
  const resolved = path.resolve(configuredPath);
  const relative = path.relative(repoRoot(), resolved);
  if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
    throw new Error(`${name} must point outside the tmleaguesetup repository`);
  }
  return resolved;
}

async function requirePrivateFile(filePath: string): Promise<void> {
  const stat = await fs.stat(filePath);
  if (!stat.isFile()) throw new Error(`Secret path is not a file: ${filePath}`);
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    throw new Error(`Secret file permissions are too broad; run chmod 600 ${filePath}`);
  }
}

async function readSecret(filePath: string): Promise<string> {
  await requirePrivateFile(filePath);
  const value = (await fs.readFile(filePath, 'utf8')).trim();
  if (!value) throw new Error(`Secret file is empty: ${filePath}`);
  return value;
}

async function writeSecret(filePath: string, value: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.tmp-${process.pid}`;
  try {
    await fs.writeFile(temporary, `${value}\n`, { mode: 0o600, flag: 'wx' });
    if (process.platform !== 'win32') await fs.chmod(temporary, 0o600);
    await fs.rename(temporary, filePath);
    if (process.platform !== 'win32') await fs.chmod(filePath, 0o600);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  const coreRefreshTokenFile = requireAbsoluteOutsideRepo(
    'NADEO_CORE_REFRESH_TOKEN_FILE',
    required('NADEO_CORE_REFRESH_TOKEN_FILE'),
  );
  const liveRefreshTokenFile = requireAbsoluteOutsideRepo(
    'NADEO_REFRESH_TOKEN_FILE',
    required('NADEO_REFRESH_TOKEN_FILE'),
  );
  const expectedClubId = requiredPositiveInteger('NADEO_BOOTSTRAP_EXPECTED_CLUB_ID');
  const coreSeed = await readSecret(coreRefreshTokenFile);

  console.log('[nadeo:bootstrap-core] Refreshing NadeoCore seed and deriving NadeoLiveServices credentials.');
  const bootstrapper = new NadeoCoreBootstrapper({
    userAgent: process.env.NADEO_USER_AGENT?.trim() || 'tm-league-setup/nadeo-core-bootstrap',
    writeCoreRefreshToken: async (refreshToken) => {
      await writeSecret(coreRefreshTokenFile, refreshToken);
      console.log('[nadeo:bootstrap-core] Rotated NadeoCore refresh token persisted.');
    },
  });
  const tokens = await bootstrapper.bootstrapFromRefreshToken(coreSeed);

  const client = new NadeoLiveServicesClient({ accessToken: tokens.liveAccessToken });
  const clubs = await client.listMyClubs();
  const expectedClub = clubs.find((club) => club.id === expectedClubId);
  if (!expectedClub) {
    throw new Error(
      `Derived NadeoLiveServices identity does not have expected Club ${expectedClubId}; refusing to persist the Live refresh token`,
    );
  }

  await writeSecret(liveRefreshTokenFile, tokens.liveRefreshToken);
  console.log(`[nadeo:bootstrap-core] NadeoLiveServices identity verified against Club ${expectedClubId}.`);
  console.log(`[nadeo:bootstrap-core] Live refresh token stored in private file ${liveRefreshTokenFile}.`);
  console.log('[nadeo:bootstrap-core] Bootstrap complete; runtime refresh no longer depends on Ubisoft session auth.');
}

main().catch((error) => {
  console.error(`[nadeo:bootstrap-core] FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
