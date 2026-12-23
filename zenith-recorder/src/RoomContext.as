// Cached assignment is evidence, not proof of room membership. Never persist credentials.
namespace RoomContext {
    bool busy = false;
    string status = "No backend context loaded";
    string mode = "matches";
    string target = "";
    string owner = "";
    uint64 fetchedAt = 0;
    uint ownerGeneration = 0;
    string ownerDevice = "", ownerAccount = "";
    bool discovered = false;
    string selectedKind = "", selectedId = "", selectedSeason = "", selectedScope = "";
    uint selectedGeneration = 0;
    string selectedDevice = "", selectedOwner = "", selectedAccount = "";
    Json::Value@ snapshot = Json::Value();

    void ClearSnapshot() {
        @snapshot = Json::Value();
        fetchedAt = 0;
        target = "";
        owner = "";
        status = "No backend context loaded";
    }
    void Clear() {
        ClearSnapshot();
        discovered = false; selectedKind = ""; selectedId = ""; selectedSeason = ""; selectedScope = "";
    }
    void SelectDiscovered(const string &in kind, const string &in id, const string &in season, const string &in scope) {
        discovered = true; selectedKind = kind; selectedId = id; selectedSeason = season; selectedScope = scope;
        selectedGeneration = RecorderPairing::generation; selectedDevice = RecorderPairing::deviceId;
        selectedOwner = RecorderPairing::playerTmid; selectedAccount = RecorderPairing::accountId;
    }
    bool SelectionCurrent() {
        return discovered && RecorderPairing::IsLinked() && selectedGeneration == RecorderPairing::generation &&
            selectedDevice == RecorderPairing::deviceId && selectedOwner == RecorderPairing::playerTmid &&
            selectedAccount == RecorderPairing::accountId && selectedKind == GameplayCapture::sessionMode && selectedId == GameplayCapture::sessionLabel;
    }
    // FFA is a scrim format, not a separate backend route or native team.
    string FormatLabel() {
        try {
            if (SessionDiscovery::Text(snapshot["sessionType"]) != "scrims") return "Match";
            if (SessionDiscovery::Text(snapshot["sidePolicyVersion"]) == "ffa-slot-order-v1")
                return "Free-for-all scrim";
            return "Scrim";
        } catch {
            return "Session format unknown";
        }
    }

    string AssignedSlot() {
        try {
            if (SessionDiscovery::Text(snapshot["sessionType"]) != "scrims") return "";
            if (SessionDiscovery::Text(snapshot["sidePolicyVersion"]) != "ffa-slot-order-v1") return "";
            string slot = SessionDiscovery::Text(snapshot["side"]);
            if (slot == "A" || slot == "B" || slot == "C" || slot == "D") return slot;
        } catch {}
        return "";
    }

