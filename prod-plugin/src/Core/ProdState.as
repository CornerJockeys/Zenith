namespace ProdState {
    bool IsInitialized = false;

    void ApplyLeagueDefaults() {
        if (S_TestDivision.Length == 0 || LeagueConfig::GetDivision(S_TestDivision) is null) {
            S_TestDivision = LeagueConfig::DefaultDivisionName();
        }

        if (S_TestMapName.Length == 0 || !LeagueConfig::HasDemoMap(S_TestMapName)) {
            S_TestMapName = LeagueConfig::DefaultMapName();
        }

        string teamA = S_TestTeamAName.ToUpper();
        if (!TeamThemes::Teams.Exists(teamA)) teamA = LeagueConfig::DemoTeamA;
        if (!TeamThemes::Teams.Exists(teamA) && TeamThemes::TeamOrder.Length > 0) teamA = TeamThemes::TeamOrder[0];
        S_TestTeamAName = teamA;

        string teamB = S_TestTeamBName.ToUpper();
        if (!TeamThemes::Teams.Exists(teamB)) teamB = LeagueConfig::DemoTeamB;
        if (!TeamThemes::Teams.Exists(teamB)) teamB = TeamThemes::NextTeamName(S_TestTeamAName);
        if (teamB == S_TestTeamAName && TeamThemes::TeamOrder.Length > 1) teamB = TeamThemes::NextTeamName(teamB);
        S_TestTeamBName = teamB;
    }

    void Initialize() {
        LeagueConfig::Initialize();
        TeamThemes::Initialize();
        ApplyLeagueDefaults();
        MatchState::Initialize();
        OverlayTheme::Initialize();
        RecordsState::Initialize();
        LiveRankingState::Initialize();
        LayoutMigration::ApplyIfNeeded();

        MatchBanner::Initialize();
        LiveRanking::Initialize();
        RecordsPanel::Initialize();
        BrandingLogo::Initialize();

        IsInitialized = true;
        trace("TM League PROD state initialized for league config " + LeagueConfig::Id + ".");
    }
}
