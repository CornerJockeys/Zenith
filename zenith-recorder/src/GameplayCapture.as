// Experimental, read-only adapter. Uses documented MLFeed V4 data, not MLE implementation.
// All observations are client-side evidence; never decide official results here.
namespace GameplayCapture {
    bool windowOpen = false;
    bool armed = false;
    string sessionLabel = "";
    string sessionMode = "matches";
    string expectedServerLogin = "";
    string operatorObservedRoomName = "";
    string status = "Idle";
    string currentMap = "";
    string currentServer = "";
    uint64 nextPoll = 0;
    uint64 missingSince = 0;
    uint64 missingLoginSince = 0;
    uint64 missingMapSince = 0;
    const uint64 PollIntervalMs = 25;
    const uint64 MissingLoginTimeoutMs = 60000;
    const uint64 MapLoadingTimeoutMs = 120000;
    bool feedMissing = false;
    int lastSequence = -1;
    uint pollCount = 0;
    bool mapIdentityMissing = false;
    dictionary lastPlayerSnapshots;
    dictionary lastPlayerSnapshotAt;
    const uint64 PlayerHeartbeatMs = 15000;
    const uint MaxCheckpointObservations = 512;
    const uint64 RosterSampleIntervalMs = 500;
    const uint64 SpectateRequestIntervalMs = 500;
    const uint64 ClockSampleIntervalMs = 500;
    const uint MaxClanScores = 31;
    dictionary presentPlayers;
    dictionary lastWaypointSignatures;
    string lastTeamSnapshot = "";
    dictionary finishSignatures;
    dictionary roundAttempts;
    dictionary finishByIdentity;
    dictionary lastFinishScores;
    dictionary finishAttempts;
    dictionary explicitFinishSignals;
    dictionary lastRespawnSignatures;
    dictionary speedRespawnCounts;
    bool speedAdapterFailed = false;
    dictionary optionalAdapterFailures;
    int previousRaceSignal = -123;
    int previousRulesStart = -123;
    string previousTeamMap = "";
    bool lastWarmupSignal = false;
    bool haveTeamSignal = false;
    int previousRoundNumber = -1;
    int raceContextRoundIndex = -1;
    string lastRaceClockSnapshot = "";
    uint64 lastRaceClockAt = 0;
    int lastRaceClockRound = -1;
    string lastRoomIdentitySnapshot = "";
    dictionary eliminationSignals;
    string lastReportedOrder = "";
    uint mapOccurrence = 0;
    uint finishObservations = 0;
    const uint maxObservedPlayers = 128;
    bool truncatedFeed = false;
    dictionary roundParticipants;
    dictionary rosterObservations;
    // Session lifetime, deliberately not cleared by ResetPlayers (round/map changes).
    dictionary observedSpectatorAccounts;
    dictionary spectateRequests;
    dictionary spectateRequestSampleAt;
    uint64 lastRosterObservationAt = 0;
    string lastRosterSnapshot = "";

    void ResetPlayers() {
        lastPlayerSnapshots.DeleteAll();
        lastPlayerSnapshotAt.DeleteAll();
        presentPlayers.DeleteAll();
        lastWaypointSignatures.DeleteAll();
        lastTeamSnapshot = "";
        roundAttempts.DeleteAll();
        finishByIdentity.DeleteAll();
        lastFinishScores.DeleteAll();
        finishAttempts.DeleteAll();
        lastRespawnSignatures.DeleteAll();
        speedRespawnCounts.DeleteAll();
        roundParticipants.DeleteAll();
        eliminationSignals.DeleteAll();
        rosterObservations.DeleteAll();
        spectateRequests.DeleteAll();
        spectateRequestSampleAt.DeleteAll();
        lastRosterSnapshot = "";
        lastRosterObservationAt = 0;
        CheckpointSpeed::Reset();
    }

    string ObservedServerLogin() {
        auto app = cast<CTrackMania>(GetApp());
        if (app is null) return "";
        auto net = cast<CTrackManiaNetwork>(app.Network);
        if (net is null) return "";
        auto info = cast<CTrackManiaNetworkServerInfo>(net.ServerInfo);
        return info is null ? "" : info.ServerLogin;
    }

    string ObservedServerName() {
        try {
            auto app = cast<CTrackMania>(GetApp());
            if (app is null || app.Network is null || app.Network.ServerInfo is null) return "";
            auto info = cast<CTrackManiaNetworkServerInfo>(app.Network.ServerInfo);
            if (info is null) return "";
            string serverName = info.ServerName;
            return serverName;
        } catch { return ""; }
    }

    void LogState(const string &in kind, const string &in reason) {
        auto observation = RaceEvents::Context();
        observation["reason"] = reason;
        observation["observedServerLogin"] = currentServer;
        CaptureJournal::Append(kind, observation);
    }

    void ReportOptionalAdapterFailure(const string &in adapter) {
        if (optionalAdapterFailures.Exists(adapter)) return;
        optionalAdapterFailures.Set(adapter, true);
        LogState("optional_adapter_unavailable", adapter);
    }

    void Stop(const string &in reason) {
        armed = false;
        if (reason == "operator_stop") InstanceValidation::SuppressVisit();
        if (CaptureJournal::sessionId.Length > 0 && !CaptureJournal::closingRequested)
            RaceEvents::Stop(reason);
        ResetPlayers();
        status = CaptureJournal::closingRequested ? "Finalizing - disk retry pending" : "Capture stopped; inspect recordings";
    }

