namespace Capture {
    bool windowOpen = false;
    bool running = false;
    string room;
    string roomName;
    string status = "Idle";
    uint64 nextPoll = 0;
    uint64 gapAt = 0;
    uint64 loginAbsentAt = 0;
    uint64 mapAbsentAt = 0;
    uint polls = 0;
    bool mapMissing = false;
    bool roomRecorded = false;
    const uint64 pollMs = 25;
    const uint64 loginTimeoutMs = 60000;
    const uint64 loadingTimeoutMs = 120000;

    string RoomMatch(const string &in expected, const string &in observed) {
        if (expected.Length == 0 || observed.Length == 0) return "unknown";
        return expected == observed ? "matches" : "mismatch";
    }

    void OpenEvents(const string &in trigger, bool bound) {
        string expected = Sessions::ExpectedLogin();
        auto opening = Json::Object();
        opening["observedRoomId"] = room;
        if (expected.Length > 0) opening["expectedRoomId"] = expected;
        else opening["expectedRoomId"] = Json::Value();
        opening["roomComparison"] = RoomMatch(expected, room);
        opening["roomIdentifierType"] = "server_login";
        opening["expectedRoomSource"] = bound ? "backend_assignment" : "operator_entered";
        opening["captureAdapter"] = "mlfeed_v4_poll";
        Journal::Add("session_open", opening);

        auto context = Json::Object();
        context["captureTrigger"] = trigger;
        context["recorderVersion"] = Config::version;
        context["instanceValidation"] = AutoRecord::Evidence(room);
        context["sessionType"] = Sessions::kind;
        context["requestedSessionId"] = Sessions::label;
        context["backendContextAvailable"] = bound;
        if (bound) context["backendContext"] = Sessions::context;
        else context["backendContext"] = Json::Value();
        context["manualExpectedLogin"] = Sessions::manualLogin;
        context["observedServerLogin"] = room;
        context["expectedRoomName"] = Sessions::ExpectedName();
        context["observedRoomName"] = Game::RoomName();
        context["operatorObservedRoomName"] = Sessions::manualRoomName;
        if (bound) context["manualRoomNumber"] = Sessions::context["manualRoomNumber"];
        string name = Game::RoomName();
        context["roomNameComparisonSource"] = name.Length > 0 ? "native_server_info" : "operator_transcription";
        if (name.Length == 0) name = Sessions::manualRoomName;
        context["roomNameComparison"] = RoomMatch(Sessions::ExpectedName(), name);
        Journal::Add("room_context", context, true);
    }

    bool Start(const string &in trigger = "manual") {
        if (!recordEnabled || running || Journal::Active()) return false;
        if (!Game::Ready() || Game::RoomLogin().Length == 0) {
            status = "Join an online room before recording";
            return false;
        }
        if (Sessions::label.Length == 0 || Sessions::label.Length > 120 ||
            Sessions::manualLogin.Length > 120 || Sessions::manualRoomName.Length > 256) {
            status = "Enter a valid session label and optional room details";
            return false;
        }
        bool bound = Sessions::Fresh();
        if (Sessions::selected && !bound) {
            status = "Refresh the session context or choose manual capture";
            return false;
        }
        room = Game::RoomLogin();
        Race::Reset();
        Players::Reset();
        try {
            if (!Journal::Start(Sessions::label, bound ? Sessions::kind : "")) return false;
            OpenEvents(trigger, bound);
        } catch {
            status = "Capture setup failed; inspect local storage";
            return false;
        }
        roomName = "";
        roomRecorded = false;
        nextPoll = 0;
        gapAt = 0;
        loginAbsentAt = 0;
        mapAbsentAt = 0;
        polls = 0;
        mapMissing = false;
        running = true;
        status = "Recording";
        return true;
    }

    void Stop(const string &in reason) {
        running = false;
        if (reason == "operator_stop") AutoRecord::suppressed = true;
        if (!Journal::Active()) return;
        if (!Journal::closing) {
            Race::End(reason, true);
            auto event = Race::Context();
            event["reason"] = reason;
            event["capturePollCount"] = polls;
            event["mapIdentityMissing"] = mapMissing;
            Journal::Add("session_observation_end", event);
        }
        Journal::Close();
        Players::ResetRound();
        status = Journal::closing ? "Final save pending" : "Capture stopped";
    }

    void ObserveRoom() {
        string name = Game::RoomName();
        if (roomRecorded && roomName == name) return;
        roomName = name;
        roomRecorded = true;
        auto event = Race::Context();
        event["source"] = "native_server_info";
        event["serverLogin"] = room;
        event["serverName"] = name;
        Journal::Add("room_identity_observation", event, true);
    }

    void Gap(const string &in reason) {
        Race::Signal("observation_gap", reason);
        Race::End(reason, true);
        Players::ResetRound();
        Race::previousPhase = -1;
    }

