// Read-only, explicitly selected discovery. No credentials or discovery pages on disk.
namespace SessionDiscovery {
    Json::Value@ sessions = Json::Array();
    bool busy = false;
    string status = "Refresh to find your matches and scrims";
    string nextCursor = "";
    string owner = "", device = "", account = "";
    uint generation = 0;
    uint64 fetchedAt = 0;
    bool nextRequested = false;
    const uint MaxPage = 10;
    const uint MaxCursorLength = 1024;
    const uint64 FreshLifetimeMs = 60000;
    const uint MaxResponse = 131072;

    string Text(Json::Value@ value) {
        if (value is null) return "";
        string encoded = Json::Write(value);
        return encoded.StartsWith("\"") ? string(value) : "";
    }
    // The trusted origin determines the environment; the backend provides the
    // actual season. Sandbox fixtures never become production destinations.
    bool SeasonAllowed(const string &in season) {
        if (!RecordingDelivery::Key(season)) return false;
        if (RecorderBuild::IsTesting()) return season == "sandbox-weekend";
        return season != "sandbox-weekend";
    }

    bool Cursor(const string &in value) {
        if (value.Length == 0 || value.Length > MaxCursorLength) return false;
        for (uint i = 0; i < value.Length; i++) {
            uint c = value[i];
            if (!((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c == 45 || c == 95)) return false;
        }
        return true;
    }
    bool SameOwner() {
        return RecorderPairing::IsLinked() && owner == RecorderPairing::playerTmid &&
            device == RecorderPairing::deviceId && account == RecorderPairing::accountId &&
            generation == RecorderPairing::generation;
    }
    bool Fresh() {
        return SameOwner() && fetchedAt > 0 && Time::Now - fetchedAt <= FreshLifetimeMs;
    }
    bool CanSelect() {
        return !GameplayCapture::armed && CaptureJournal::sessionId.Length == 0 && !RoomContext::busy;
    }
    void Clear() {
        @sessions = Json::Array();
        nextCursor = "";
        owner = "";
        device = "";
        account = "";
        fetchedAt = 0;
    }
    void Tick() {
        if (!busy && fetchedAt > 0 && !SameOwner()) {
            Clear();
            status = "Account changed or disconnected; refresh after linking";
        }
    }
    string ErrorStatus(int code) {
        if (code == 401) return "Authorization expired or revoked; reconnect, then refresh";
        if (code == 403) return "Session discovery is not authorized; manual capture remains available";
        if (code == 409 || code == 400) return "Discovery context changed or expired; refresh from the beginning";
        return "Session list unavailable; try refresh later or use manual capture";
    }
    bool ValidScope(Json::Value@ row, const string &in kind) {
        string scope = Text(row["scopeToken"]);
        if (kind == "matches")
            return scope.Length > 0 && scope == tostring(uint64(row["scheduleVersion"]));
        if (kind == "scrims")
            return Json::Write(row["scopeToken"]) == "null" || RecorderPairing::Hex(scope, 64);
        return false;
    }

    void ValidateSession(Json::Value@ row) {
        string kind = Text(row["sessionType"]);
        if (!RecordingDelivery::Key(Text(row["sessionId"])) ||
            !SeasonAllowed(Text(row["seasonId"])) || Text(row["status"]).Length == 0)
            throw("invalid session identity");

        if (!ValidScope(row, kind)) throw("invalid session scope");
        if (Json::Write(row["joinAuthorized"]) != "false" ||
            Json::Write(row["automaticBindingAllowed"]) != "false")
            throw("unexpected discovery permissions");
    }

    void ValidatePage(Json::Value@ response, Json::Value@ rows) {
        if (Text(response["schema"]) != "zenith.session-discovery.v1" ||
            Text(response["coverage"]) != "relevant_live_list" ||
            Json::Write(response["automaticBindingAllowed"]) != "false" ||
            Json::Write(response["joinAuthorized"]) != "false" ||
            Json::Write(response["manualCaptureAllowed"]) != "true")
            throw("invalid discovery schema");

        if (!Json::Write(rows).StartsWith("[") || rows.Length > MaxPage)
            throw("invalid session list");

        string moreFlag = Json::Write(response["hasMore"]);
        if (moreFlag == "true") {
            if (!Cursor(Text(response["nextCursor"])) || rows.Length != MaxPage)
                throw("invalid continuation");
        } else if (moreFlag != "false" || Json::Write(response["nextCursor"]) != "null") {
            throw("invalid continuation");
        }

        for (uint i = 0; i < rows.Length; i++) {
            auto row = rows[i];
            ValidateSession(row);
            string kind = Text(row["sessionType"]);
            string id = Text(row["sessionId"]);
            for (uint j = 0; j < i; j++) {
                if (Text(rows[j]["sessionType"]) == kind && Text(rows[j]["sessionId"]) == id)
                    throw("duplicate session");
            }
        }
    }

    void Fetch() {
        if (busy || !CanSelect() || !RecorderPairing::IsLinked()) return;
        bool more = nextRequested;
        nextRequested = false;
        string cursor = more && Fresh() ? nextCursor : "";
        if (more && !Cursor(cursor)) {
            status = "Page expired; refresh from the beginning";
            return;
        }
        string actor = RecorderPairing::playerTmid, linkedDevice = RecorderPairing::deviceId, linkedAccount = RecorderPairing::accountId;
        uint attempt = RecorderPairing::generation;
        Clear();
        busy = true;
        status = "Loading relevant sessions...";
        try {
            auto request = Net::HttpRequest();
            request.Url = RecorderBuild::ApiBaseUrl + "/v1/recorder/sessions" + (cursor.Length > 0 ? "?cursor=" + cursor : "");
            request.Method = Net::HttpMethod::Get;
            request.Headers["Authorization"] = "Bearer " + RecorderPairing::capability;
            if (!RecorderPairing::SendAndWait(request, attempt, "GET /v1/recorder/sessions")) throw("discovery timeout");
            if (request.ResponseCode() != 200) {
                status = ErrorStatus(request.ResponseCode());
                busy = false;
                return;
            }
            string body = request.String();
            if (body.Length > MaxResponse || !RecorderPairing::IsLinked() || actor != RecorderPairing::playerTmid ||
                linkedDevice != RecorderPairing::deviceId || linkedAccount != RecorderPairing::accountId ||
                attempt != RecorderPairing::generation || !CanSelect()) throw("discovery changed");
            auto response = Json::Parse(body);
            auto rows = response["sessions"];
            ValidatePage(response, rows);
            string continuation = Text(response["nextCursor"]);
            @sessions = rows;
            nextCursor = continuation;
            owner = actor;
            device = linkedDevice;
            account = linkedAccount;
            generation = attempt;
            fetchedAt = Time::Now;
            status = rows.Length == 0 ? "No relevant sessions found; manual capture is available" : "Select a session, then inspect its fresh context";
        } catch {
            Clear();
            status = "Session list not confirmed; refresh or use manual capture";
        }
        busy = false;
    }
    string Label(Json::Value@ row) {
        if (Text(row["sessionType"]) == "scrims") return "Scrim - " + Text(row["queueKey"]);
        return Text(row["homeTeam"]["name"]) + " vs " + Text(row["awayTeam"]["name"]) + " - " + Text(row["division"]);
    }
    string RoomHint(Json::Value@ row) {
        try {
            auto room = row["expectedRoom"];
            if (Json::Write(room) == "null" || Json::Write(room["stale"]) != "false" || Text(room["status"]) != "ready")
                return "Room identity unknown or not ready";
            string expected = Text(room["serverLogin"]), observed = GameplayCapture::ObservedServerLogin();
            if (expected.Length == 0 || observed.Length == 0) return "Room login comparison unavailable";
            return expected == observed ? "Reported login matches observed room (advisory)" : "Reported login differs from observed room";
        } catch { return "Room identity unknown"; }
    }
    void Select(uint index) {
        if (!Fresh() || busy || !CanSelect() || index >= sessions.Length) return;
        auto row = sessions[index];
        string kind = Text(row["sessionType"]), id = Text(row["sessionId"]);
        RoomContext::Clear();
        GameplayCapture::sessionMode = kind;
        GameplayCapture::sessionLabel = id;
        GameplayCapture::expectedServerLogin = "";
        GameplayCapture::operatorObservedRoomName = "";
        RoomContext::SelectDiscovered(kind, id, Text(row["seasonId"]), Text(row["scopeToken"]));
        startnew(RoomContext::Fetch);
    }
    void Draw() {
        Tick();
        UI::TextWrapped(status);
        if (!RecorderPairing::IsLinked()) return;
        if (!busy && CanSelect() && UI::Button("Refresh relevant sessions")) {
            nextRequested = false;
            startnew(Fetch);
        }
        if (busy) return;
        if (!Fresh()) {
            if (fetchedAt > 0) UI::TextWrapped("Session list expired; refresh before selecting");
            return;
        }
        for (uint i = 0; i < sessions.Length; i++) {
            auto row = sessions[i];
            UI::PushID(Text(row["sessionType"]) + ":" + Text(row["sessionId"]));
            UI::TextWrapped(Label(row));
            UI::TextWrapped(Text(row["sessionId"]) + " | " + Text(row["status"]));
            if (Text(row["sessionType"]) == "matches") UI::Text("Scheduled start (UTC epoch): " + tostring(uint64(row["scheduledStartAt"])));
            UI::TextWrapped(RoomHint(row));
            if (CanSelect() && UI::Button("Select session")) Select(i);
            UI::PopID();
        }
        if (nextCursor.Length > 0 && CanSelect() && UI::Button("Next page")) {
            nextRequested = true;
            startnew(Fetch);
        }
        UI::TextWrapped("Discovery is a live list, not permission to join or race. Refresh to return to the first page.");
    }
}
