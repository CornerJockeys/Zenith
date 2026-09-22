import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  NadeoLiveServicesClient,
  NadeoRefreshTokenProvider,
  StaticNadeoAccessTokenProvider,
  type NadeoAccessTokenProvider,
  NadeoRoomProvisioner,
  type NadeoRoomCreatePayload,
  type ProvisionedRoom,
  type RoomProvisioningPlan,
} from '@tm-league/room-provisioning';
import { TM_SCRIM_ROOM_CONFIG } from '../src/generated/scrim-room.generated.js';

const TEST_CLUB_ID = 144574;
const OFFICIAL_MLE_CLUB_ID = 51617;
const WRITE_CONFIRMATION = String(TEST_CLUB_ID);
const CREATE_NAME = 'TMLS BASELINE TEST';
const EDIT_NAME = 'TMLS EDITED TEST';

// Read-only source room map UIDs captured from MLE activity 1162515.
// They are test inputs only; maps are not part of the reusable room-policy baseline.
const TEST_MAP_UIDS = [
  'p96lil4JlBuAN7VtcRnk9now3c6',
  'FlUyNttDehHGgMymYSUqbDucOia',
  'UYIZz9nsMLE1yWrchpndOCI4Qim',
  'QNMq73IPFJNoFNuwInnLMlHhvpa',
  'lM3yYLLfZGvhl_KNgUMBJ6VFJil',
] as const;

interface ClubRoomReadback {
  id: number;
  activityId: number;
  clubId: number;
  roomId: number;
  name: string;
  password: boolean;
  nadeo: boolean;
  playerServerLogin: string | null;
  room: {
    id: number;
    name: string;
    region: string;
    maxPlayers: number;
    maps: string[];
    script: string;
    scalable: boolean;
    shufflePlaylist?: boolean;
    serverAccountId: string;
    scriptSettings: Record<string, { key: string; value: string; type: string }>;
  };
}

function requireSafeWriteConfirmation(): void {
  if (process.env.NADEO_TEST_WRITE_CONFIRM !== WRITE_CONFIRMATION) {
    throw new Error(
      `Refusing Nadeo writes. Set NADEO_TEST_WRITE_CONFIRM=${WRITE_CONFIRMATION} to acknowledge the hard-locked test club.`,
    );
  }

  const writeTargetClubId: number = TEST_CLUB_ID;
  const productionClubId: number = TM_SCRIM_ROOM_CONFIG.clubId;
  if (writeTargetClubId === productionClubId) {
    throw new Error('Safety invariant violated: the write-test club must never be the official MLE club');
  }
}

async function buildAccessTokenProvider(): Promise<NadeoAccessTokenProvider> {
  const temporaryAccessToken = process.env.NADEO_LIVE_ACCESS_TOKEN?.trim();
  if (temporaryAccessToken) {
    console.warn('[nadeo:test-room] Auth mode: temporary access token (not renewable).');
    return new StaticNadeoAccessTokenProvider(temporaryAccessToken);
  }

  const configuredPath = process.env.NADEO_REFRESH_TOKEN_FILE?.trim();
  if (!configuredPath) {
    throw new Error(
      'Authentication is required. Set a temporary NADEO_LIVE_ACCESS_TOKEN or point NADEO_REFRESH_TOKEN_FILE at a private refresh-token file outside the repository.',
    );
  }

  const tokenFile = path.resolve(configuredPath);
  const repoRoot = path.resolve(process.cwd(), '../../..');
  const relativeToRepo = path.relative(repoRoot, tokenFile);
  if (!path.isAbsolute(configuredPath) || (!relativeToRepo.startsWith('..') && !path.isAbsolute(relativeToRepo))) {
    throw new Error('NADEO_REFRESH_TOKEN_FILE must be an absolute path outside the tmleaguesetup repository');
  }

  const readRefreshToken = async (): Promise<string> => {
    const token = (await fs.readFile(tokenFile, 'utf8')).trim();
    if (!token) throw new Error(`Nadeo refresh-token file is empty: ${tokenFile}`);
    return token;
  };

  const writeRefreshToken = async (refreshToken: string): Promise<void> => {
    await fs.writeFile(tokenFile, `${refreshToken}\n`, { mode: 0o600 });
    await fs.chmod(tokenFile, 0o600);
  };

  console.log(`[nadeo:test-room] Auth mode: renewable refresh token from private file ${tokenFile}.`);
  return new NadeoRefreshTokenProvider({ readRefreshToken, writeRefreshToken });
}

function baselineSettings(): Record<string, string | number | boolean> {
  const settings = { ...TM_SCRIM_ROOM_CONFIG.baseline.policy.settings } as Record<
    string,
    string | number | boolean
  >;
  // This setting names the target club, so a safe test-club reproduction must substitute the test Club ID.
  settings.S_DecoImageUrl_WhoAmIUrl = `/api/club/${TEST_CLUB_ID}`;
  return settings;
}

function buildPlan(): RoomProvisioningPlan {
  const baseline = TM_SCRIM_ROOM_CONFIG.baseline.policy;
  if (TM_SCRIM_ROOM_CONFIG.clubId !== OFFICIAL_MLE_CLUB_ID) {
    throw new Error('MLE baseline provenance changed unexpectedly; refusing live write test');
  }

  return {
    planId: `MLE:test-club:${Date.now()}`,
    leagueId: 'MLE',
    purpose: 'league-match',
    clubId: TEST_CLUB_ID,
    roomName: CREATE_NAME,
    maps: TEST_MAP_UIDS.map((uid, index) => ({ key: `test-${index + 1}`, uid })),
    settings: baselineSettings(),
    region: baseline.region,
    maxPlayers: baseline.maxPlayers,
    script: baseline.script,
    scalable: baseline.scalable,
    password: baseline.password,
  };
}