    string Scope() { try { return SessionDiscovery::Text(snapshot["scopeToken"]); } catch { return ""; } }
    string RoomState() {
        try {
            auto room = snapshot["expectedRoom"];
            if (Json::Write(room) == "null") return "unknown";
            if (Json::Write(room["stale"]) == "true") return "stale";
            return SessionDiscovery::Text(room["status"]);
        } catch { return "unknown"; }
    }
    bool Fresh(const string &in kind, const string &in id) {
        return !busy && fetchedAt > 0 && Time::Now - fetchedAt <= 60000 &&
            mode == kind && target == id && RecorderPairing::IsLinked() &&
            owner == RecorderPairing::playerTmid && ownerGeneration == RecorderPairing::generation &&
            ownerDevice == RecorderPairing::deviceId && ownerAccount == RecorderPairing::accountId && (!discovered || SelectionCurrent());
    }
    string ServerLogin() {
        try {
            auto room = snapshot["expectedRoom"];
            if (Json::Write(room) == "null") return "";
            auto login = room["serverLogin"];
            if (Json::Write(login) == "null") return "";
            return string(login);
        } catch { return ""; }
    }
    string RoomName() {
        try {
            auto room = snapshot["expectedRoom"];
            if (Json::Write(room) == "null") return "";
            auto name = room["roomName"];
            if (Json::Write(name) == "null") return "";
            return string(name);
        } catch { return ""; }
    }
    string ManualRoomNumber() {
        try {
            auto number = snapshot["manualRoomNumber"];
            if (Json::Write(number) == "null") return "";
            return string(number);
        } catch { return ""; }
    }
    void AdoptAutomatic(Json::Value@ value, const string &in kind, const string &in id) {
        Clear();
        @snapshot = value;
        mode = kind; target = id;
        owner = RecorderPairing::playerTmid; ownerGeneration = RecorderPairing::generation;
        ownerDevice = RecorderPairing::deviceId; ownerAccount = RecorderPairing::accountId;
        fetchedAt = Time::Now;
        status = FormatLabel() + " selected from reported room context (evidence only)";
    }
    void Fetch() {
        if (busy || GameplayCapture::armed || !RecorderPairing::IsLinked() ||
            !RecordingDelivery::Key(GameplayCapture::sessionLabel)) return;
        if (discovered && !SelectionCurrent()) { ClearSnapshot(); status = "Selected account/session changed; refresh or use manual capture"; return; }
        ClearSnapshot();
        busy = true;
        status = "Checking backend assignment...";
        string id = GameplayCapture::sessionLabel;
        string kind = GameplayCapture::sessionMode;
        string actor = RecorderPairing::playerTmid;
        uint attempt = RecorderPairing::generation;
        string device = RecorderPairing::deviceId, account = RecorderPairing::accountId;
        try {
            auto req = Net::HttpRequest();
            req.Url = RecorderBuild::ApiBaseUrl + "/v1/recorder/" + kind + "/" + id + "/context";
            req.Method = Net::HttpMethod::Get;
            req.Headers["Authorization"] = "Bearer " + RecorderPairing::capability;
            if (!RecorderPairing::SendAndWait(req, attempt, kind == "matches" ? "GET /v1/recorder/matches/{sessionId}/context" : "GET /v1/recorder/scrims/{sessionId}/context") || req.ResponseCode() != 200)
                throw("context request not confirmed");
            string body = req.String();
            if (body.Length > SessionDiscovery::MaxResponse) throw("context too large");
            auto value = Json::Parse(body);
            if (string(value["sessionId"]) != id || string(value["sessionType"]) != kind ||
                GameplayCapture::sessionLabel != id || GameplayCapture::sessionMode != kind ||
                actor != RecorderPairing::playerTmid || device != RecorderPairing::deviceId || account != RecorderPairing::accountId ||
                attempt != RecorderPairing::generation || !RecorderPairing::IsLinked() || GameplayCapture::armed || CaptureJournal::sessionId.Length > 0 ||
                !SessionDiscovery::SeasonAllowed(SessionDiscovery::Text(value["seasonId"])) || Json::Write(value["joinAuthorized"]) != "false" || Json::Write(value["automaticBindingAllowed"]) != "false")
                throw("context changed during request");
            string scope = SessionDiscovery::Text(value["scopeToken"]);
            if ((kind == "matches" && (scope.Length == 0 || scope != tostring(uint64(value["scheduleVersion"])))) ||
                (kind == "scrims" && Json::Write(value["scopeToken"]) != "null" && !RecorderPairing::Hex(scope, 64))) throw("invalid context scope");
            if (discovered && (!SelectionCurrent() || selectedSeason != SessionDiscovery::Text(value["seasonId"]) || selectedScope != scope)) {
                status = "Session revision changed; refresh and select again, or choose manual capture";
                busy = false; return;
            }
            @snapshot = value;
            mode = kind;
            target = id;
            owner = actor; ownerGeneration = attempt; ownerDevice = device; ownerAccount = account;
            fetchedAt = Time::Now;
            status = "Session context loaded; room state: " + RoomState() + " (evidence only)";
        } catch {
            ClearSnapshot();
            status = "Backend context unavailable; manual capture is still possible";
        }
        busy = false;
    }
}