    bool Arm(const string &in trigger = "manual") {
        if (!ZR_Enabled || armed || CaptureJournal::sessionId.Length > 0) return false;
        try {
            string login = ObservedServerLogin();
            auto pg = cast<CSmArenaClient>(GetApp().CurrentPlayground);
            if (login.Length == 0 || pg is null || pg.Map is null || pg.GameTerminals.Length == 0) {
                status = "Join an online room before arming";
                return false;
            }
            if (sessionLabel.Length == 0 || sessionLabel.Length > 120 || expectedServerLogin.Length > 120 || operatorObservedRoomName.Length > 256) {
                status = "Enter a session label (1-120 characters)";
                return false;
            }
            if (RoomContext::discovered && !RoomContext::Fresh(sessionMode, sessionLabel)) {
                status = "Refresh selected session context or explicitly switch to manual capture";
                return false;
            }
            bool bound = RoomContext::Fresh(sessionMode, sessionLabel);
            string expected = bound ? RoomContext::ServerLogin() : expectedServerLogin;
            if (!RaceEvents::OpenSession(sessionLabel, login, expected,
                bound ? "backend_assignment" : "operator_entered", bound ? sessionMode : "")) {
                status = CaptureJournal::status;
                return false;
            }
            auto context = Json::Object();
            context["captureTrigger"] = trigger;
            context["recorderVersion"] = InstanceValidation::Version;
            context["instanceValidation"] = InstanceValidation::EvidenceState(login);
            context["sessionType"] = sessionMode;
            context["requestedSessionId"] = sessionLabel;
            context["backendContextAvailable"] = bound;
            // Preserve the reported frozen context as evidence. In FFA, A/B/C/D
            // are queue slots; do not use those labels to reinterpret team numbers.
            if (bound) context["backendContext"] = RoomContext::snapshot;
            else context["backendContext"] = Json::Value();
            context["manualExpectedLogin"] = expectedServerLogin;
            context["observedServerLogin"] = login;
            string expectedName = bound ? RoomContext::RoomName() : "";
            if (expectedName.Length > 0) context["expectedRoomName"] = expectedName;
            else context["expectedRoomName"] = Json::Value();
            if (bound && RoomContext::ManualRoomNumber().Length > 0) context["manualRoomNumber"] = RoomContext::ManualRoomNumber();
            else context["manualRoomNumber"] = Json::Value();
            // An operator transcription is not a native observation or an authoritative room identity.
            if (operatorObservedRoomName.Length > 0) context["operatorObservedRoomName"] = operatorObservedRoomName;
            else context["operatorObservedRoomName"] = Json::Value();
            string nativeName = ObservedServerName();
            if (nativeName.Length > 0) context["observedRoomName"] = nativeName;
            else context["observedRoomName"] = Json::Value();
            string comparisonName = nativeName.Length > 0 ? nativeName : operatorObservedRoomName;
            context["roomNameComparison"] = expectedName.Length == 0 || comparisonName.Length == 0 ? "unknown" : expectedName == comparisonName ? "matches" : "mismatch";
            context["roomNameComparisonSource"] = nativeName.Length > 0 ? "native_server_info" : "operator_transcription";
            CaptureJournal::Append("room_context", context);
            CaptureJournal::Flush();
            currentServer = login;
            currentMap = "";
            lastSequence = -1;
            missingSince = 0;
            missingLoginSince = 0;
            missingMapSince = 0;
            lastRaceClockSnapshot = "";
            lastRaceClockAt = 0;
            lastRaceClockRound = -1;
            lastRoomIdentitySnapshot = "";
            raceContextRoundIndex = -1;
            previousRoundNumber = -1;
            feedMissing = false;
            truncatedFeed = false;
            ResetPlayers();
            observedSpectatorAccounts.DeleteAll();
            finishSignatures.DeleteAll();
            explicitFinishSignals.DeleteAll();
            previousRaceSignal = -123;
            previousRulesStart = -123;
            previousTeamMap = "";
            haveTeamSignal = false;
            lastReportedOrder = "";
            finishObservations = 0;
            speedAdapterFailed = false;
            optionalAdapterFailures.DeleteAll();
            mapOccurrence = 0;
            nextPoll = 0;
            pollCount = 0;
            mapIdentityMissing = false;
            armed = true;
            status = "Armed; awaiting gameplay observations";
            return true;
        } catch {
            armed = false;
            status = CaptureJournal::sessionId.Length > 0
                ? "Recording setup interrupted; retry stop and save"
                : "Recording setup failed; no capture started";
            return false;
        }
    }

    // Native network metadata is advisory. The prior debug declaration probe
    // did not establish a stable room ID and is not required for recording.
    void ObserveRoomIdentity() {
        if (currentServer.Length == 0) return;
        auto observation = RaceEvents::Context();
        observation["source"] = "native_server_info";
        observation["serverLogin"] = currentServer;
        string roomName = ObservedServerName();
        if (roomName.Length > 0) observation["serverName"] = roomName;
        else observation["serverName"] = Json::Value();
        observation["clubId"] = Json::Value();
        observation["stableRoomId"] = Json::Value();
        // Do not emit identical room metadata on every polling tick.
        string signature = currentServer + "|" + roomName;
        if (signature == lastRoomIdentitySnapshot) return;
        CaptureJournal::Append("room_identity_observation", observation);
        lastRoomIdentitySnapshot = signature;
    }

    // Elimination is a reported signal, not evidence of a DNF. Capture a
    // terminal change immediately so a crash cannot erase that observation.
    void ObserveElimination(const string &in identityKey, const MLFeed::PlayerCpInfo_V4@ player) {
        if (!player.Eliminated || RaceEvents::roundIndex < 0) return;
        string attempt = tostring(player.StartTime) + ":" + tostring(player.SpawnIndex);
        string observedAttempt;
        if (!roundAttempts.Get(identityKey, observedAttempt) || observedAttempt != attempt) return;
        string priorAttempt;
        if (eliminationSignals.Get(identityKey, priorAttempt) && priorAttempt == attempt) return;
        auto observation = RaceEvents::Context();
        observation["identityKey"] = identityKey;
        observation["raceStartTime"] = player.StartTime;
        observation["spawnIndex"] = player.SpawnIndex;
        observation["reportedEliminated"] = true;
        observation["reportedFinished"] = player.IsFinished;
        observation["roundPoints"] = player.RoundPoints;
        observation["totalPoints"] = player.Points;
        observation["dnf"] = Json::Value();
        observation["source"] = "mlfeed_elimination_signal";
        CaptureJournal::Append("elimination_observation", observation);
        eliminationSignals.Set(identityKey, attempt);
    }

