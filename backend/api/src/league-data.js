import activeLeague from "../../data/active-league.json";
import mleMaps from "../../data/leagues/MLE/maps.json";
import mlePlayers from "../../data/leagues/MLE/players.json";
import mleMapRecords from "../../data/leagues/MLE/map-records.json";
import mleClubTags from "../../data/leagues/MLE/club-tags.json";
import mleProdWhitelist from "../../data/leagues/MLE/prod-whitelist.json";

const LEAGUE_DATA = Object.freeze({
  MLE: Object.freeze({
    maps: mleMaps,
    players: mlePlayers,
    mapRecords: mleMapRecords,
    clubTags: mleClubTags,
    prodWhitelist: mleProdWhitelist,
  }),
});

export const ACTIVE_LEAGUE_ID = String(activeLeague.leagueId ?? "").trim();

if (!ACTIVE_LEAGUE_ID) {
  throw new Error("backend/data/active-league.json must define leagueId");
}

const selected = LEAGUE_DATA[ACTIVE_LEAGUE_ID];
if (!selected) {
  throw new Error(`No backend data adapter is registered for league ${ACTIVE_LEAGUE_ID}`);
}

export const mapsSnapshot = selected.maps;
export const playersSnapshot = selected.players;
export const mapRecordsSnapshot = selected.mapRecords;
export const clubTagsSnapshot = selected.clubTags;
export const prodWhitelistSnapshot = selected.prodWhitelist;
