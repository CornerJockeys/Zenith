// Opt-in automatic local capture. This is not room admission or upload consent.
namespace InstanceValidation {
    const string Version = "0.0.13";
    const uint64 ValidationLifetimeMs = 30000;
    const uint64 CheckIntervalMs = 15000;
    const uint64 TickIntervalMs = 500;
    const uint64 VisitAbsenceMs = 60000;
    const uint64 RoomSettleMs = 2000;

    string instanceId = "";
    string status = "Instance not checked";
    string accountState = "unknown";
    string visit = "";
    string checkedRoom = "";
    string checkedAccount = "";
    string checkedDevice = "";
    string checkedOwner = "";

    uint64 visitSince = 0;
    uint64 absentSince = 0;
    uint64 nextCheck = 0;
    uint64 validatedAt = 0;
    uint64 nextTick = 0;
    uint checkedGeneration = 0;

    bool busy = false;
    bool suppressed = false;
    bool compatible = false;
    bool previousOptIn = false;
    Json::Value@ context = Json::Value();

    bool ValidIdentifier(const string &in value) {
        if (value.Length == 0 || value.Length > 120) return false;

        for (uint i = 0; i < value.Length; i++) {
            uint character = value[i];
            bool digit = character >= 48 && character <= 57;
            bool uppercase = character >= 65 && character <= 90;
            bool lowercase = character >= 97 && character <= 122;
            bool separator = character == 45 || character == 95;

            if (!digit && !uppercase && !lowercase && !separator) return false;
        }
        return true;
    }

    // The existing Zenith PROD whitelist reads this same local game identity.
    // It does not depend on the player appearing in the current racing feed.
    string NativeLocalAccount() {
        try {
            auto app = cast<CTrackMania>(GetApp());
            if (app is null || app.LocalPlayerInfo is null) return "";
            string account = app.LocalPlayerInfo.WebServicesUserId;
            if (!ValidIdentifier(account)) return "";
            return account;
        } catch {
            return "";
        }
    }

    string RaceFeedAccount(bool &out ambiguous) {
        ambiguous = false;
        try {
            auto playground = cast<CSmArenaClient>(GetApp().CurrentPlayground);
            auto app = cast<CTrackMania>(GetApp());
            if (playground is null || playground.Map is null) return "";

            string mapUid = "";
            if (app !is null && app.RootMap !is null && app.RootMap.MapInfo !is null) {
                mapUid = app.RootMap.MapInfo.MapUid;
            }
            if (mapUid.Length == 0) mapUid = playground.Map.IdName;

            auto feed = MLFeed::GetRaceData_V4();
            if (mapUid.Length == 0 || feed is null || feed.Map != mapUid) return "";
            if (feed.SortedPlayers_Race_Respawns is null) return "";

            auto players = feed.SortedPlayers_Race_Respawns;
            if (players.Length > 128) {
                ambiguous = true;
                return "";
            }

            string account = "";
            uint localPlayerCount = 0;
            for (uint i = 0; i < players.Length; i++) {
                auto player = cast<const MLFeed::PlayerCpInfo_V4>(players[i]);
                if (player is null || !player.IsLocalPlayer) continue;

                localPlayerCount++;
                account = player.WebServicesUserId;
            }

            // No unique local account observation is an unknown identity.
            if (localPlayerCount > 1) ambiguous = true;
            if (localPlayerCount != 1 || !ValidIdentifier(account)) return "";
            return account;
        } catch {
            return "";
        }
    }

    string LocalAccount() {
        string nativeAccount = NativeLocalAccount();
        bool ambiguous = false;
        string racingAccount = RaceFeedAccount(ambiguous);

        // Conflicting or ambiguous observations cannot authorize auto capture.
        if (ambiguous) return "";
        if (nativeAccount.Length > 0 && racingAccount.Length > 0 &&
            nativeAccount != racingAccount) return "";

        // Spectators need not appear in the race feed. Never substitute the
        // paired account to manufacture a game identity observation.
        if (nativeAccount.Length > 0) return nativeAccount;
        return racingAccount;
    }

    // Only the current central whitelist can authorize an automatic capture.
    bool LocalApproved(const string &in login) {
        return RoomPresence::Approved(login);
    }

    void ClearValidation() {
        validatedAt = 0;
        compatible = false;
        accountState = "unknown";
        @context = Json::Value();
    }

    bool SamePairing(uint generation, const string &in device, const string &in owner) {
        if (!RecorderPairing::IsLinked()) return false;
        if (generation != RecorderPairing::generation) return false;
        if (device != RecorderPairing::deviceId) return false;
        return owner == RecorderPairing::playerTmid;
    }

    bool Fresh(const string &in login, const string &in account) {
        if (validatedAt == 0 || Time::Now - validatedAt > ValidationLifetimeMs) return false;
        if (!SamePairing(checkedGeneration, checkedDevice, checkedOwner)) return false;
        return checkedRoom == login && checkedAccount == account;
    }