    // A terminal waypoint observation is current-run evidence, never the map best.
    // Retain deduplication across UI round transitions and player disappearance.
    void ObserveFinish(const string &in mapUid, const string &in identityKey,
        const MLFeed::PlayerCpInfo_V4@ feedPlayer, uint requiredWaypoints, int phase, Json::Value@ checkpointTimes) {
        string attempt = tostring(feedPlayer.StartTime) + ":" + tostring(feedPlayer.SpawnIndex);
        string priorAttempt;
        bool knownAttempt = roundAttempts.Get(identityKey, priorAttempt) && priorAttempt == attempt;
        if (RaceEvents::active && feedPlayer.PlayerIsRacing && !feedPlayer.IsFinished && !feedPlayer.Eliminated) {
            roundAttempts.Set(identityKey, attempt);
        }
        bool explicitFinish = feedPlayer.IsFinished && feedPlayer.FinishTime > 0;
        int terminalTime = -1;
        string source = "mlfeed_explicit_finish";
        if (explicitFinish) terminalTime = feedPlayer.FinishTime;
        else {
            // Retain conservative waypoint evidence if explicit finish is not yet visible.
            if (feedPlayer.Eliminated || requiredWaypoints == 0 || requiredWaypoints >= MaxCheckpointObservations || feedPlayer.CpCount < 0 ||
                uint(feedPlayer.CpCount) != requiredWaypoints || checkpointTimes.Length <= requiredWaypoints || feedPlayer.LastCpTime <= 0) return;
            terminalTime = int(checkpointTimes[requiredWaypoints]);
            if (terminalTime <= 0 || terminalTime != feedPlayer.LastCpTime) return;
            source = "mlfeed_current_run_terminal_waypoint";
        }
        // Prefer login when available: a delayed account-ID resolution must not duplicate this finish.
        string stableIdentity = feedPlayer.Login.Length > 0 ? "login:" + feedPlayer.Login : identityKey;
        string signature = tostring(mapOccurrence) + "|" + mapUid + "|" + stableIdentity + "|" + attempt + "|" + tostring(terminalTime);
        string existingEvidence;
        if (finishSignatures.Get(signature, existingEvidence)) {
            if (explicitFinish && !explicitFinishSignals.Exists(signature)) {
                auto confirmation = RaceEvents::Context();
                confirmation["identityKey"] = identityKey;
                confirmation["finishEvidenceId"] = existingEvidence;
                confirmation["finishTimeMs"] = terminalTime;
                confirmation["source"] = "mlfeed_explicit_finish";
                CaptureJournal::Append("finish_confirmation", confirmation);
                explicitFinishSignals.Set(signature, true);
            }
            return;
        }
        auto finishObservation = RaceEvents::Context();
        finishObservation["identityKey"] = identityKey;
        if (feedPlayer.WebServicesUserId.Length > 0) finishObservation["accountId"] = feedPlayer.WebServicesUserId;
        else finishObservation["accountId"] = Json::Value();
        finishObservation["login"] = feedPlayer.Login;
        finishObservation["displayName"] = feedPlayer.Name;
        finishObservation["teamNumber"] = feedPlayer.TeamNum;
        finishObservation["raceStartTime"] = feedPlayer.StartTime;
        finishObservation["spawnIndex"] = feedPlayer.SpawnIndex;
        finishObservation["finishTimeMs"] = terminalTime;
        finishObservation["finishPosition"] = Json::Value();
        finishObservation["checkpointTimes"] = checkpointTimes;
        finishObservation["checkpointCount"] = feedPlayer.CpCount;
        finishObservation["waypointsToFinish"] = requiredWaypoints;
        finishObservation["respawnRequests"] = feedPlayer.NbRespawnsRequested;
        finishObservation["roundPoints"] = feedPlayer.RoundPoints;
        finishObservation["totalPoints"] = feedPlayer.Points;
        finishObservation["phase"] = phase;
        finishObservation["source"] = source;
        finishObservation["explicitFinish"] = explicitFinish;
        finishObservation["reportedRaceRank"] = int(feedPlayer.RaceRank);
        finishObservation["reportedRespawnRank"] = int(feedPlayer.RaceRespawnRank);
        finishObservation["feedLatencyEstimateMs"] = feedPlayer.latencyEstimate;
        finishObservation["feedGameTime"] = MLFeed::GameTime;
        finishObservation["currentLap"] = feedPlayer.CurrentLap;
        finishObservation["attemptObservedInRound"] = knownAttempt;
        finishObservation["roundAssociation"] = knownAttempt && RaceEvents::roundIndex >= 0 ? "observed_attempt" : "uncertain";
        finishObservation["finishEvidenceId"] = tostring(CaptureJournal::nextSequence);
        string evidenceId = tostring(CaptureJournal::nextSequence);
        // Append and synchronously checkpoint before processing another player.
        CaptureJournal::Append("finish_observation", finishObservation);
        finishSignatures.Set(signature, evidenceId);
        if (explicitFinish) explicitFinishSignals.Set(signature, true);
        finishByIdentity.Set(identityKey, evidenceId);
        finishAttempts.Set(identityKey, attempt);
        lastFinishScores.Set(identityKey, tostring(feedPlayer.RoundPoints) + ":" + tostring(feedPlayer.Points) + ":" + tostring(feedPlayer.TeamNum));
        finishObservations++;
    }

    void ObserveFinishScore(const string &in identityKey, const MLFeed::PlayerCpInfo_V4@ feedPlayer) {
        string evidenceId;
        if (!finishByIdentity.Get(identityKey, evidenceId)) return;
        string attempt;
        if (!finishAttempts.Get(identityKey, attempt) || attempt != tostring(feedPlayer.StartTime) + ":" + tostring(feedPlayer.SpawnIndex)) return;
        string score = tostring(feedPlayer.RoundPoints) + ":" + tostring(feedPlayer.Points) + ":" + tostring(feedPlayer.TeamNum);
        string previousScore;
        if (lastFinishScores.Get(identityKey, previousScore) && previousScore == score) return;
        auto scoreObservation = RaceEvents::Context();
        scoreObservation["identityKey"] = identityKey;
        scoreObservation["finishEvidenceId"] = evidenceId;
        scoreObservation["roundPoints"] = feedPlayer.RoundPoints;
        scoreObservation["totalPoints"] = feedPlayer.Points;
        scoreObservation["teamNumber"] = feedPlayer.TeamNum;
        scoreObservation["source"] = "mlfeed_score_observed_after_finish";
        CaptureJournal::Append("finish_score_observation", scoreObservation);
        lastFinishScores.Set(identityKey, score);
    }

    Json::Value@ CopyIntObservations(const array<int>@ values) {
        auto observations = Json::Array();
        if (values !is null) {
            for (uint i = 0; i < values.Length && i < MaxCheckpointObservations; i++) observations.Add(values[i]);
        }
        return observations;
    }

    // MLFeed's own source reads CSmScriptPlayer.RequestsSpectate. Read the
    // native property when present so a missing handle cannot be mistaken for false.
    void AttachSpectateRequest(Json::Value@ playerSnapshot, const string &in identityKey, const MLFeed::PlayerCpInfo_V4@ feedPlayer) {
        uint64 lastSampleAt = 0;
        string spectateRequest = "unknown";
        bool known = spectateRequestSampleAt.Get(identityKey, lastSampleAt);
        if (!known || Time::Now - lastSampleAt >= SpectateRequestIntervalMs) {
            try {
                auto player = feedPlayer.FindCSmPlayer();
                if (player !is null && player.ScriptAPI !is null) {
                    auto script = cast<CSmScriptPlayer>(player.ScriptAPI);
                    if (script !is null) spectateRequest = script.RequestsSpectate ? "yes" : "no";
                }
            } catch {
                // Optional native role lookup failed; unknown must remain distinct from no.
                spectateRequest = "unknown";
            }
            spectateRequests.Set(identityKey, spectateRequest);
            spectateRequestSampleAt.Set(identityKey, Time::Now);
        } else {
            spectateRequests.Get(identityKey, spectateRequest);
        }
        if (spectateRequest == "unknown") playerSnapshot["requestsSpectate"] = Json::Value();
        else playerSnapshot["requestsSpectate"] = spectateRequest == "yes";
        playerSnapshot["spectateRequestSource"] = spectateRequest == "unknown" ? "unavailable" : "native_script_player";
        // A request is not proof that a player was a spectator for the entire round.
        playerSnapshot["spectatorStatus"] = Json::Value();
    }