    bool Available() {
        string login = Game::RoomLogin();
        if (login.Length > 0 && login != room) {
            Stop("observed_server_changed");
            return false;
        }
        if (login.Length == 0) {
            if (loginAbsentAt == 0) loginAbsentAt = Time::Now;
        } else loginAbsentAt = 0;
        if (!Game::Ready() || login.Length == 0) {
            if (gapAt == 0) {
                gapAt = Time::Now;
                Gap("playground_or_room_unavailable");
            }
            if (loginAbsentAt > 0 && Time::Now - loginAbsentAt >= loginTimeoutMs) Stop("server_login_unavailable_timeout");
            else if (Time::Now - gapAt >= loadingTimeoutMs) Stop("playground_unavailable_timeout");
            return false;
        }
        if (gapAt > 0) {
            Race::Signal("observation_resumed", "playground_available");
            gapAt = 0;
        }
        string map = Game::MapUid();
        if (map.Length == 0) {
            if (!mapMissing) {
                mapMissing = true;
                mapAbsentAt = Time::Now;
                Gap("map_identity_unavailable");
            }
            if (Time::Now - mapAbsentAt >= loadingTimeoutMs) Stop("map_identity_unavailable_timeout");
            return false;
        }
        if (mapMissing) {
            Race::Signal("observation_resumed", "map_identity_available");
            mapMissing = false;
        }
        ObserveRoom();
        if (map != Race::map) Race::MapChanged(map);
        return true;
    }

    void Poll() {
        if (!Available()) return;
        auto playground = Game::Playground();
        auto sequence = playground.GameTerminals[0].UISequence_Current;
        int phase = int(sequence);
        bool playing = sequence == CGamePlaygroundUIConfig::EUISequence::Playing;
        bool endRound = sequence == CGamePlaygroundUIConfig::EUISequence::EndRound;
        bool podium = sequence == CGamePlaygroundUIConfig::EUISequence::Podium;
        bool changed = phase != Race::previousPhase;
        if (playing && !Race::active) {
            Race::Begin(Race::previousPhase < 0);
            changed = true;
        }
        if (changed) {
            auto event = Race::Context();
            event["phase"] = phase;
            event["playing"] = playing;
            event["endRound"] = endRound;
            event["podium"] = podium;
            Journal::Add("ui_phase_observed", event);
        }
        Race::ObserveCounters(playing);
        Players::Poll(phase, changed);
        Players::Roster(changed);
        Race::ObserveTeams();
        if (endRound || podium) Race::End(podium ? "ui_podium" : "ui_end_round", false);
        if (podium && changed) Race::Podium();
        Race::previousPhase = phase;
        status = Players::missing ? "Recording - multiplayer feed unavailable" : "Recording observations";
    }

    void Tick() {
        if (!running) return;
        if (!recordEnabled) {
            Stop("capture_disabled");
            return;
        }
        if (Time::Now < nextPoll) return;
        nextPoll = Time::Now + pollMs;
        polls++;
        try { Poll(); }
        catch {
            Race::Signal("adapter_error", "capture_poll_failed", true);
            Stop("adapter_error");
        }
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - Capture", windowOpen)) {
            UI::Text(Config::environment + " | " + status);
            UI::TextWrapped("Server: " + Game::RoomLogin() + " | " + Game::RoomName());
            UI::TextWrapped("Stable club/room ID unavailable; server login is advisory.");
            AutoRecord::Draw();
            if (!running && !Journal::Active()) {
                Sessions::DrawSelection();
                if (!recordEnabled) UI::Text("Enable recording in settings.");
                else if (Sessions::CanSelect() && !Sessions::pageBusy && UI::Button("Start recording")) Start();
            }
            if (running && UI::Button("Stop and save")) Stop("operator_stop");
            if (!running && Journal::Active() && UI::Button("Retry final save")) Stop("operator_stop");
            UI::Text("Polls: " + tostring(polls) + " | finishes: " + tostring(Players::finishCount));
            UI::Text("Events: " + tostring(Journal::events.Length) + " | saved: " + tostring(Journal::savedCount));
            UI::TextWrapped(Journal::status);
            UI::Text("Checkpoint bytes: " + tostring(Journal::savedBytes) + " | total written: " + tostring(Journal::totalBytes));
            if (Journal::savedPath.Length > 0 && UI::Button("Copy saved recording path")) IO::SetClipboard(Journal::savedPath);
            if (Journal::savedBytes >= Config::uploadWarning) UI::TextWrapped("Near or above 5 MiB upload limit; all evidence retained locally.");
            if (Journal::diskError) UI::TextWrapped("Unsaved evidence in memory; keep the recorder open.");
            if (Journal::finalized && Race::map.Length == 0) UI::TextWrapped("No map observed; not eligible for delivery.");
            UI::Text("Upload requires consent in Recordings.");
        }
        UI::End();
    }
}
