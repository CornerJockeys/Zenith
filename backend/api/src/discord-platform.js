import platform from "../../../config/leagues/Zenith/platform.json" with { type: "json" };

export const DISCORD_APPLICATION_ID = String(
  platform?.discord?.applicationId ?? "",
).trim();

export const DISCORD_GUILD_IDS = Array.isArray(platform?.discord?.guildIds)
  ? platform.discord.guildIds.map(String).filter(Boolean)
  : [];

export const TICKETING_CONFIG = platform?.discord?.ticketing ?? null;
export const PLAYER_REGISTRATION_CONFIG =
  platform?.discord?.playerRegistration ?? null;

export const FRANCHISE_SYNC_GUILD_ID = String(
  platform?.discord?.franchiseSyncGuildId ??
    platform?.discord?.playerRegistration?.logGuildId ??
    DISCORD_GUILD_IDS[0] ??
    "",
).trim();