    bool ObserveRoleSignals(Json::Value@ snapshot, const string &in identityKey,
        const string &in accountId, const MLFeed::PlayerCpInfo_V4@ player) {
        if (RaceEvents::active && player.PlayerIsRacing && !player.IsFinished && !player.Eliminated) roundParticipants.Set(identityKey, true);
        if (roundParticipants.Exists(identityKey)) {
            snapshot["participantEvidence"] = "race_activity_observed_in_segment";
        } else if (player.IsFinished || player.CpCount > 0) {
            snapshot["participantEvidence"] = "progress_or_finish_signal_unassociated";
        } else {
            snapshot["participantEvidence"] = "unconfirmed";
        }
        // No negative inference: the race feed does not establish a complete spectator roster.
        auto roleObservation = Json::Object();
        roleObservation["identityKey"] = identityKey;
        roleObservation["accountId"] = snapshot["accountId"];
        roleObservation["login"] = player.Login;
        roleObservation["teamNumber"] = player.TeamNum;
        roleObservation["racingSignal"] = player.PlayerIsRacing;
        roleObservation["finishedSignal"] = player.IsFinished;
        roleObservation["eliminatedSignal"] = player.Eliminated;
        roleObservation["participationObservedInSegment"] = roundParticipants.Exists(identityKey);
        AttachSpectateRequest(roleObservation, identityKey, player);
        string spectateRequest;
        spectateRequests.Get(identityKey, spectateRequest);
        // Positive native request plus no competing race evidence. A request is
        // observational, not proof of a complete spectator roster or actual role.
        // Unknown identities/status and any race evidence retain normal capture.
        if (InstanceValidation::ValidIdentifier(accountId) && spectateRequest == "yes" &&
            !roundParticipants.Exists(identityKey) && !player.PlayerIsRacing && !player.IsSpawned &&
            !player.IsFinished && !player.Eliminated && player.CpCount == 0 &&
            player.NbRespawnsRequested == 0 && player.RoundPoints == 0 && player.Points == 0 &&
            !roundAttempts.Exists(identityKey) && !finishByIdentity.Exists(identityKey)) {
            if (!observedSpectatorAccounts.Exists(accountId)) {
                auto spectator = RaceEvents::Context();
                spectator["accountId"] = accountId;
                spectator["login"] = player.Login;
                spectator["displayName"] = player.Name;
                spectator["source"] = "native_spectate_request_without_race_evidence";
                spectator["requestsSpectate"] = true;
                spectator["spectatorStatus"] = Json::Value();
                CaptureJournal::Append("spectator_observation", spectator);
                observedSpectatorAccounts.Set(accountId, true);
            }
            rosterObservations.Delete(identityKey);
            // Do not erase or suppress an earlier racer observation. Only skip
            // repetitive telemetry for the presently non-racing requester.
            if (!presentPlayers.Exists(identityKey)) return false;
        }
        rosterObservations.Set(identityKey, Json::Write(roleObservation));
        return true;
    }

    void ObserveWaypointsAndRespawns(const string &in identityKey, const MLFeed::PlayerCpInfo_V4@ player) {
        string attempt = tostring(player.StartTime) + ":" + tostring(player.SpawnIndex);
        // Sample all available participating cars, including remote cars. Never delay finish persistence.
        uint priorRespawnCount;
        if (speedRespawnCounts.Get(identityKey, priorRespawnCount) && priorRespawnCount != player.NbRespawnsRequested) CheckpointSpeed::Forget(identityKey);
        speedRespawnCounts.Set(identityKey, player.NbRespawnsRequested);
        if (!speedAdapterFailed) {
            try {
                CheckpointSpeed::Observe(identityKey, attempt, player);
            } catch {
                speedAdapterFailed = true;
                LogState("checkpoint_speed_unavailable", "speed_adapter_failed");
                CheckpointSpeed::Reset();
            }
        }
        string waypointSignature = attempt + ":" + tostring(player.CpCount) + ":" + tostring(player.LastCpTime);
        string lastSignature;
        bool hadSignature = lastWaypointSignatures.Get(identityKey, lastSignature);
        if (RaceEvents::active && player.CpCount > 0 && player.LastCpTime >= 0 && (!hadSignature || lastSignature != waypointSignature)) {
            auto sample = RaceEvents::Context();
            sample["identityKey"] = identityKey;
            sample["raceStartTime"] = player.StartTime;
            sample["spawnIndex"] = player.SpawnIndex;
            sample["checkpointCount"] = player.CpCount;
            sample["checkpointTimeMs"] = player.LastCpTime;
            sample["initialObservation"] = !hadSignature;
            sample["feedLatencyEstimateMs"] = player.latencyEstimate;
            sample["feedGameTime"] = MLFeed::GameTime;
            CheckpointSpeed::Attach(sample, identityKey, attempt, player.LastCpTime, player.IsLocalPlayer);
            CaptureJournal::Append("checkpoint_observation", sample);
        }
        string respawnSignature = attempt + ":" + tostring(player.NbRespawnsRequested) + ":" + tostring(player.LastRespawnRaceTime);
        string lastRespawn;
        if (player.NbRespawnsRequested > 0 && (!lastRespawnSignatures.Get(identityKey, lastRespawn) || lastRespawn != respawnSignature)) {
            auto respawn = RaceEvents::Context();
            respawn["identityKey"] = identityKey;
            respawn["raceStartTime"] = player.StartTime;
            respawn["spawnIndex"] = player.SpawnIndex;
            respawn["respawnRequests"] = player.NbRespawnsRequested;
            respawn["lastRespawnCheckpoint"] = player.LastRespawnCheckpoint;
            respawn["lastRespawnRaceTimeMs"] = player.LastRespawnRaceTime;
            respawn["respawnTimesMs"] = CopyIntObservations(player.RespawnTimes);
            respawn["respawnsByCheckpoint"] = CopyIntObservations(player.NbRespawnsByCp);
            respawn["respawnLossByCheckpointMs"] = CopyIntObservations(player.TimeLostToRespawnByCp);
            CaptureJournal::Append("respawn_observation", respawn);
        }
        lastRespawnSignatures.Set(identityKey, respawnSignature);
        lastWaypointSignatures.Set(identityKey, waypointSignature);
    }

