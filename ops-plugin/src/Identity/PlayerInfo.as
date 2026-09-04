class PlayerInfo {
    string accountId;
    string tmid;
    string leagueName;
    string mleName;
    string tmName;
    string team;
    string rosterSlot;
    float salary;
    string league;
    string division;
    bool rostered;

    PlayerInfo(
        const string &in accountId,
        const string &in tmid,
        const string &in leagueName,
        const string &in tmName,
        const string &in team,
        const string &in rosterSlot,
        float salary,
        const string &in league,
        const string &in division,
        bool rostered,
        const string &in mleName = ""
    ) {
        this.accountId = accountId;
        this.tmid = tmid;
        this.leagueName = leagueName;
        this.mleName = mleName.Length > 0 ? mleName : leagueName;
        this.tmName = tmName;
        this.team = team;
        this.rosterSlot = rosterSlot;
        this.salary = salary;
        this.league = league;
        this.division = division;
        this.rostered = rostered;
    }
}