function toPayload(plan: RoomProvisioningPlan, name: string): NadeoRoomCreatePayload {
  return {
    name,
    region: plan.region,
    maxPlayersPerServer: plan.maxPlayers,
    script: plan.script,
    settings: Object.entries(plan.settings).map(([key, value]) => ({
      key,
      value: String(value),
      type: typeof value === 'boolean' ? 'boolean' : typeof value === 'number' ? 'integer' : 'text',
    })),
    maps: plan.maps.map((map) => map.uid),
    scalable: plan.scalable ? 1 : 0,
    password: plan.password ? 1 : 0,
  };
}

function assertReadback(room: ClubRoomReadback, plan: RoomProvisioningPlan, expectedName: string): void {
  const errors: string[] = [];
  const expectEqual = (label: string, actual: unknown, expected: unknown) => {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      errors.push(`${label}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    }
  };

  expectEqual('clubId', room.clubId, TEST_CLUB_ID);
  expectEqual('name', room.name, expectedName);
  expectEqual('room.name', room.room.name, expectedName);
  expectEqual('region', room.room.region, plan.region);
  expectEqual('maxPlayers', room.room.maxPlayers, plan.maxPlayers);
  expectEqual('script', room.room.script, plan.script);
  expectEqual('scalable', room.room.scalable, plan.scalable);
  expectEqual('password', room.password, plan.password);
  expectEqual('nadeo', room.nadeo, true);
  expectEqual('playerServerLogin', room.playerServerLogin, null);
  expectEqual('serverAccountId', room.room.serverAccountId, '');
  expectEqual('maps', room.room.maps, plan.maps.map((map) => map.uid));
  if (room.room.shufflePlaylist !== undefined) {
    expectEqual('shufflePlaylist', room.room.shufflePlaylist, false);
  }

  for (const [key, expected] of Object.entries(plan.settings)) {
    const actual = room.room.scriptSettings[key]?.value;
    expectEqual(`setting ${key}`, actual, String(expected));
  }

  if (errors.length > 0) {
    throw new Error(`Room readback did not match the requested baseline:\n- ${errors.join('\n- ')}`);
  }
}

async function main(): Promise<void> {
  requireSafeWriteConfirmation();
  const accessTokenProvider = await buildAccessTokenProvider();
  const plan = buildPlan();
  const client = new NadeoLiveServicesClient({ accessTokenProvider });
  const provisioner = new NadeoRoomProvisioner({ client });
  let provisioned: ProvisionedRoom | undefined;
  let lifecycleCompleted = false;

  console.log(`[nadeo:test-room] SAFETY: writes hard-locked to Club ${TEST_CLUB_ID}.`);
  console.log('[nadeo:test-room] Creating room from the recorded MLE baseline...');

  try {
    provisioned = await provisioner.provision(plan);
    const apiRoomId = Number(provisioned.apiRoomId);
    console.log(`[nadeo:test-room] Created API/activity ${apiRoomId}; internal room ${provisioned.internalRoomId ?? 'unknown'}.`);

    if (!provisioned.joinLink) {
      throw new Error(`Room ${apiRoomId} never became join-ready within the provisioning poll window`);
    }
    if (plan.password && !provisioned.password) {
      throw new Error(`Room ${apiRoomId} is passworded but no password was returned`);
    }
    console.log('[nadeo:test-room] Join link ready and password retrieved.');

    const initial = await client.getClubRoom<ClubRoomReadback>(TEST_CLUB_ID, apiRoomId);
    assertReadback(initial, plan, CREATE_NAME);
    console.log('[nadeo:test-room] Initial readback matches the baseline recipe.');

    console.log(`[nadeo:test-room] Editing room name to ${EDIT_NAME}...`);
    await client.editClubRoom(TEST_CLUB_ID, apiRoomId, toPayload(plan, EDIT_NAME));
    const edited = await client.getClubRoom<ClubRoomReadback>(TEST_CLUB_ID, apiRoomId);
    assertReadback(edited, plan, EDIT_NAME);
    console.log('[nadeo:test-room] Edited room readback verified.');

    console.log('[nadeo:test-room] Deactivating test room...');
    await provisioner.deactivate(provisioned);
    const activities = await client.listClubActivities(TEST_CLUB_ID);
    const activity = activities.activityList.find((item) => item.id === apiRoomId || item.activityId === apiRoomId);
    if (!activity) throw new Error(`Could not find deactivated activity ${apiRoomId} in Club ${TEST_CLUB_ID}`);
    if (activity.active !== false) {
      throw new Error(`Activity ${apiRoomId} did not report active=false after deactivation`);
    }
    lifecycleCompleted = true;
    console.log('[nadeo:test-room] Deactivation verified. Full safe-club lifecycle passed.');
  } finally {
    if (provisioned && !lifecycleCompleted) {
      try {
        await provisioner.deactivate(provisioned);
        console.warn(`[nadeo:test-room] Cleanup: deactivated test activity ${provisioned.apiRoomId} after failure.`);
      } catch (cleanupError) {
        console.error(
          `[nadeo:test-room] Cleanup FAILED for test activity ${provisioned.apiRoomId}: ${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
        );
      }
    }
  }
}

main().catch((error) => {
  console.error(`[nadeo:test-room] FAILED: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