    void ObservePlayer(const string &in mapUid, const string &in identityKey,
        const string &in accountId, const MLFeed::PlayerCpInfo_V4@ player,
        uint waypointsToFinish, int phase, bool boundary) {
        auto snapshot = RaceEvents::Context();
        if (accountId.Length > 0) snapshot["accountId"] = accountId;
        else snapshot["accountId"] = Json::Value();
        snapshot["login"] = player.Login;
        snapshot["displayName"] = player.Name;
        snapshot["identityKey"] = identityKey;
        snapshot["localPlayer"] = player.IsLocalPlayer;
        snapshot["currentLap"] = player.CurrentLap;
        snapshot["spawnStatus"] = int(player.SpawnStatus);
        // Being unspawned is not sufficient to classify a spectator or DNF.
        snapshot["spectatorStatus"] = Json::Value();
        if (!ObserveRoleSignals(snapshot, identityKey, accountId, player)) return;
        snapshot["playerIsRacing"] = player.PlayerIsRacing;
        snapshot["reportedFinished"] = player.IsFinished;
        snapshot["reportedEliminated"] = player.Eliminated;
        if (player.IsFinished && player.FinishTime > 0) snapshot["reportedFinishTimeMs"] = player.FinishTime;
        else snapshot["reportedFinishTimeMs"] = Json::Value();
        snapshot["reportedRaceRank"] = int(player.RaceRank);
        snapshot["reportedRespawnRank"] = int(player.RaceRespawnRank);
        snapshot["totalRespawnLossMs"] = int(player.TimeLostToRespawns);
        snapshot["teamNumber"] = player.TeamNum;
        snapshot["spawned"] = player.IsSpawned;
        snapshot["spawnIndex"] = player.SpawnIndex;
        snapshot["raceStartTime"] = player.StartTime;
        snapshot["checkpointCount"] = player.CpCount;
        snapshot["lastCheckpointTimeMs"] = player.LastCpTime;
        snapshot["waypointsToFinish"] = waypointsToFinish;
        snapshot["respawnRequests"] = player.NbRespawnsRequested;
        snapshot["lastRespawnCheckpoint"] = player.LastRespawnCheckpoint;
        snapshot["lastRespawnRaceTimeMs"] = player.LastRespawnRaceTime;
        snapshot["roundPoints"] = player.RoundPoints;
        snapshot["totalPoints"] = player.Points;
        snapshot["bestTimeMs"] = player.BestTime;
        auto checkpointTimes = Json::Array();
        if (player.CpTimes !is null) {
            uint timeCount = player.CpTimes.Length < MaxCheckpointObservations ? player.CpTimes.Length : MaxCheckpointObservations;
            for (uint j = 0; j < timeCount; j++) checkpointTimes.Add(player.CpTimes[j]);
            snapshot["checkpointTimesTruncated"] = player.CpTimes.Length > timeCount;
        }
        snapshot["checkpointTimes"] = checkpointTimes;
        snapshot["respawnTimesMs"] = CopyIntObservations(player.RespawnTimes);
        snapshot["respawnsByCheckpoint"] = CopyIntObservations(player.NbRespawnsByCp);
        snapshot["respawnLossByCheckpointMs"] = CopyIntObservations(player.TimeLostToRespawnByCp);
        // Capture the finish before any optional telemetry lookup or general snapshot.
        ObserveFinish(mapUid, identityKey, player, waypointsToFinish, phase, checkpointTimes);
        ObserveFinishScore(identityKey, player);
        ObserveElimination(identityKey, player);
        snapshot["checkpointSpeedKph"] = Json::Value();
        snapshot["speedProvenance"] = "unavailable";
        // A complete waypoint history is a candidate finish, not authoritative placement.
        snapshot["finishCandidate"] = waypointsToFinish > 0 && player.CpCount >= int(waypointsToFinish) && checkpointTimes.Length > 0;
        snapshot["finishPosition"] = Json::Value();
        snapshot["phase"] = phase;
        // The theoretical clock advances continuously, including after finish.
        // Compare material state, but preserve the clock in every emitted observation.
        string serialized = Json::Write(snapshot);
        string previous;
        uint64 previousAt = 0;
        uint64 now = Time::Now;
        bool knownSnapshot = lastPlayerSnapshots.Get(identityKey, previous);
        bool knownTimestamp = lastPlayerSnapshotAt.Get(identityKey, previousAt);
        if (!knownSnapshot || previous != serialized || boundary || !presentPlayers.Exists(identityKey) ||
            !knownTimestamp || now - previousAt >= PlayerHeartbeatMs) {
            snapshot["theoreticalRaceTimeMs"] = player.TheoreticalRaceTime;
            CaptureJournal::Append("player_observation", snapshot);
            lastPlayerSnapshots.Set(identityKey, serialized);
            lastPlayerSnapshotAt.Set(identityKey, now);
        }
        presentPlayers.Set(identityKey, true);
        ObserveWaypointsAndRespawns(identityKey, player);
    }

    void ObservePlayers(const string &in mapUid, int phase, bool boundary) {
        auto feed = MLFeed::GetRaceData_V4();
        if (feed is null || feed.Map != mapUid || feed.SortedPlayers_Race_Respawns is null) {
            if (!feedMissing) LogState("feed_unavailable", "missing_or_different_map");
            feedMissing = true;
            return;
        }
        if (feedMissing) LogState("feed_resumed", "matching_map");
        feedMissing = false;
        dictionary seen;
        auto feedPlayers = feed.SortedPlayers_Race_Respawns;
        uint count = feedPlayers.Length < maxObservedPlayers ? feedPlayers.Length : maxObservedPlayers;
        if (feedPlayers.Length > count && !truncatedFeed) LogState("feed_truncated", "player_limit");
        if (feedPlayers.Length <= count && truncatedFeed) LogState("feed_resumed_full_roster", "player_limit_no_longer_exceeded");
        truncatedFeed = feedPlayers.Length > count;
        for (uint i = 0; i < count; i++) {
            auto feedPlayer = cast<const MLFeed::PlayerCpInfo_V4>(feedPlayers[i]);
            if (feedPlayer is null) continue;
            string accountId = feedPlayer.WebServicesUserId;
            // Never merge unidentified players by display name.
            string identityKey = feedPlayer.Login.Length > 0 ? "login:" + feedPlayer.Login : accountId.Length > 0 ? "account:" + accountId : "";
            if (identityKey.Length == 0) {
                if (boundary) LogState("identity_unavailable", "feed_player_missing_account_and_login");
                continue;
            }
            if (seen.Exists(identityKey)) {
                if (boundary) LogState("identity_ambiguous", "duplicate_feed_identity");
                continue;
            }
            seen.Set(identityKey, true);
            ObservePlayer(mapUid, identityKey, accountId, feedPlayer, feed.CPsToFinish, phase, boundary);
        }
        // Absence in this feed is an observation, not a confirmed disconnect or DNF.
        if (feedPlayers.Length <= count) {
            auto keys = presentPlayers.GetKeys();
            for (uint i = 0; i < keys.Length; i++) {
                if (seen.Exists(keys[i])) continue;
                auto missingPlayerObservation = RaceEvents::Context();
                missingPlayerObservation["identityKey"] = keys[i];
                missingPlayerObservation["reason"] = "not_in_current_feed";
                string finishId;
                if (finishByIdentity.Get(keys[i], finishId)) missingPlayerObservation["lastFinishEvidenceId"] = finishId;
                CaptureJournal::Append("player_not_observed", missingPlayerObservation);
                presentPlayers.Delete(keys[i]);
                lastPlayerSnapshotAt.Delete(keys[i]);
                rosterObservations.Delete(keys[i]);
                spectateRequests.Delete(keys[i]);
                spectateRequestSampleAt.Delete(keys[i]);
                lastWaypointSignatures.Delete(keys[i]);
                CheckpointSpeed::Forget(keys[i]);
                speedRespawnCounts.Delete(keys[i]);
            }
        }
    }

