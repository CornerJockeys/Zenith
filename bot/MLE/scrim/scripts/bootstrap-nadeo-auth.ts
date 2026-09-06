import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  NadeoLiveServicesClient,
  NadeoUbisoftBootstrapper,
  type UbisoftCredentials,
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
  if (!stat.isFile()) throw new Error(`Credential path is not a file: ${filePath}`);

  // POSIX permission bits are meaningful on Unix-like systems. On Windows,
  // Node reports compatibility mode bits that do not reflect NTFS ACLs, so a
  // chmod-600 check can falsely reject a file that lives in the user's profile.
  if (process.platform !== 'win32' && (stat.mode & 0o077) !== 0) {
    throw new Error(`Credential file permissions are too broad; run chmod 600 ${filePath}`);
  }
}

async function readCredentials(filePath: string): Promise<UbisoftCredentials> {
  await requirePrivateFile(filePath);
  const parsed = JSON.parse(await fs.readFile(filePath, 'utf8')) as Partial<UbisoftCredentials>;
  const username = parsed.username?.trim();
  const password = parsed.password;
  if (!username || !password) {
    throw new Error('Credential file must contain non-empty username and password fields');
  }
  return { username, password };
}

async function writeRefreshToken(filePath: string, refreshToken: string): Promise<void> {
  await fs.mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const temporary = `${filePath}.tmp-${process.pid}`;
  try {
    await fs.writeFile(temporary, `${refreshToken}\n`, { mode: 0o600, flag: 'wx' });
    if (process.platform !== 'win32') await fs.chmod(temporary, 0o600);
    await fs.rename(temporary, filePath);
    if (process.platform !== 'win32') await fs.chmod(filePath, 0o600);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}

async function main(): Promise<void> {
  const credentialsFile = requireAbsoluteOutsideRepo(
    'NADEO_UBISOFT_CREDENTIALS_FILE',
    required('NADEO_UBISOFT_CREDENTIALS_FILE'),
  );
  const refreshTokenFile = requireAbsoluteOutsideRepo(
    'NADEO_REFRESH_TOKEN_FILE',
    required('NADEO_REFRESH_TOKEN_FILE'),
  );
  const expectedClubId = requiredPositiveInteger('NADEO_BOOTSTRAP_EXPECTED_CLUB_ID');
  const credentials = await readCredentials(credentialsFile);

  console.log('[nadeo:bootstrap] Authenticating Ubisoft account; credentials will not be logged or persisted by this script.');
  const bootstrapper = new NadeoUbisoftBootstrapper({
    userAgent: process.env.NADEO_USER_AGENT?.trim() || 'tm-league-setup/nadeo-auth-bootstrap',
  });
  const tokens = await bootstrapper.bootstrap(credentials);

  const client = new NadeoLiveServicesClient({ accessToken: tokens.accessToken });
  const clubs = await client.listMyClubs();
  const expectedClub = clubs.find((club) => club.id === expectedClubId);
  if (!expectedClub) {
    throw new Error(
      `Authenticated account does not have the expected Club ${expectedClubId}; refusing to persist the refresh token`,
    );
  }

  await writeRefreshToken(refreshTokenFile, tokens.refreshToken);
  console.log(`[nadeo:bootstrap] Authenticated account verified against Club ${expectedClubId}.`);
  console.log(`[nadeo:bootstrap] Refresh token stored in private file ${refreshTokenFile}.`);
  console.log('[nadeo:bootstrap] Bootstrap complete. Delete the temporary Ubisoft credential file when you no longer need it.');
}

main().catch((error) => {
  console.error(`[nadeo:bootstrap] FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
