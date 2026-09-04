[Setting category="TM League Ops" name="API Base URL" description="Base URL for the TM League backend API. Clear this value to use local snapshot data only."]
string S_ApiBaseUrl = "https://mle-tm-temp-api.mschifanoiii.workers.dev";

namespace ApiClient {
    bool HealthCheckRunning = false;
    bool LastHealthCheckOk = false;
    int LastHealthStatusCode = 0;
    string LastHealthResponse = "";

    string NormalizeBaseUrl() {
        string baseUrl = S_ApiBaseUrl;
        while (baseUrl.EndsWith("/")) {
            baseUrl = baseUrl.SubStr(0, baseUrl.Length - 1);
        }
        return baseUrl;
    }

    bool IsConfigured() {
        return NormalizeBaseUrl().Length > 0;
    }

    Net::HttpRequest@ Get(const string &in path) {
        if (!path.StartsWith("/")) {
            throw("TM League API request path must start with '/'.");
        }

        string baseUrl = NormalizeBaseUrl();
        if (baseUrl.Length == 0) {
            throw("TM League API base URL is not configured.");
        }

        auto req = Net::HttpRequest();
        req.Method = Net::HttpMethod::Get;
        req.Url = baseUrl + path;
        req.Start();
        return req;
    }

    PlayerInfo@ GetPlayer(const string &in accountId) {
        if (!IsConfigured()) return null;

        try {
            auto req = Get("/players/" + accountId);
            trace("TM League API player lookup: " + req.Url);

            while (!req.Finished()) {
                yield();
            }

            int statusCode = req.ResponseCode();
            string response = req.String();

            if (statusCode != 200) {
                warn(
                    "TM League API player lookup failed: HTTP "
                    + Text::Format("%d", statusCode)
                    + " - "
                    + response
                );
                return null;
            }

            auto playerJson = Json::Parse(response);
            if (playerJson.GetType() != Json::Type::Object) {
                warn("TM League API player lookup returned invalid JSON.");
                return null;
            }

            string mleName = playerJson.HasKey("mleName") ? string(playerJson["mleName"]) : "";
            string leagueName = playerJson.HasKey("leagueName")
                ? string(playerJson["leagueName"])
                : mleName;

            auto player = PlayerInfo(
                playerJson["accountId"],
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

            trace("TM League API player lookup passed: " + player.leagueName);
            return player;
        } catch {
            error("TM League API player lookup threw an exception.");
            return null;
        }
    }

    bool GetTeams(array<string> &out teams) {
        if (teams.Length > 0) {
            teams.RemoveRange(0, teams.Length);
        }
        if (!IsConfigured()) return false;

        try {
            auto req = Get("/teams");
            trace("TM League API team list lookup: " + req.Url);

            while (!req.Finished()) {
                yield();
            }

            int statusCode = req.ResponseCode();
            string response = req.String();

            if (statusCode != 200) {
                warn(
                    "TM League API team list lookup failed: HTTP "
                    + Text::Format("%d", statusCode)
                    + " - "
                    + response
                );
                return false;
            }

            auto teamsJson = Json::Parse(response);
            if (teamsJson.GetType() != Json::Type::Object
                || !teamsJson.HasKey("teams")
                || teamsJson["teams"].GetType() != Json::Type::Array) {
                warn("TM League API team list lookup returned invalid JSON.");
                return false;
            }

            auto teamList = teamsJson["teams"];
            for (uint i = 0; i < teamList.Length; i++) {
                teams.InsertLast(string(teamList[i]));
            }

            trace(
                "TM League API team list lookup passed: "
                + Text::Format("%d", teams.Length)
                + " team(s)"
            );
            return teams.Length > 0;
        } catch {
            error("TM League API team list lookup threw an exception.");
            return false;
        }
    }

    LeagueMapInfo@ GetMap(const string &in mapUid) {
        if (!IsConfigured()) return null;

        try {
            auto req = Get("/maps/" + mapUid);
            trace("TM League API map lookup: " + req.Url);

            while (!req.Finished()) {
                yield();
            }

            int statusCode = req.ResponseCode();
            string response = req.String();

            if (statusCode != 200) {
                warn(
                    "TM League API map lookup failed: HTTP "
                    + Text::Format("%d", statusCode)
                    + " - "
                    + response
                );
                return null;
            }

            auto mapJson = Json::Parse(response);
            if (mapJson.GetType() != Json::Type::Object) {
                warn("TM League API map lookup returned invalid JSON.");
                return null;
            }

            array<string> groups;
            if (mapJson.HasKey("groups") && mapJson["groups"].GetType() == Json::Type::Array) {
                auto groupsJson = mapJson["groups"];
                for (uint i = 0; i < groupsJson.Length; i++) {
                    groups.InsertLast(string(groupsJson[i]));
                }
            }

            auto mapInfo = LeagueMapInfo(
                mapJson["mapId"],
                mapJson["mapUid"],
                mapJson["name"],
                groups
            );

            trace("TM League API map lookup passed: " + mapInfo.name);
            return mapInfo;
        } catch {
            error("TM League API map lookup threw an exception.");
            return null;
        }
    }

    MapLeaderboard@ GetLeaderboard(const string &in mapUid, const string &in division) {
        if (!IsConfigured()) return null;

        try {
            auto req = Get("/maps/" + mapUid + "/leaderboards/" + division);
            trace("TM League API leaderboard lookup: " + req.Url);

            while (!req.Finished()) {
                yield();
            }

            int statusCode = req.ResponseCode();
            string response = req.String();

            if (statusCode != 200) {
                warn(
                    "TM League API leaderboard lookup failed: HTTP "
                    + Text::Format("%d", statusCode)
                    + " - "
                    + response
                );
                return null;
            }

            auto leaderboardJson = Json::Parse(response);
            if (leaderboardJson.GetType() != Json::Type::Object
                || !leaderboardJson.HasKey("records")
                || leaderboardJson["records"].GetType() != Json::Type::Array) {
                warn("TM League API leaderboard lookup returned invalid JSON.");
                return null;
            }

            auto leaderboard = MapLeaderboard(division);
            auto recordsJson = leaderboardJson["records"];

            for (uint i = 0; i < recordsJson.Length; i++) {
                auto recordJson = recordsJson[i];
                if (recordJson.GetType() != Json::Type::Object) continue;

                string team = recordJson.HasKey("team") ? string(recordJson["team"]) : "";
                string clubTag = recordJson.HasKey("clubTag") ? string(recordJson["clubTag"]) : "";
                string clubTagFormat = recordJson.HasKey("clubTagFormat") ? string(recordJson["clubTagFormat"]) : "";
                string clubId = recordJson.HasKey("clubId") ? string(recordJson["clubId"]) : "";
                string replayUrl = recordJson.HasKey("replayUrl") ? string(recordJson["replayUrl"]) : "";
                string recordSetAt = recordJson.HasKey("recordSetAt") ? string(recordJson["recordSetAt"]) : "";
                float salary = recordJson.HasKey("salary") ? float(recordJson["salary"]) : -1.0f;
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
                    team,
                    clubTag,
                    clubTagFormat,
                    clubId,
                    replayUrl,
                    recordSetAt,
                    salary,
                    mleName
                ));
            }

            trace(
                "TM League API leaderboard lookup passed: "
                + division
                + " - "
                + Text::Format("%d", leaderboard.records.Length)
                + " record(s)"
            );
            return leaderboard;
        } catch {
            error("TM League API leaderboard lookup threw an exception.");
            return null;
        }
    }

    void HealthCheck() {
        if (HealthCheckRunning) return;

        if (!IsConfigured()) {
            trace("TM League API not configured; local snapshots active.");
            return;
        }

        HealthCheckRunning = true;
        LastHealthCheckOk = false;
        LastHealthStatusCode = 0;
        LastHealthResponse = "";

        try {
            auto req = Get("/health");
            trace("TM League API health check: " + req.Url);

            while (!req.Finished()) {
                yield();
            }

            LastHealthStatusCode = req.ResponseCode();
            LastHealthResponse = req.String();
            LastHealthCheckOk = LastHealthStatusCode >= 200 && LastHealthStatusCode < 300;

            if (LastHealthCheckOk) {
                trace(
                    "TM League API health check passed: HTTP "
                    + Text::Format("%d", LastHealthStatusCode)
                    + " - "
                    + LastHealthResponse
                );
            } else {
                warn(
                    "TM League API health check failed: HTTP "
                    + Text::Format("%d", LastHealthStatusCode)
                    + " - "
                    + LastHealthResponse
                );
            }
        } catch {
            error("TM League API health check threw an exception.");
        }

        HealthCheckRunning = false;
    }
}