    string EvidenceState(const string &in login) {
        if (!ZR_AutoArm || !Fresh(login, LocalAccount())) return "not_currently_validated";
        if (!compatible) return "incompatible_version";
        return accountState;
    }

    void SuppressVisit() {
        suppressed = true;
    }

    // Recheck the local context after yielding for the HTTP response.
    bool RequestContextUnchanged(uint generation, const string &in device,
        const string &in owner, bool optIn, const string &in login,
        const string &in account) {
        if (!SamePairing(generation, device, owner)) return false;
        if (optIn != (ZR_Enabled && ZR_AutoArm)) return false;
        if (account != LocalAccount()) return false;

        if (optIn) {
            string currentLogin = GameplayCapture::ObservedServerLogin();
            if (!RoomPresence::Approved(currentLogin)) currentLogin = "";
            if (currentLogin != login) return false;
        }

        return true;
    }

    bool ValidInstanceResponse(Json::Value@ response, const string &in login,
        const string &in state) {
        if (SessionDiscovery::Text(response["schema"]) != "zenith.recorder-instance.v1") return false;
        if (SessionDiscovery::Text(response["instanceId"]) != instanceId) return false;
        if (SessionDiscovery::Text(response["version"]) != Version) return false;
        if (SessionDiscovery::Text(response["observedRoom"]) != login) return false;
        if (Json::Write(response["deviceAuthorized"]) != "true") return false;
        if (Json::Write(response["joinAuthorized"]) != "false") return false;
        if (Json::Write(response["competitiveCreditConfirmed"]) != "false") return false;
        if (state != "matches" && state != "mismatch" && state != "unknown") return false;
        return uint(response["validForSeconds"]) == 30;
    }

    // Automatic association binds the current room to a current backend session.
    bool ValidAutomaticContext(Json::Value@ assignment, const string &in login) {
        auto room = assignment["expectedRoom"];
        string kind = SessionDiscovery::Text(assignment["sessionType"]);
        string id = SessionDiscovery::Text(assignment["sessionId"]);
        string scope = SessionDiscovery::Text(assignment["scopeToken"]);

        if (kind != "matches" && kind != "scrims") return false;
        if (!RecordingDelivery::Key(id)) return false;
        if (!SessionDiscovery::SeasonAllowed(SessionDiscovery::Text(assignment["seasonId"]))) return false;
        if (scope.Length == 0) return false;
        if (SessionDiscovery::Text(room["serverLogin"]) != login) return false;
        if (SessionDiscovery::Text(room["status"]) != "ready") return false;
        if (Json::Write(room["stale"]) != "false") return false;
        if (uint(room["assignmentRevision"]) == 0) return false;

        if (kind == "matches") {
            if (SessionDiscovery::Text(assignment["status"]) != "scheduled") return false;
            return scope == tostring(uint64(assignment["scheduleVersion"]));
        }

        if (SessionDiscovery::Text(assignment["status"]) != "collecting") return false;
        if (SessionDiscovery::Text(assignment["activationState"]) != "activation_confirmed") return false;
        return RecorderPairing::Hex(scope, 64);
    }

    void Validate() {
        if (busy || !RecorderPairing::IsLinked()) return;
        busy = true;

        bool optIn = ZR_Enabled && ZR_AutoArm;
        // Discord self-check does not require local automatic capture opt-in.
        string login = optIn ? GameplayCapture::ObservedServerLogin() : "";
        string account = LocalAccount();
        if (!ValidIdentifier(login) || !RoomPresence::Approved(login)) login = "";

        uint generation = RecorderPairing::generation;
        string device = RecorderPairing::deviceId;
        string owner = RecorderPairing::playerTmid;

        if (instanceId.Length == 0) {
            instanceId = Crypto::Sha256("launch:" + tostring(Time::Stamp) + ":" +
                tostring(Time::Now) + ":" + device).ToLower();
        }

        status = "Checking recorder instance...";
        string failureStage = "request setup";

        try {
            auto request = Net::HttpRequest();
            request.Url = RecorderBuild::ApiBaseUrl + "/v1/recorder/instance";
            request.Method = Net::HttpMethod::Get;
            request.Headers["Authorization"] = "Bearer " + RecorderPairing::capability;
            request.Headers["X-Zenith-Recorder-Instance"] = instanceId;
            request.Headers["X-Zenith-Recorder-Version"] = Version;
            if (login.Length > 0) request.Headers["X-Zenith-Observed-Room"] = login;
            if (account.Length > 0) request.Headers["X-Zenith-Observed-Account"] = account;

            failureStage = "request start";
            request.Start();
            failureStage = "request interrupted or timed out";
            if (!RecorderPairing::Wait(request, generation)) throw("instance unavailable");

            failureStage = "HTTP " + tostring(request.ResponseCode());
            if (request.ResponseCode() != 200) throw("instance unavailable");

            failureStage = "response size";
            if (request.String().Length > SessionDiscovery::MaxResponse) throw("instance unavailable");

            failureStage = "response JSON";
            auto response = Json::Parse(request.String());
            string state = SessionDiscovery::Text(response["accountMatch"]);

            failureStage = "response or local context changed";
            if (!RequestContextUnchanged(generation, device, owner, optIn, login, account)) {
                throw("instance context changed");
            }
            if (!ValidInstanceResponse(response, login, state)) throw("instance context changed");

            compatible = Json::Write(response["compatible"]) == "true";
            accountState = state;
            @context = Json::Value();

            if (optIn && compatible && state == "matches" &&
                Json::Write(response["autoCaptureAllowed"]) == "true") {
                failureStage = "automatic assignment context";
                auto assignment = response["context"];
                if (!ValidAutomaticContext(assignment, login)) throw("invalid automatic context");
                @context = assignment;
            }

            checkedGeneration = generation;
            checkedDevice = device;
            checkedOwner = owner;
            checkedRoom = login;
            checkedAccount = account;
            validatedAt = Time::Now;

            if (compatible) status = "Device validated; game account: " + accountState;
            else status = "Recorder version not accepted for automatic association";
        } catch {
            ClearValidation();
            status = "Instance check unavailable (" + failureStage +
                "); manual/local capture remains available";
        }

        nextCheck = Time::Now + CheckIntervalMs;
        busy = false;
    }