    void ObserveRoster(bool boundary) {
        if (feedMissing || (!boundary && Time::Now - lastRosterObservationAt < RosterSampleIntervalMs)) return;
        lastRosterObservationAt = Time::Now;
        auto keys = rosterObservations.GetKeys();
        keys.SortAsc();
        auto members = Json::Array();
        for (uint i = 0; i < keys.Length; i++) {
            string serializedPlayer;
            if (rosterObservations.Get(keys[i], serializedPlayer)) members.Add(Json::Parse(serializedPlayer));
        }
        auto rosterObservation = RaceEvents::Context();
        rosterObservation["source"] = "mlfeed_race_observed_roster";
        rosterObservation["observedPlayers"] = members;
        rosterObservation["rosterComplete"] = false;
        rosterObservation["spectatorListAvailable"] = false;
        rosterObservation["truncated"] = truncatedFeed;
        rosterObservation["positiveParticipantCount"] = roundParticipants.GetSize();
        string serialized = Json::Write(rosterObservation);
        if (serialized != lastRosterSnapshot || boundary) {
            CaptureJournal::Append("roster_observation", rosterObservation);
            lastRosterSnapshot = serialized;
        }
    }

    // Keep source counters alongside UI lifecycle. Both may be delayed or reset.
    // Only a corroborated change in race counter AND rules clock splits a still-playing segment.
    void ObserveRaceBoundary(const string &in mapUid, bool playing) {
        try {
            auto feed = MLFeed::GetRaceData_V4();
            auto teams = MLFeed::GetTeamsMMData_V1();
            if (feed is null || feed.Map != mapUid) return;
            if (teams is null) {
                auto clock = RaceEvents::Context();
                clock["source"] = "mlfeed_race_clock_only";
                clock["rulesStartTimeMs"] = int(feed.Rules_StartTime);
                clock["rulesEndTimeMs"] = int(feed.Rules_EndTime);
                clock["warmupSignal"] = Json::Value();
                clock["competitionModeValidated"] = false;
                string signature = Json::Write(clock);
                bool newRound = lastRaceClockRound != RaceEvents::roundIndex;
                if (signature != lastRaceClockSnapshot &&
                    (newRound || lastRaceClockAt == 0 || Time::Now - lastRaceClockAt >= ClockSampleIntervalMs)) {
                    CaptureJournal::Append("race_context_observation", clock);
                    lastRaceClockSnapshot = signature;
                    lastRaceClockAt = Time::Now;
                    lastRaceClockRound = RaceEvents::roundIndex;
                }
                // A clock change without the corroborating counter cannot
                // establish a round boundary or a scoring/warmup decision.
                return;
            }
            lastRaceClockSnapshot = "";
            int signal = teams.StartNewRace;
            int rules = int(feed.Rules_StartTime);
            bool warmup = teams.WarmUpIsActive;
            bool newMap = previousTeamMap != mapUid;
            int roundNumber = teams.RoundNumber;
            bool changed = !haveTeamSignal || newMap || signal != previousRaceSignal ||
                rules != previousRulesStart || warmup != lastWarmupSignal ||
                roundNumber != previousRoundNumber || raceContextRoundIndex != RaceEvents::roundIndex;
            if (!changed) return;
            bool nextRace = haveTeamSignal && !newMap && signal > 0 && signal != previousRaceSignal &&
                rules > 0 && rules != previousRulesStart;
            if (nextRace && RaceEvents::active && playing && raceContextRoundIndex == RaceEvents::roundIndex) {
                RaceEvents::EndRound("new_feed_race_and_rules_clock", true);
                ResetPlayers();
                RaceEvents::BeginRound(mapUid, true);
            }
            auto raceContext = RaceEvents::Context();
            raceContext["source"] = "mlfeed_race_and_teams_counters";
            raceContext["startNewRace"] = signal;
            raceContext["rulesStartTimeMs"] = rules;
            raceContext["rulesEndTimeMs"] = int(feed.Rules_EndTime);
            raceContext["roundNumber"] = roundNumber;
            raceContext["warmupSignal"] = warmup;
            raceContext["competitionModeValidated"] = false;
            raceContext["corroboratedTransition"] = nextRace;
            CaptureJournal::Append("race_context_observation", raceContext);
            previousTeamMap = mapUid;
            previousRaceSignal = signal;
            previousRulesStart = rules;
            lastWarmupSignal = warmup;
            haveTeamSignal = true;
            raceContextRoundIndex = RaceEvents::roundIndex;
            previousRoundNumber = roundNumber;
        } catch {
            ReportOptionalAdapterFailure("race_boundary_context");
        }
    }

