class LeaderboardRecord {
    string accountId;
    string leagueName;
    string mleName;
    uint timeMs;
    uint respawns;
    bool provisional;

    string team;
    string clubTag;
    string clubTagFormat;
    string clubId;
    string replayUrl;
    string recordSetAt;
    float salary = -1.0f;

    LeaderboardRecord(
        const string &in accountId,
        const string &in leagueName,
        uint timeMs,
        uint respawns,
        bool provisional = false,
        const string &in mleName = ""
    ) {
        this.accountId = accountId;
        this.leagueName = leagueName;
        this.mleName = mleName.Length > 0 ? mleName : leagueName;
        this.timeMs = timeMs;
        this.respawns = respawns;
        this.provisional = provisional;
    }

    LeaderboardRecord(
        const string &in accountId,
        const string &in leagueName,
        uint timeMs,
        uint respawns,
        bool provisional,
        const string &in team,
        const string &in clubTag,
        const string &in clubTagFormat,
        const string &in clubId,
        const string &in replayUrl = "",
        const string &in recordSetAt = "",
        float salary = -1.0f,
        const string &in mleName = ""
    ) {
        this.accountId = accountId;
        this.leagueName = leagueName;
        this.mleName = mleName.Length > 0 ? mleName : leagueName;
        this.timeMs = timeMs;
        this.respawns = respawns;
        this.provisional = provisional;
        this.team = team;
        this.clubTag = clubTag;
        this.clubTagFormat = clubTagFormat;
        this.clubId = clubId;
        this.replayUrl = replayUrl;
        this.recordSetAt = recordSetAt;
        this.salary = salary;
    }
}