    void ObserveVisit(const string &in login) {
        if (login.Length == 0) {
            if (absentSince == 0) absentSince = Time::Now;
            if (Time::Now - absentSince >= VisitAbsenceMs && visit.Length > 0) {
                visit = "";
                suppressed = false;
                ClearValidation();
            }
            return;
        }

        absentSince = 0;
        if (login != visit) {
            visit = login;
            visitSince = Time::Now;
            suppressed = false;
            nextCheck = 0;
            ClearValidation();
        }
    }

    bool CanAttemptAutomaticCapture(bool optIn, const string &in login) {
        if (!optIn || login.Length == 0 || suppressed) return false;
        if (GameplayCapture::armed || CaptureJournal::sessionId.Length > 0) return false;
        if (RoomContext::busy || SessionDiscovery::busy) return false;
        return Time::Now - visitSince >= RoomSettleMs;
    }

    void Tick() {
        if (Time::Now < nextTick) return;
        nextTick = Time::Now + TickIntervalMs;

        bool optIn = ZR_Enabled && ZR_AutoArm;
        if (optIn != previousOptIn) {
            previousOptIn = optIn;
            nextCheck = 0;
            ClearValidation();
        }

        string login = GameplayCapture::ObservedServerLogin();
        if (!ValidIdentifier(login)) login = "";
        ObserveVisit(login);

        if (!RecorderPairing::IsLinked()) {
            ClearValidation();
            status = "Link recorder to validate instance";
        } else if (!busy && Time::Now >= nextCheck) {
            // Also validate while recording.
            startnew(Validate);
        }

        if (!CanAttemptAutomaticCapture(optIn, login)) return;

        auto playground = cast<CSmArenaClient>(GetApp().CurrentPlayground);
        if (playground is null || playground.Map is null || playground.GameTerminals.Length == 0) return;

        bool bound = Fresh(login, LocalAccount()) && compatible &&
            accountState == "matches" && Json::Write(context) != "null";
        // Approval alone is never enough: an eligible backend session is required.
        if (!LocalApproved(login) || !bound) return;

        RoomContext::Clear();
        GameplayCapture::expectedServerLogin = "";
        GameplayCapture::operatorObservedRoomName = "";
        GameplayCapture::sessionMode = SessionDiscovery::Text(context["sessionType"]);
        GameplayCapture::sessionLabel = SessionDiscovery::Text(context["sessionId"]);
        RoomContext::AdoptAutomatic(context, GameplayCapture::sessionMode, GameplayCapture::sessionLabel);

        if (GameplayCapture::Arm("automatic_reported_room")) suppressed = true;
    }

    void Draw() {
        UI::TextWrapped("Instance: " + status);
        RoomPresence::Draw();

        if (ZR_AutoArm) UI::TextWrapped("Auto-record eligible sessions enabled (local save only)");
        else UI::TextWrapped("Auto-record eligible sessions disabled in settings");

        string login = GameplayCapture::ObservedServerLogin();
        if (GameplayCapture::armed || CaptureJournal::sessionId.Length > 0 || !ValidIdentifier(login)) return;

        if (LocalApproved(login)) UI::TextWrapped("Current room centrally approved; eligible backend session required.");
        else UI::TextWrapped("Current room is not centrally approved for automatic capture.");

        if (suppressed && UI::Button("Allow auto-recording again this visit")) suppressed = false;
    }
}
