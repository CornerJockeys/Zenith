namespace MapDirectory {
    dictionary Maps;
    int SchemaVersion = 0;
    string GeneratedAt;

    bool Initialize() {
        Maps.DeleteAll();
        SchemaVersion = 0;
        GeneratedAt = "";

        IO::FileSource file("data/maps.json");
        auto snapshot = Json::Parse(file.ReadToEnd());

        if (snapshot.GetType() != Json::Type::Object) {
            error("TM League: maps.json root is not a JSON object.");
            return false;
        }

        if (!snapshot.HasKey("schemaVersion") || !snapshot.HasKey("maps")) {
            error("TM League: maps.json is missing schemaVersion or maps.");
            return false;
        }

        SchemaVersion = snapshot["schemaVersion"];
        if (snapshot.HasKey("generatedAt")) {
            GeneratedAt = snapshot["generatedAt"];
        }

        auto mapsJson = snapshot["maps"];
        if (mapsJson.GetType() != Json::Type::Object) {
            error("TM League: maps.json maps value is not a JSON object.");
            return false;
        }

        auto mapUids = mapsJson.GetKeys();
        uint loaded = 0;

        for (uint i = 0; i < mapUids.Length; i++) {
            string mapUid = mapUids[i];
            auto mapJson = mapsJson[mapUid];

            if (mapJson.GetType() != Json::Type::Object) {
                warn("TM League: skipping malformed map record for Map UID " + mapUid);
                continue;
            }

            array<string> groups;
            if (mapJson.HasKey("groups") && mapJson["groups"].GetType() == Json::Type::Array) {
                auto groupsJson = mapJson["groups"];
                for (uint g = 0; g < groupsJson.Length; g++) {
                    groups.InsertLast(string(groupsJson[g]));
                }
            }

            auto mapInfo = LeagueMapInfo(
                mapJson["mapId"],
                mapUid,
                mapJson["name"],
                groups
            );

            if (mapJson.HasKey("leaderboards") && mapJson["leaderboards"].GetType() == Json::Type::Object) {
                auto leaderboardsJson = mapJson["leaderboards"];
                auto divisions = leaderboardsJson.GetKeys();

                for (uint d = 0; d < divisions.Length; d++) {
                    string division = divisions[d];
                    auto recordsJson = leaderboardsJson[division];
                    if (recordsJson.GetType() != Json::Type::Array) continue;

                    auto leaderboard = MapLeaderboard(division);
                    for (uint r = 0; r < recordsJson.Length; r++) {
                        auto recordJson = recordsJson[r];
                        if (recordJson.GetType() != Json::Type::Object) continue;

                        string mleName = recordJson.HasKey("mleName") ? string(recordJson["mleName"]) : "";
                        string leagueName = recordJson.HasKey("leagueName")
                            ? string(recordJson["leagueName"])
                            : mleName;

                        leaderboard.records.InsertLast(LeaderboardRecord(
                            recordJson["accountId"],
                            leagueName,
                            uint(recordJson["timeMs"]),
                            uint(recordJson["respawns"]),
                            false,
                            mleName
                        ));
                    }

                    mapInfo.leaderboards.InsertLast(leaderboard);
                }
            }

            @Maps[mapUid] = mapInfo;
            loaded++;
        }

        trace("TM League map snapshot loaded: " + loaded + " map(s), schema v" + SchemaVersion);
        return true;
    }

    LeagueMapInfo@ Get(const string &in mapUid) {
        if (!Maps.Exists(mapUid)) return null;
        return cast<LeagueMapInfo>(Maps[mapUid]);
    }
}
