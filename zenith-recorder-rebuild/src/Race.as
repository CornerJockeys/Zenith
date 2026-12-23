namespace Race {
    string map;
    uint occurrence = 0;
    int round = -1;
    int previousPhase = -1;
    bool active = false;
    bool hasCounter = false;
    int counter;
    int rulesStart;
    int teamRound;
    bool warmup;
    int contextRound = -1;
    int clockRound = -1;
    string lastClock;
    uint64 lastClockAt = 0;
    string teamSnapshot;
    string finishOrder;
    dictionary unavailable;

    void Reset() {
        map = "";
        occurrence = 0;
        round = -1;
        previousPhase = -1;
        active = false;
        hasCounter = false;
        contextRound = -1;
        clockRound = -1;
        lastClock = "";
        lastClockAt = 0;
        teamSnapshot = "";
        finishOrder = "";
        unavailable.DeleteAll();
    }

    Json::Value@ Context() {
        auto event = Json::Object();
        event["mapUid"] = map;
        event["roundIndex"] = round;
        event["roundActive"] = active;
        return event;
    }

    void Signal(const string &in kind, const string &in reason, bool checkpoint = false) {
        auto event = Context();
        event["reason"] = reason;
        event["observedServerLogin"] = Capture::room;
        Journal::Add(kind, event, checkpoint);
    }

    void OptionalFailure(const string &in adapter) {
        if (unavailable.Exists(adapter)) return;
        unavailable.Set(adapter, true);
        Signal("optional_adapter_unavailable", adapter, true);
    }

    void Begin(bool partial) {
        if (active) return;
        round++;
        active = true;
        Players::ResetRound();
        teamSnapshot = "";
        auto event = Context();
        event["partialStart"] = partial;
        event["startBoundary"] = "ui_playing_observed";
        Journal::Add("round_begin", event);
    }

    void End(const string &in boundary, bool interrupted) {
        if (!active) return;
        auto event = Context();
        event["boundary"] = boundary;
        event["interrupted"] = interrupted;
        Journal::Add(interrupted ? "round_interrupted" : "round_end", event, true);
        active = false;
    }

    void MapChanged(const string &in uid) {
        End("map_changed", true);
        map = uid;
        occurrence++;
        previousPhase = -1;
        hasCounter = false;
        lastClock = "";
        teamSnapshot = "";
        finishOrder = "";
        Players::ResetRound();
        Signal("map_observed", "map_identity_changed");
    }

    void ClockOnly(int start, int end) {
        auto event = Context();
        event["source"] = "mlfeed_race_clock_only";
        event["rulesStartTimeMs"] = start;
        event["rulesEndTimeMs"] = end;
        event["competitionModeValidated"] = false;
        string signature = Json::Write(event);
        if (signature == lastClock) return;
        if (clockRound == round && Time::Now - lastClockAt < 500) return;
        Journal::Add("race_context_observation", event, true);
        lastClock = signature;
        lastClockAt = Time::Now;
        clockRound = round;
    }

    void ObserveCounters(bool playing) {
        try {
            auto feed = MLFeed::GetRaceData_V4();
            if (feed is null || feed.Map != map) return;
            int start = int(feed.Rules_StartTime);
            int end = int(feed.Rules_EndTime);
            auto teams = MLFeed::GetTeamsMMData_V1();
            if (teams is null) {
                ClockOnly(start, end);
                return;
            }
            bool changed = !hasCounter || counter != teams.StartNewRace || rulesStart != start ||
                teamRound != teams.RoundNumber || warmup != teams.WarmUpIsActive || contextRound != round;
            if (!changed) return;
            bool newRace = hasCounter && teams.StartNewRace > 0 && counter != teams.StartNewRace &&
                start > 0 && rulesStart != start;
            if (newRace && active && playing && contextRound == round) {
                End("new_feed_race_and_rules_clock", true);
                Begin(true);
            }
            counter = teams.StartNewRace;
            rulesStart = start;
            teamRound = teams.RoundNumber;
            warmup = teams.WarmUpIsActive;
            contextRound = round;
            hasCounter = true;
            auto event = Context();
            event["source"] = "mlfeed_race_and_teams_counters";
            event["startNewRace"] = counter;
            event["rulesStartTimeMs"] = start;
            event["rulesEndTimeMs"] = end;
            event["roundNumber"] = teamRound;
            event["warmupSignal"] = warmup;
            event["corroboratedTransition"] = newRace;
            event["competitionModeValidated"] = false;
            Journal::Add("race_context_observation", event, true);
        } catch {
            OptionalFailure("race_counters");
        }
    }

    void ObserveTeams() {
        try {
            auto teams = MLFeed::GetTeamsMMData_V1();
            if (teams is null) return;
            auto event = Context();
            event["source"] = "mlfeed_teams_mm_v1";
            event["competitionModeValidated"] = false;
            event["warmupSignal"] = teams.WarmUpIsActive;
            event["roundNumber"] = teams.RoundNumber;
            event["startNewRace"] = teams.StartNewRace;
            event["roundWinningClan"] = teams.RoundWinningClan;
            event["rankingMode"] = teams.RankingMode;
            event["pointsLimit"] = teams.PointsLimit;
            event["playersFinishedUpdate"] = teams.PlayerFinishedRaceUpdate;
            event["teamsUnbalanced"] = teams.TeamsUnbalanced;
            auto scores = Json::Array();
            if (teams.ClanScores !is null)
                for (uint i = 0; i < teams.ClanScores.Length && i < 31; i++) scores.Add(teams.ClanScores[i]);
            event["clanScores"] = scores;
            event["pointsRepartition"] = IntList(teams.PointsRepartition);
            auto order = Json::Array();
            bool orderAvailable = teams.PlayersFinishedLogins !is null;
            if (orderAvailable)
                for (uint i = 0; i < teams.PlayersFinishedLogins.Length && i < Config::maxPlayers; i++) order.Add(teams.PlayersFinishedLogins[i]);
            bool truncated = orderAvailable && teams.PlayersFinishedLogins.Length > Config::maxPlayers;
            event["reportedFinishOrder"] = order;
            event["reportedFinishOrderAvailable"] = orderAvailable;
            event["reportedFinishOrderTruncated"] = truncated;
            string orderKey = tostring(round) + ":" + tostring(teams.StartNewRace) + ":" + Json::Write(order);
            if (order.Length > 0 && orderKey != finishOrder) {
                auto placement = Context();
                placement["source"] = "mlfeed_reported_finish_order";
                placement["startNewRace"] = teams.StartNewRace;
                placement["warmupSignal"] = teams.WarmUpIsActive;
                placement["reportedFinishOrder"] = order;
                placement["reportedFinishOrderTruncated"] = truncated;
                placement["competitionModeValidated"] = false;
                Journal::Add("finish_order_observation", placement, true);
                finishOrder = orderKey;
            }
            string signature = Json::Write(event);
            if (signature == teamSnapshot) return;
            Journal::Add("team_context_observation", event, true);
            teamSnapshot = signature;
        } catch {
            OptionalFailure("team_context");
        }
    }

    void Podium() {
        auto event = Context();
        event["source"] = "client_ui_and_player_feed";
        try {
            auto teams = MLFeed::GetTeamsMMData_V1();
            if (teams !is null) {
                auto scores = Json::Array();
                if (teams.ClanScores !is null)
                    for (uint i = 0; i < teams.ClanScores.Length && i < 31; i++) scores.Add(teams.ClanScores[i]);
                event["reportedClanScores"] = scores;
                event["reportedWinningClan"] = teams.RoundWinningClan;
                event["reportedRoundNumber"] = teams.RoundNumber;
                event["warmupSignal"] = teams.WarmUpIsActive;
                event["competitionModeValidated"] = false;
            }
        } catch {
            OptionalFailure("podium_context");
        }
        Journal::Add("podium", event, true);
    }
}
