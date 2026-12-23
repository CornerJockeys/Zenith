namespace Players {
    const uint64 heartbeatMs = 15000;
    const uint64 rosterMs = 500;
    const uint64 spectateMs = 500;

    class PlayerState {
        string racingAttempt;
        string snapshot;
        uint64 snapshotAt = 0;
        bool present = false;
        bool participated = false;
        string checkpoint;
        string respawn;
        string eliminatedAttempt;
        string finishId;
        string finishedAttempt;
        string lastScore;
        string role;
        string spectate = "unknown";
        uint64 spectateAt = 0;
    }

    class Finish {
        string evidenceId;
        string identity;
        bool explicitFinish = false;
    }

    dictionary players;
    dictionary finishes;
    dictionary spectators;
    bool missing = false;
    bool truncated = false;
    string lastRoster;
    uint64 rosterAt = 0;
    uint finishCount = 0;

    void ResetRound() {
        players.DeleteAll();
        Speed::buffers.DeleteAll();
        lastRoster = "";
        rosterAt = 0;
    }

    void Reset() {
        ResetRound();
        finishes.DeleteAll();
        spectators.DeleteAll();
        missing = false;
        truncated = false;
        finishCount = 0;
        Speed::unavailable = false;
    }

    string AttemptKey(const MLFeed::PlayerCpInfo_V4@ player) {
        return tostring(player.StartTime) + ":" + tostring(player.SpawnIndex);
    }

    Json::Value@ AttemptEvent(const string &in identity, const MLFeed::PlayerCpInfo_V4@ player) {
        auto event = Race::Context();
        event["identityKey"] = identity;
        event["raceStartTime"] = player.StartTime;
        event["spawnIndex"] = player.SpawnIndex;
        return event;
    }

    string ScoreKey(const MLFeed::PlayerCpInfo_V4@ player) {
        return tostring(player.RoundPoints) + ":" + tostring(player.Points) + ":" + tostring(player.TeamNum);
    }

    void FinishUpdate(PlayerState@ state, const string &in identity, const MLFeed::PlayerCpInfo_V4@ player) {
        if (state.finishId.Length == 0 || state.finishedAttempt != AttemptKey(player)) return;
        string score = ScoreKey(player);
        if (state.lastScore == score) return;
        auto event = Race::Context();
        event["identityKey"] = identity;
        event["finishEvidenceId"] = state.finishId;
        event["roundPoints"] = player.RoundPoints;
        event["totalPoints"] = player.Points;
        event["teamNumber"] = player.TeamNum;
        event["source"] = "mlfeed_score_observed_after_finish";
        Journal::Add("finish_score_observation", event, true);
        state.lastScore = score;
    }

    int FinishTime(const MLFeed::PlayerCpInfo_V4@ player, uint required, Json::Value@ times) {
        if (player.IsFinished && player.FinishTime > 0) return player.FinishTime;
        if (player.Eliminated || required == 0 || required >= Config::maxWaypoints || player.CpCount < 0 ||
            uint(player.CpCount) != required || times.Length <= required || player.LastCpTime <= 0) return -1;
        int terminal = int(times[required]);
        return terminal == player.LastCpTime && terminal > 0 ? terminal : -1;
    }

    void ObserveFinish(PlayerState@ state, const string &in identity, const MLFeed::PlayerCpInfo_V4@ player,
        uint required, int phase, Json::Value@ times) {
        string attempt = AttemptKey(player);
        int time = FinishTime(player, required, times);
        if (time <= 0) return;
        bool explicitFinish = player.IsFinished && player.FinishTime > 0;
        string key = tostring(Race::occurrence) + "|" + identity + "|" + attempt + "|" + tostring(time);
        Finish@ prior;
        if (finishes.Get(key, @prior)) {
            if (explicitFinish && !prior.explicitFinish) {
                auto event = Race::Context();
                event["identityKey"] = prior.identity;
                event["finishEvidenceId"] = prior.evidenceId;
                event["finishTimeMs"] = time;
                event["source"] = "mlfeed_explicit_finish";
                Journal::Add("finish_confirmation", event, true);
                prior.explicitFinish = true;
            }
            return;
        }

        auto finish = Finish();
        finish.evidenceId = tostring(Journal::events.Length);
        finish.identity = identity;
        finish.explicitFinish = explicitFinish;
        auto event = AttemptEvent(identity, player);
        event["accountId"] = player.WebServicesUserId;
        event["login"] = player.Login;
        event["displayName"] = player.Name;
        event["teamNumber"] = player.TeamNum;
        event["finishTimeMs"] = time;
        event["checkpointTimes"] = times;
        event["checkpointCount"] = player.CpCount;
        event["waypointsToFinish"] = required;
        event["respawnRequests"] = player.NbRespawnsRequested;
        event["roundPoints"] = player.RoundPoints;
        event["totalPoints"] = player.Points;
        event["phase"] = phase;
        event["source"] = explicitFinish ? "mlfeed_explicit_finish" : "mlfeed_current_run_terminal_waypoint";
        event["explicitFinish"] = explicitFinish;
        event["reportedRaceRank"] = int(player.RaceRank);
        event["reportedRespawnRank"] = int(player.RaceRespawnRank);
        event["feedLatencyEstimateMs"] = player.latencyEstimate;
        event["feedGameTime"] = MLFeed::GameTime;
        event["currentLap"] = player.CurrentLap;
        bool associated = state.racingAttempt == attempt && state.racingAttempt.Length > 0;
        event["attemptObservedInRound"] = associated;
        event["roundAssociation"] = associated && Race::round >= 0 ? "observed_attempt" : "uncertain";
        event["finishEvidenceId"] = finish.evidenceId;
        Journal::Add("finish_observation", event, true);
        finishes.Set(key, @finish);
        state.finishId = finish.evidenceId;
        state.finishedAttempt = attempt;
        state.lastScore = ScoreKey(player);
        finishCount++;
    }

    void ObserveElimination(PlayerState@ state, const string &in identity, const MLFeed::PlayerCpInfo_V4@ player) {
        string attempt = AttemptKey(player);
        if (!player.Eliminated || Race::round < 0 || state.racingAttempt != attempt || state.eliminatedAttempt == attempt) return;
        auto event = AttemptEvent(identity, player);
        event["reportedEliminated"] = true;
        event["reportedFinished"] = player.IsFinished;
        event["roundPoints"] = player.RoundPoints;
        event["totalPoints"] = player.Points;
        event["source"] = "mlfeed_elimination_signal";
        Journal::Add("elimination_observation", event, true);
        state.eliminatedAttempt = attempt;
    }

    void SampleSpectate(PlayerState@ state, const MLFeed::PlayerCpInfo_V4@ player) {
        if (state.spectateAt > 0 && Time::Now - state.spectateAt < spectateMs) return;
        state.spectate = "unknown";
        state.spectateAt = Time::Now;
        try {
            auto nativePlayer = player.FindCSmPlayer();
            if (nativePlayer is null || nativePlayer.ScriptAPI is null) return;
            auto script = cast<CSmScriptPlayer>(nativePlayer.ScriptAPI);
            if (script !is null) state.spectate = script.RequestsSpectate ? "yes" : "no";
        } catch {
            Race::OptionalFailure("spectate_request");
        }
    }

    bool SpectatorRequest(PlayerState@ state, const MLFeed::PlayerCpInfo_V4@ player) {
        return ValidId(player.WebServicesUserId, false) && state.spectate == "yes" && !state.participated &&
            !player.PlayerIsRacing && !player.IsSpawned && !player.IsFinished && !player.Eliminated &&
            player.CpCount == 0 && player.NbRespawnsRequested == 0 && player.RoundPoints == 0 && player.Points == 0 &&
            state.racingAttempt.Length == 0 && state.finishId.Length == 0;
    }

    bool ObserveRole(PlayerState@ state, const string &in identity, const MLFeed::PlayerCpInfo_V4@ player) {
        SampleSpectate(state, player);
        if (SpectatorRequest(state, player)) {
            string account = player.WebServicesUserId;
            if (!spectators.Exists(account)) {
                auto event = Race::Context();
                event["accountId"] = account;
                event["login"] = player.Login;
                event["displayName"] = player.Name;
                event["requestsSpectate"] = true;
                event["source"] = "native_spectate_request_without_race_evidence";
                Journal::Add("spectator_observation", event);
                spectators.Set(account, true);
            }
            state.role = "";
            return state.present;
        }
        auto role = Json::Object();
        role["identityKey"] = identity;
        role["accountId"] = player.WebServicesUserId;
        role["login"] = player.Login;
        role["teamNumber"] = player.TeamNum;
        role["racingSignal"] = player.PlayerIsRacing;
        role["finishedSignal"] = player.IsFinished;
        role["eliminatedSignal"] = player.Eliminated;
        role["participationObservedInSegment"] = state.participated;
        if (state.spectate == "unknown") role["requestsSpectate"] = Json::Value();
        else role["requestsSpectate"] = state.spectate == "yes";
        role["spectateRequestSource"] = state.spectate == "unknown" ? "unavailable" : "native_script_player";
        state.role = Json::Write(role);
        return true;
    }

    void Waypoints(PlayerState@ state, const string &in identity, const MLFeed::PlayerCpInfo_V4@ player) {
        string attempt = AttemptKey(player);
        Speed::Observe(identity, attempt, player);
        string checkpoint = attempt + ":" + tostring(player.CpCount) + ":" + tostring(player.LastCpTime);
        if (Race::active && player.CpCount > 0 && player.LastCpTime >= 0 && checkpoint != state.checkpoint) {
            auto event = AttemptEvent(identity, player);
            event["checkpointCount"] = player.CpCount;
            event["checkpointTimeMs"] = player.LastCpTime;
            event["initialObservation"] = state.checkpoint.Length == 0;
            event["feedLatencyEstimateMs"] = player.latencyEstimate;
            event["feedGameTime"] = MLFeed::GameTime;
            Speed::Attach(event, identity, attempt, player.LastCpTime, player.IsLocalPlayer);
            Journal::Add("checkpoint_observation", event);
        }
        state.checkpoint = checkpoint;
        string respawn = attempt + ":" + tostring(player.NbRespawnsRequested) + ":" + tostring(player.LastRespawnRaceTime);
        if (player.NbRespawnsRequested > 0 && respawn != state.respawn) {
            auto event = AttemptEvent(identity, player);
            event["respawnRequests"] = player.NbRespawnsRequested;
            event["lastRespawnCheckpoint"] = player.LastRespawnCheckpoint;
            event["lastRespawnRaceTimeMs"] = player.LastRespawnRaceTime;
            event["respawnTimesMs"] = IntList(player.RespawnTimes);
            event["respawnsByCheckpoint"] = IntList(player.NbRespawnsByCp);
            event["respawnLossByCheckpointMs"] = IntList(player.TimeLostToRespawnByCp);
            Journal::Add("respawn_observation", event, true);
        }
        state.respawn = respawn;
    }

    Json::Value@ PlayerSnapshot(PlayerState@ state, const string &in identity, const MLFeed::PlayerCpInfo_V4@ player,
        uint required, int phase, Json::Value@ times) {
        auto event = AttemptEvent(identity, player);
        event["accountId"] = player.WebServicesUserId;
        event["login"] = player.Login;
        event["displayName"] = player.Name;
        event["localPlayer"] = player.IsLocalPlayer;
        event["currentLap"] = player.CurrentLap;
        event["spawnStatus"] = int(player.SpawnStatus);
        event["participantEvidence"] = state.participated ? "race_activity_observed_in_segment" :
            (player.IsFinished || player.CpCount > 0 ? "progress_or_finish_signal_unassociated" : "unconfirmed");
        event["playerIsRacing"] = player.PlayerIsRacing;
        event["reportedFinished"] = player.IsFinished;
        event["reportedEliminated"] = player.Eliminated;
        if (player.IsFinished && player.FinishTime > 0) event["reportedFinishTimeMs"] = player.FinishTime;
        else event["reportedFinishTimeMs"] = Json::Value();
        event["reportedRaceRank"] = int(player.RaceRank);
        event["reportedRespawnRank"] = int(player.RaceRespawnRank);
        event["totalRespawnLossMs"] = int(player.TimeLostToRespawns);
        event["teamNumber"] = player.TeamNum;
        event["spawned"] = player.IsSpawned;
        event["checkpointCount"] = player.CpCount;
        event["lastCheckpointTimeMs"] = player.LastCpTime;
        event["waypointsToFinish"] = required;
        event["respawnRequests"] = player.NbRespawnsRequested;
        event["lastRespawnCheckpoint"] = player.LastRespawnCheckpoint;
        event["lastRespawnRaceTimeMs"] = player.LastRespawnRaceTime;
        event["roundPoints"] = player.RoundPoints;
        event["totalPoints"] = player.Points;
        event["bestTimeMs"] = player.BestTime;
        event["checkpointTimes"] = times;
        event["checkpointTimesTruncated"] = player.CpTimes !is null && player.CpTimes.Length > Config::maxWaypoints;
        event["respawnTimesMs"] = IntList(player.RespawnTimes);
        event["respawnsByCheckpoint"] = IntList(player.NbRespawnsByCp);
        event["respawnLossByCheckpointMs"] = IntList(player.TimeLostToRespawnByCp);
        event["finishCandidate"] = required > 0 && player.CpCount >= int(required) && times.Length > 0;
        event["phase"] = phase;
        return event;
    }

    void Observe(const string &in identity, const MLFeed::PlayerCpInfo_V4@ player, uint required, int phase, bool boundary) {
        PlayerState@ state;
        if (!players.Get(identity, @state)) {
            @state = PlayerState();
            players.Set(identity, @state);
        }
        if (Race::active && player.PlayerIsRacing && !player.IsFinished && !player.Eliminated) {
            state.racingAttempt = AttemptKey(player);
            state.participated = true;
        }
        auto times = IntList(player.CpTimes);
        ObserveFinish(state, identity, player, required, phase, times);
        FinishUpdate(state, identity, player);
        ObserveElimination(state, identity, player);
        if (!ObserveRole(state, identity, player)) return;
        auto event = PlayerSnapshot(state, identity, player, required, phase, times);
        string signature = Json::Write(event);
        if (!state.present || state.snapshot != signature || boundary || Time::Now - state.snapshotAt >= heartbeatMs) {
            event["theoreticalRaceTimeMs"] = player.TheoreticalRaceTime;
            Journal::Add("player_observation", event);
            state.snapshot = signature;
            state.snapshotAt = Time::Now;
        }
        state.present = true;
        Waypoints(state, identity, player);
    }

    void MissingPlayers(dictionary &in seen) {
        auto keys = players.GetKeys();
        for (uint i = 0; i < keys.Length; i++) {
            string identity = keys[i];
            if (seen.Exists(identity)) continue;
            PlayerState@ state;
            if (!players.Get(identity, @state) || !state.present) continue;
            auto event = Race::Context();
            event["identityKey"] = identity;
            event["reason"] = "not_in_current_feed";
            if (state.finishId.Length > 0) event["lastFinishEvidenceId"] = state.finishId;
            Journal::Add("player_not_observed", event, true);
            state.present = false;
            state.role = "";
            state.spectateAt = 0;
            state.checkpoint = "";
            Speed::buffers.Delete(identity);
        }
    }

    void Poll(int phase, bool boundary) {
        auto feed = MLFeed::GetRaceData_V4();
        if (feed is null || feed.Map != Race::map || feed.SortedPlayers_Race_Respawns is null) {
            if (!missing) Race::Signal("feed_unavailable", "missing_or_different_map");
            missing = true;
            return;
        }
        if (missing) Race::Signal("feed_resumed", "matching_map");
        missing = false;
        auto feedPlayers = feed.SortedPlayers_Race_Respawns;
        bool limited = feedPlayers.Length > Config::maxPlayers;
        if (limited && !truncated) Race::Signal("feed_truncated", "player_limit");
        if (!limited && truncated) Race::Signal("feed_resumed_full_roster", "player_limit_no_longer_exceeded");
        truncated = limited;
        dictionary seen;
        for (uint i = 0; i < feedPlayers.Length && i < Config::maxPlayers; i++) {
            auto player = cast<MLFeed::PlayerCpInfo_V4>(feedPlayers[i]);
            if (player is null) continue;
            string identity;
            if (player.Login.Length > 0) identity = "login:" + player.Login;
            else if (player.WebServicesUserId.Length > 0) identity = "account:" + player.WebServicesUserId;
            if (identity.Length == 0) {
                if (boundary) Race::Signal("identity_unavailable", "missing_login_and_account");
                continue;
            }
            if (seen.Exists(identity)) {
                if (boundary) Race::Signal("identity_ambiguous", "duplicate_feed_identity");
                continue;
            }
            seen.Set(identity, true);
            Observe(identity, player, feed.CPsToFinish, phase, boundary);
        }
        if (!truncated) MissingPlayers(seen);
    }

    void Roster(bool boundary) {
        if (missing || (!boundary && Time::Now - rosterAt < rosterMs)) return;
        rosterAt = Time::Now;
        auto members = Json::Array();
        auto keys = players.GetKeys();
        keys.SortAsc();
        uint participants = 0;
        for (uint i = 0; i < keys.Length; i++) {
            PlayerState@ state;
            if (!players.Get(keys[i], @state)) continue;
            if (state.participated) participants++;
            if (state.present && state.role.Length > 0) members.Add(Json::Parse(state.role));
        }
        auto event = Race::Context();
        event["source"] = "mlfeed_race_observed_roster";
        event["observedPlayers"] = members;
        event["rosterComplete"] = false;
        event["spectatorListAvailable"] = false;
        event["positiveParticipantCount"] = participants;
        event["truncated"] = truncated;
        string signature = Json::Write(event);
        if (signature == lastRoster && !boundary) return;
        Journal::Add("roster_observation", event);
        lastRoster = signature;
    }
}
