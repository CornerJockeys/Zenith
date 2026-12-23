namespace AutoRecord {
    const uint64 checkMs = 15000;
    const uint64 validMs = 30000;
    const uint64 settleMs = 2000;
    const uint64 absenceMs = 60000;
    string instanceId;
    string visit;
    string checkedLogin;
    string checkedAccount;
    string accountMatch = "unknown";
    string status = "Instance not checked";
    uint64 visitedAt = 0;
    uint64 absentAt = 0;
    uint64 nextCheck = 0;
    uint64 nextTick = 0;
    uint64 validatedAt = 0;
    uint checkedEpoch = 0;
    bool suppressed = false;
    bool busy = false;
    bool compatible = false;
    bool lastOptIn = false;
    Json::Value@ assignment = Json::Value();

    bool Enabled() {
        return recordEnabled && autoRecord;
    }

    bool Fresh(const string &in login, const string &in account) {
        return Account::Current(checkedEpoch) && validatedAt > 0 && Time::Now - validatedAt <= validMs &&
            login == checkedLogin && account == checkedAccount;
    }

    string Evidence(const string &in login) {
        if (!Enabled() || !Fresh(login, Game::LocalAccount())) return "not_currently_validated";
        return compatible ? accountMatch : "incompatible_version";
    }

    bool ValidAssignment(Json::Value@ context, const string &in login) {
        if (!IsObject(context)) return false;
        string kind = JsonText(context["sessionType"]);
        string id = JsonText(context["sessionId"]);
        if (!IsKind(kind) || !ValidId(id) || !IsSeason(JsonText(context["seasonId"])) ||
            !Sessions::ValidScope(context, kind) || JsonText(context["scopeToken"]).Length == 0) return false;
        auto room = context["expectedRoom"];
        if (!IsObject(room) || JsonText(room["serverLogin"]) != login || JsonText(room["status"]) != "ready" ||
            !IsFalse(room["stale"]) || !IsNumber(room["assignmentRevision"]) || uint(room["assignmentRevision"]) == 0) return false;
        if (kind == "matches") return JsonText(context["status"]) == "scheduled";
        return JsonText(context["status"]) == "collecting" &&
            JsonText(context["activationState"]) == "activation_confirmed";
    }

    void Validate() {
        if (busy || !Account::Linked()) return;
        busy = true;
        uint epoch = Account::epoch;
        bool enabled = Enabled();
        string login = enabled ? Game::RoomLogin() : "";
        if (!Rooms::Approved(login)) login = "";
        string account = Game::LocalAccount();
        if (instanceId.Length == 0)
            instanceId = Files::Hash("launch:" + tostring(Time::Stamp) + ":" + tostring(Time::Now) + ":" + Account::deviceId);
        auto reply = ZenithAPI::Instance(instanceId, login, account);
        busy = false;
        nextCheck = Time::Now + checkMs;
        validatedAt = 0;
        @assignment = Json::Value();
        string nowLogin = Enabled() ? Game::RoomLogin() : "";
        if (!Rooms::Approved(nowLogin)) nowLogin = "";
        if (!reply.Ok() || !Account::Current(epoch) || enabled != Enabled() || nowLogin != login ||
            Game::LocalAccount() != account) {
            status = "Instance check unavailable; manual capture remains available";
            return;
        }
        auto response = reply.json;
        string state = JsonText(response["accountMatch"]);
        if (JsonText(response["schema"]) != "zenith.recorder-instance.v1" ||
            JsonText(response["instanceId"]) != instanceId || JsonText(response["version"]) != Config::version) {
            status = "Instance response does not match this recorder";
            return;
        }
        if (JsonText(response["observedRoom"]) != login || !IsTrue(response["deviceAuthorized"]) ||
            !IsFalse(response["joinAuthorized"]) || !IsFalse(response["competitiveCreditConfirmed"])) {
            status = "Instance room or authorization not confirmed";
            return;
        }
        if (!IsNumber(response["validForSeconds"]) || uint(response["validForSeconds"]) != 30 ||
            (state != "matches" && state != "mismatch" && state != "unknown")) {
            status = "Invalid instance expiry or account status";
            return;
        }
        compatible = IsTrue(response["compatible"]);
        accountMatch = state;
        checkedEpoch = epoch;
        checkedLogin = login;
        checkedAccount = account;
        validatedAt = Time::Now;
        status = compatible ? "Device validated; game account: " + state : "Recorder version incompatible";
        if (enabled && compatible && state == "matches" && IsTrue(response["autoCaptureAllowed"])) {
            if (ValidAssignment(response["context"], login)) @assignment = response["context"];
            else status = "Automatic assignment not confirmed";
        }
    }

    void TrackVisit(const string &in login) {
        if (login.Length == 0) {
            if (absentAt == 0) absentAt = Time::Now;
            if (Time::Now - absentAt >= absenceMs) {
                visit = "";
                suppressed = false;
                validatedAt = 0;
            }
            return;
        }
        absentAt = 0;
        if (login == visit) return;
        visit = login;
        visitedAt = Time::Now;
        suppressed = false;
        validatedAt = 0;
        nextCheck = 0;
    }

    void Tick() {
        if (Time::Now < nextTick) return;
        nextTick = Time::Now + 500;
        bool enabled = Enabled();
        if (enabled != lastOptIn) {
            lastOptIn = enabled;
            nextCheck = 0;
            validatedAt = 0;
        }
        string login = Game::RoomLogin();
        if (!ValidId(login, false)) login = "";
        TrackVisit(login);
        if (!Account::Linked()) {
            validatedAt = 0;
            status = "Link recorder to validate instance";
            return;
        }
        if (!busy && Time::Now >= nextCheck) startnew(Validate);
        if (!enabled || suppressed || !Sessions::CanSelect() || Sessions::pageBusy ||
            !Game::Ready() || Time::Now - visitedAt < settleMs || !Rooms::Approved(login) ||
            !Fresh(login, Game::LocalAccount()) || !compatible || accountMatch != "matches" || IsNull(assignment)) return;
        Sessions::Adopt(assignment);
        if (Capture::Start("automatic_reported_room")) suppressed = true;
    }

    void Draw() {
        UI::TextWrapped("Instance: " + status);
        UI::TextWrapped(autoRecord ? "Auto-record eligible sessions enabled (local save only)" : "Auto-record disabled");
        Rooms::Draw();
        if (suppressed && !Journal::Active() && UI::Button("Allow auto-recording again this visit")) suppressed = false;
    }
}
