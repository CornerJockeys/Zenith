import activeLeague from "../../data/active-league.json";
import maps from "../../data/leagues/Zenith/maps.json";
import players from "../../data/leagues/Zenith/players.json";
import mapRecords from "../../data/leagues/Zenith/map-records.json";
import clubTags from "../../data/leagues/Zenith/club-tags.json";
import prodWhitelist from "../../data/leagues/Zenith/prod-whitelist.json";

export const ACTIVE_LEAGUE_ID = String(activeLeague.leagueId ?? "").trim();

if (ACTIVE_LEAGUE_ID !== "Zenith") {
  throw new Error(
    `Zenith backend expected active league Zenith, received ${ACTIVE_LEAGUE_ID || "(missing)"}`,
  );
}

export const mapsSnapshot = maps;
export const playersSnapshot = players;
export const mapRecordsSnapshot = mapRecords;
export const clubTagsSnapshot = clubTags;
export const prodWhitelistSnapshot = prodWhitelist;