    // Matchmaking feed is supplemental: its semantics in Competition Tool rooms are unverified.
    void ObserveTeamContext() {
        try {
            auto teams = MLFeed::GetTeamsMMData_V1();
            if (teams is null) return;
            auto teamContext = RaceEvents::Context();
            teamContext["source"] = "mlfeed_teams_mm_v1";
            teamContext["competitionModeValidated"] = false;
            teamContext["warmupSignal"] = teams.WarmUpIsActive;
            teamContext["roundNumber"] = teams.RoundNumber;
            teamContext["startNewRace"] = teams.StartNewRace;
            teamContext["roundWinningClan"] = teams.RoundWinningClan;
            teamContext["rankingMode"] = teams.RankingMode;
            teamContext["pointsLimit"] = teams.PointsLimit;
            teamContext["playersFinishedUpdate"] = teams.PlayerFinishedRaceUpdate;
            teamContext["teamsUnbalanced"] = teams.TeamsUnbalanced;
            auto scores = Json::Array();
            if (teams.ClanScores !is null) {
                for (uint i = 0; i < teams.ClanScores.Length && i < MaxClanScores; i++) scores.Add(teams.ClanScores[i]);
            }
            teamContext["clanScores"] = scores;
            auto finishOrder = Json::Array();
            if (teams.PlayersFinishedLogins !is null) {
                for (uint i = 0; i < teams.PlayersFinishedLogins.Length && i < maxObservedPlayers; i++) finishOrder.Add(teams.PlayersFinishedLogins[i]);
            }
            teamContext["reportedFinishOrder"] = finishOrder;
            teamContext["reportedFinishOrderAvailable"] = teams.PlayersFinishedLogins !is null;
            teamContext["reportedFinishOrderTruncated"] = teams.PlayersFinishedLogins !is null &&
                teams.PlayersFinishedLogins.Length > maxObservedPlayers;
            teamContext["pointsRepartition"] = CopyIntObservations(teams.PointsRepartition);
            // Associate order by login only. Never derive a position from poll ordering.
            string order = tostring(teams.StartNewRace) + ":" + Json::Write(finishOrder);
            if (order != lastReportedOrder && finishOrder.Length > 0) {
                auto placement = RaceEvents::Context();
                placement["source"] = "mlfeed_reported_finish_order";
                placement["startNewRace"] = teams.StartNewRace;
                placement["warmupSignal"] = teams.WarmUpIsActive;
                placement["reportedFinishOrder"] = finishOrder;
                placement["reportedFinishOrderTruncated"] = teamContext["reportedFinishOrderTruncated"];
                placement["competitionModeValidated"] = false;
                CaptureJournal::Append("finish_order_observation", placement);
                lastReportedOrder = order;
            }
            string serialized = Json::Write(teamContext);
            if (serialized != lastTeamSnapshot) {
                CaptureJournal::Append("team_context_observation", teamContext);
                // Context transitions may contain scoring information no longer present on rollover.
                CaptureJournal::Flush();
                lastTeamSnapshot = serialized;
            }
        } catch {
            // Optional context must never stop or replace current-run finish capture.
            ReportOptionalAdapterFailure("team_context");
        }
    }

    void Poll() {
        if (!armed) return;
        if (!ZR_Enabled) {
            Stop("capture_disabled");
            return;
        }
        if (Time::Now < nextPoll) return;
        nextPoll = Time::Now + PollIntervalMs;
        pollCount++;
        auto playground = cast<CSmArenaClient>(GetApp().CurrentPlayground);
        string login = ObservedServerLogin();
        if (login.Length > 0 && login != currentServer) {
            Stop("observed_server_changed");
            return;
        }
        if (login.Length == 0) {
            if (missingLoginSince == 0) missingLoginSince = Time::Now;
        } else {
            missingLoginSince = 0;
        }
        if (playground is null || playground.Map is null || playground.GameTerminals.Length == 0 || login.Length == 0) {
            if (missingSince == 0) {
                missingSince = Time::Now;
                LogState("observation_gap", "playground_or_room_unavailable");
                RaceEvents::EndRound("observation_gap", true);
                ResetPlayers();
                lastSequence = -1;
            }
            // A map-loading gap is normal; preserve the session while the server identity is stable.
            // If the login disappears, allow up to 60s for recovery before finalizing.
            if (missingLoginSince > 0 && Time::Now - missingLoginSince >= MissingLoginTimeoutMs) {
                Stop("server_login_unavailable_timeout");
            } else if (Time::Now - missingSince >= MapLoadingTimeoutMs) {
                Stop("playground_unavailable_timeout");
            }
            return;
        }
        if (missingSince != 0) {
            LogState("observation_resumed", "playground_available");
            missingSince = 0;
        }
        // PROD uses the canonical MapInfo.MapUid, which matches the race-feed map key.
        auto app = cast<CTrackMania>(GetApp());
        string mapUid = "";
        if (app !is null && app.RootMap !is null && app.RootMap.MapInfo !is null)
            mapUid = app.RootMap.MapInfo.MapUid;
        // The canonical object may exist before its UID is populated.
        if (mapUid.Length == 0) mapUid = playground.Map.IdName;
        if (mapUid.Length == 0) {
            if (!mapIdentityMissing) {
                LogState("observation_gap", "map_identity_unavailable");
                RaceEvents::EndRound("map_identity_unavailable", true);
                ResetPlayers();
                lastSequence = -1;
                mapIdentityMissing = true;
                missingMapSince = Time::Now;
            }
            if (Time::Now - missingMapSince >= MapLoadingTimeoutMs) {
                Stop("map_identity_unavailable_timeout");
                return;
            }
            status = "Capture waiting - map identity unavailable";
            return;
        }
        if (mapIdentityMissing) {
            LogState("observation_resumed", "map_identity_available");
            mapIdentityMissing = false;
            missingMapSince = 0;
        }
        ObserveRoomIdentity();
        auto uiSequence = playground.GameTerminals[0].UISequence_Current;
        int phase = int(uiSequence);
        if (mapUid != currentMap) {
            RaceEvents::EndRound("map_changed", true);
            currentMap = mapUid;
            mapOccurrence++;
            RaceEvents::mapUid = mapUid;
            ResetPlayers();
            lastSequence = -1;
            LogState("map_observed", "map_identity_changed");
        }
        bool transition = phase != lastSequence;
        bool playing = uiSequence == CGamePlaygroundUIConfig::EUISequence::Playing;
        bool endRound = uiSequence == CGamePlaygroundUIConfig::EUISequence::EndRound;
        bool podium = uiSequence == CGamePlaygroundUIConfig::EUISequence::Podium;
        if (playing && !RaceEvents::active) {
            RaceEvents::BeginRound(mapUid, lastSequence < 0);
            ResetPlayers();
            transition = true;
        }
        if (transition) {
            auto phaseObservation = RaceEvents::Context();
            phaseObservation["phase"] = phase;
            phaseObservation["playing"] = playing;
            phaseObservation["endRound"] = endRound;
            phaseObservation["podium"] = podium;
            CaptureJournal::Append("ui_phase_observed", phaseObservation);
        }
        ObserveRaceBoundary(mapUid, playing);
        ObservePlayers(mapUid, phase, transition);
        ObserveRoster(transition);
        ObserveTeamContext();
        if (endRound || podium) RaceEvents::EndRound(podium ? "ui_podium" : "ui_end_round", false);
        if (podium && transition) {
            auto podiumObservation = RaceEvents::Context();
            podiumObservation["source"] = "client_ui_and_player_feed";
            podiumObservation["officialPodium"] = Json::Value();
            try {
                auto teams = MLFeed::GetTeamsMMData_V1();
                if (teams !is null) {
                    auto scores = Json::Array();
                    if (teams.ClanScores !is null) for (uint i = 0; i < teams.ClanScores.Length && i < MaxClanScores; i++) scores.Add(teams.ClanScores[i]);
                    podiumObservation["reportedClanScores"] = scores;
                    podiumObservation["reportedWinningClan"] = teams.RoundWinningClan;
                    podiumObservation["reportedRoundNumber"] = teams.RoundNumber;
                    podiumObservation["warmupSignal"] = teams.WarmUpIsActive;
                    podiumObservation["competitionModeValidated"] = false;
                }
            } catch {
                ReportOptionalAdapterFailure("podium_context");
            }
            CaptureJournal::Append("podium", podiumObservation);
        }
        lastSequence = phase;
        status = feedMissing ? "Capturing - multiplayer feed unavailable" : "Capturing read-only observations";
    }

