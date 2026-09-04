namespace PlayerDirectory {
    dictionary Players;
    array<string> Teams;
    int SchemaVersion = 0;
    string GeneratedAt;

    bool Initialize() {
        Players.DeleteAll();
        Teams.RemoveRange(0, Teams.Length);
        SchemaVersion = 0;
        GeneratedAt = "";

        IO::FileSource file("data/players.json");
        auto snapshot = Json::Parse(file.ReadToEnd());

        if (snapshot.GetType() != Json::Type::Object) {
            error("TM League: players.json root is not a JSON object.");
            return false;
        }

        if (!snapshot.HasKey("schemaVersion") || !snapshot.HasKey("players")) {
            error("TM League: players.json is missing schemaVersion or players.");
            return false;
        }

        SchemaVersion = snapshot["schemaVersion"];
        if (snapshot.HasKey("generatedAt")) {
            GeneratedAt = snapshot["generatedAt"];
        }

        auto playersJson = snapshot["players"];
        if (playersJson.GetType() != Json::Type::Object) {
            error("TM League: players.json players value is not a JSON object.");
            return false;
        }

        auto accountIds = playersJson.GetKeys();
        uint loaded = 0;

        for (uint i = 0; i < accountIds.Length; i++) {
            string accountId = accountIds[i];
            auto playerJson = playersJson[accountId];

            if (playerJson.GetType() != Json::Type::Object) {
                warn("TM League: skipping malformed player record for Account ID " + accountId);
                continue;
            }

            string mleName = playerJson.HasKey("mleName") ? string(playerJson["mleName"]) : "";
            string leagueName = playerJson.HasKey("leagueName")
                ? string(playerJson["leagueName"])
                : mleName;

            auto player = PlayerInfo(
                accountId,
                playerJson["tmid"],
                leagueName,
                playerJson["tmName"],
                playerJson["team"],
                playerJson["rosterSlot"],
                playerJson["salary"],
                playerJson["league"],
                playerJson["division"],
                playerJson["rostered"],
                mleName
            );

            @Players[accountId] = player;
            loaded++;

            if (player.rostered && player.team.Length > 0 && !HasTeam(player.team)) {
                InsertTeamSorted(player.team);
            }
        }

        trace(
            "TM League player snapshot loaded: "
            + loaded
            + " player(s), "
            + Teams.Length
            + " team(s), schema v"
            + SchemaVersion
        );
        return true;
    }

    bool HasTeam(const string &in team) {
        for (uint i = 0; i < Teams.Length; i++) {
            if (Teams[i] == team) return true;
        }
        return false;
    }

    void InsertTeamSorted(const string &in team) {
        uint insertAt = Teams.Length;
        for (uint i = 0; i < Teams.Length; i++) {
            if (team < Teams[i]) {
                insertAt = i;
                break;
            }
        }
        Teams.InsertAt(insertAt, team);
    }

    PlayerInfo@ Get(const string &in accountId) {
        if (!Players.Exists(accountId)) return null;
        return cast<PlayerInfo>(Players[accountId]);
    }
}
