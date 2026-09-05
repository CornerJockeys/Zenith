import { loadEnvFile } from 'node:process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NadeoLiveServicesClient } from '@tm-league/room-provisioning';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try {
  loadEnvFile(path.join(root, '.env'));
} catch (error) {
  const code = (error as NodeJS.ErrnoException).code;
  if (code !== 'ENOENT') throw error;
}

const accessToken = process.env.NADEO_LIVE_ACCESS_TOKEN?.trim();
if (!accessToken) {
  throw new Error('NADEO_LIVE_ACCESS_TOKEN is required for the read-only probe');
}

const client = new NadeoLiveServicesClient({
  accessToken,
  userAgent: 'tm-league-setup/mle-scrim-bot',
});
const configuredClubId = process.env.NADEO_CLUB_ID?.trim();

if (!configuredClubId) {
  const clubs = await client.listMyClubs();
  console.log(JSON.stringify({ clubs }, null, 2));
  console.log('\nSet NADEO_CLUB_ID in .env to inspect one club and its activities.');
  process.exit(0);
}

const clubId = Number(configuredClubId);
if (!Number.isInteger(clubId) || clubId <= 0) {
  throw new Error('NADEO_CLUB_ID must be a positive integer');
}

const [club, activities] = await Promise.all([
  client.getClub(clubId),
  client.listClubActivities(clubId),
]);

console.log(JSON.stringify({
  club,
  activities: activities.activityList.map((activity) => ({
    id: activity.id,
    activityId: activity.activityId,
    name: activity.name,
    type: activity.activityType,
    public: activity.public,
    active: activity.active,
  })),
  activityCount: activities.itemCount ?? activities.activityList.length,
}, null, 2));