    void Tick() {
        if (!armed) return;
        try { Poll(); }
        catch {
            // An API exception is not a round end or proof that a player disconnected.
            LogState("adapter_error", "capture_poll_failed");
            Stop("adapter_error");
        }
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - Capture", windowOpen)) {
            UI::Text("Recorder environment: " + RecorderBuild::Environment);
            UI::Text(status);
            UI::Text("Server login: " + ObservedServerLogin());
            UI::TextWrapped("Observed room name: " + ObservedServerName());
            UI::TextWrapped("Stable room ID: unverified; server login is advisory evidence.");
            UI::Text("Storage: " + CaptureJournal::status);
            InstanceValidation::Draw();
            if (!armed && CaptureJournal::sessionId.Length == 0) {
                SessionDiscovery::Draw();
                if (RoomContext::discovered && !RoomContext::busy && UI::Button("Use manual capture instead")) {
                    RoomContext::Clear();
                    expectedServerLogin = "";
                    operatorObservedRoomName = "";
                }
                if (UI::Button(sessionMode == "matches" ? "Type: Match" : "Type: Scrim") && !RoomContext::busy) {
                    sessionMode = sessionMode == "matches" ? "scrims" : "matches";
                    RoomContext::Clear();
                }
                string editedLabel = UI::InputText("Session ID / local label", sessionLabel);
                if (!RoomContext::busy && editedLabel != sessionLabel) {
                    sessionLabel = editedLabel;
                    RoomContext::Clear();
                    expectedServerLogin = "";
                    operatorObservedRoomName = "";
                }
                if (RecorderPairing::IsLinked() && !RoomContext::busy && UI::Button("Load backend room context")) startnew(RoomContext::Fetch);
                UI::TextWrapped(RoomContext::status);
                if (RoomContext::Fresh(sessionMode, sessionLabel)) {
                    UI::TextWrapped("Format: " + RoomContext::FormatLabel());
                    string slot = RoomContext::AssignedSlot();
                    if (slot.Length > 0) UI::Text("Assigned FFA slot: " + slot);
                    UI::TextWrapped("Scope: " + (RoomContext::Scope().Length > 0 ? RoomContext::Scope() : "unknown / no frozen plan"));
                    UI::TextWrapped("Room assignment: " + RoomContext::RoomState() + " (not admission authority)");
                    if (RoomContext::RoomName().Length > 0) UI::TextWrapped("Expected room name: " + RoomContext::RoomName());
                    if (RoomContext::ManualRoomNumber().Length > 0) UI::TextWrapped("Scheduled room number: " + RoomContext::ManualRoomNumber());
                }
                operatorObservedRoomName = UI::InputText("Observed room name (optional manual entry)", operatorObservedRoomName);
                string observedName = ObservedServerName();
                if (observedName.Length == 0) observedName = operatorObservedRoomName;
                if (RoomContext::Fresh(sessionMode, sessionLabel) && RoomContext::RoomName().Length > 0 && observedName.Length > 0 &&
                    RoomContext::RoomName() != observedName) UI::TextWrapped("WARNING: observed room name differs from assigned name. Name comparison is advisory.");
                if (RoomContext::Fresh(sessionMode, sessionLabel) && RoomContext::ServerLogin().Length > 0 &&
                    RoomContext::ServerLogin() != ObservedServerLogin()) UI::TextWrapped("WARNING: observed room differs from backend expected server login. Evidence will be retained with mismatch.");
                expectedServerLogin = UI::InputText("Expected server login (optional)", expectedServerLogin);
                UI::Text("Arm only in the intended room. A local label is not a backend session binding.");
                if (RoomContext::discovered &&
                    !RoomContext::Fresh(sessionMode, sessionLabel)) UI::TextWrapped("Selected session needs fresh context; refresh or explicitly choose manual capture.");
                if (!ZR_Enabled) UI::TextWrapped("Enable experimental capture in Zenith Recorder settings to arm.");
                else if (sessionLabel.Length == 0) UI::TextWrapped("A session ID or local label is required to arm manual recording.");
                else if (ObservedServerLogin().Length == 0) UI::TextWrapped("Join an online room before arming.");
                if (ZR_Enabled && !RoomContext::busy && !SessionDiscovery::busy && UI::Button("Arm recording")) Arm();
            }
            if (armed && UI::Button("Stop and save")) Stop("operator_stop");
            if (CaptureJournal::closingRequested && UI::Button("Retry final save")) CaptureJournal::Close();
            if (!armed && !CaptureJournal::closingRequested && CaptureJournal::sessionId.Length > 0 &&
                UI::Button("Retry stop and save")) Stop("operator_stop");
            UI::Text("Capture polls: " + tostring(pollCount));
            UI::Text("Events: " + tostring(CaptureJournal::records.Length));
            UI::Text("Saved: " + tostring(CaptureJournal::persistedCount));
            UI::Text("Latest checkpoint: " + tostring(CaptureJournal::lastSavedBytes) + " bytes");
            UI::TextWrapped("Recording folder: " + RecorderBuild::RecordingsRoot + "/" + CaptureJournal::captureFolder);
            if (CaptureJournal::fileName.Length > 0) {
                UI::TextWrapped("Last saved: " + CaptureJournal::fileName);
                if (UI::Button("Copy saved recording path")) IO::SetClipboard(IO::FromStorageFolder(CaptureJournal::fileName));
            }
            if (CaptureJournal::finalized &&
                currentMap.Length == 0) UI::TextWrapped("WARNING: recording closed without observing a map; do not treat as gameplay evidence.");
            UI::Text("Total checkpoint bytes written: " + tostring(CaptureJournal::totalWrittenBytes));
            if (CaptureJournal::lastSavedBytes >= RecordingDelivery::UploadWarning) UI::TextWrapped("Recording is approaching or exceeds the 5 MiB upload limit. All evidence stays local; no truncation.");
            UI::Text("Finish observations: " + tostring(finishObservations));
            if (CaptureJournal::diskError) UI::TextWrapped("WARNING: Some evidence is not yet saved. Keep the recorder open until disk recovery succeeds.");
            UI::Text("Upload requires separate consent in Recordings.");
        }
        UI::End();
    }
}
