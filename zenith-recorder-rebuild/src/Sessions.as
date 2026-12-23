namespace Sessions {
    const uint64 freshMs = 60000;
    string kind = "matches";
    string label;
    string manualLogin;
    string manualRoomName;
    bool selected = false;
    string selectedSeason;
    string selectedScope;
    uint selectedEpoch = 0;
    Json::Value@ context = Json::Value();
    uint64 contextAt = 0;
    uint contextEpoch = 0;
    string contextStatus = "No session context loaded";
    bool contextBusy = false;
    Json::Value@ page = Json::Array();
    string cursor;
    uint64 pageAt = 0;
    uint pageEpoch = 0;
    bool pageBusy = false;
    bool nextPage = false;
    string pageStatus = "Refresh to find your sessions";

    bool CanSelect() {
        return !Capture::running && !Journal::Active() && !contextBusy;
    }

    void Clear() {
        selected = false;
        selectedSeason = "";
        selectedScope = "";
        contextAt = 0;
        @context = Json::Value();
        contextStatus = "No session context loaded";
    }

    bool ValidScope(Json::Value@ row, const string &in rowKind) {
        string scope = JsonText(row["scopeToken"]);
        if (rowKind == "matches") return IsNumber(row["scheduleVersion"]) && scope.Length > 0 &&
            scope == tostring(uint64(row["scheduleVersion"]));
        return rowKind == "scrims" && (IsNull(row["scopeToken"]) || IsHex(scope, 64));
    }

    bool ValidContext(Json::Value@ row, const string &in rowKind, const string &in id) {
        return IsObject(row) && IsKind(rowKind) && JsonText(row["sessionType"]) == rowKind && JsonText(row["sessionId"]) == id &&
            IsSeason(JsonText(row["seasonId"])) && ValidScope(row, rowKind) &&
            IsFalse(row["joinAuthorized"]) && IsFalse(row["automaticBindingAllowed"]);
    }

    bool Fresh() {
        if (contextBusy || !Account::Current(contextEpoch) || contextAt == 0 || Time::Now - contextAt > freshMs) return false;
        return JsonText(context["sessionType"]) == kind && JsonText(context["sessionId"]) == label &&
            (!selected || Account::Current(selectedEpoch));
    }

    string ExpectedLogin() {
        if (!Fresh()) return manualLogin;
        auto room = context["expectedRoom"];
        return IsObject(room) ? JsonText(room["serverLogin"]) : "";
    }

    string ExpectedName() {
        if (!Fresh()) return "";
        auto room = context["expectedRoom"];
        return IsObject(room) ? JsonText(room["roomName"]) : "";
    }

    string Format() {
        if (kind == "matches") return "Match";
        if (Fresh() && JsonText(context["sidePolicyVersion"]) == "ffa-slot-order-v1") return "Free-for-all scrim";
        return "Scrim";
    }

    void Adopt(Json::Value@ assignment) {
        Clear();
        kind = JsonText(assignment["sessionType"]);
        label = JsonText(assignment["sessionId"]);
        manualLogin = "";
        manualRoomName = "";
        @context = assignment;
        contextAt = Time::Now;
        contextEpoch = Account::epoch;
        contextStatus = "Eligible room context loaded (advisory)";
    }

    void FetchContext() {
        if (!CanSelect() || !Account::Linked() || !ValidId(label)) return;
        if (selected && !Account::Current(selectedEpoch)) {
            contextStatus = "Account changed; select again";
            return;
        }
        contextBusy = true;
        contextAt = 0;
        @context = Json::Value();
        string requestedKind = kind, requestedId = label;
        uint epoch = Account::epoch;
        auto reply = ZenithAPI::Context(requestedKind, requestedId);
        contextBusy = false;
        if (!reply.Ok() || !Account::Current(epoch) || !CanSelect() || requestedKind != kind || requestedId != label ||
            !ValidContext(reply.json, requestedKind, requestedId)) {
            contextStatus = "Session context unavailable; manual capture remains possible";
            return;
        }
        if (selected && (JsonText(reply.json["seasonId"]) != selectedSeason || JsonText(reply.json["scopeToken"]) != selectedScope)) {
            contextStatus = "Session revision changed; refresh and select again";
            return;
        }
        @context = reply.json;
        contextEpoch = epoch;
        contextAt = Time::Now;
        contextStatus = "Session context loaded (advisory)";
    }

    bool PageFresh() {
        return Account::Current(pageEpoch) && pageAt > 0 && Time::Now - pageAt <= freshMs;
    }

    bool ValidPage(Json::Value@ response) {
        if (JsonText(response["schema"]) != "zenith.session-discovery.v1" ||
            JsonText(response["coverage"]) != "relevant_live_list" || !IsFalse(response["automaticBindingAllowed"]) ||
            !IsFalse(response["joinAuthorized"]) || !IsTrue(response["manualCaptureAllowed"])) return false;
        auto rows = response["sessions"];
        if (!IsArray(rows) || rows.Length > 10) return false;
        if (IsTrue(response["hasMore"])) {
            if (rows.Length != 10 || !ValidId(JsonText(response["nextCursor"]), false, 1024)) return false;
        } else if (!IsFalse(response["hasMore"]) || !IsNull(response["nextCursor"])) return false;
        dictionary seen;
        for (uint i = 0; i < rows.Length; i++) {
            auto row = rows[i];
            if (!IsObject(row)) return false;
            string rowKind = JsonText(row["sessionType"]), id = JsonText(row["sessionId"]);
            if (!ValidId(id) || !ValidContext(row, rowKind, id) || JsonText(row["status"]).Length == 0 ||
                seen.Exists(rowKind + ":" + id)) return false;
            seen.Set(rowKind + ":" + id, true);
        }
        return true;
    }

    void FetchPage() {
        if (pageBusy || !CanSelect() || !Account::Linked()) return;
        string continuation;
        if (nextPage) {
            nextPage = false;
            if (!PageFresh() || cursor.Length == 0) {
                pageStatus = "Page expired; refresh from the beginning";
                return;
            }
            continuation = cursor;
        }
        pageBusy = true;
        pageAt = 0;
        @page = Json::Array();
        uint epoch = Account::epoch;
        auto reply = ZenithAPI::Sessions(continuation);
        pageBusy = false;
        if (!reply.Ok() || !Account::Current(epoch) || !CanSelect() || !ValidPage(reply.json)) {
            pageStatus = "Session list unavailable; refresh or use manual capture";
            return;
        }
        @page = reply.json["sessions"];
        cursor = JsonText(reply.json["nextCursor"]);
        pageEpoch = epoch;
        pageAt = Time::Now;
        pageStatus = page.Length == 0 ? "No relevant sessions" : "Select a session";
    }

    void Select(Json::Value@ row) {
        Clear();
        kind = JsonText(row["sessionType"]);
        label = JsonText(row["sessionId"]);
        manualLogin = "";
        manualRoomName = "";
        selected = true;
        selectedEpoch = Account::epoch;
        selectedSeason = JsonText(row["seasonId"]);
        selectedScope = JsonText(row["scopeToken"]);
        startnew(FetchContext);
    }

    void DrawPage() {
        UI::TextWrapped(pageStatus);
        if (!Account::Linked() || !CanSelect()) return;
        if (!pageBusy && UI::Button("Refresh relevant sessions")) startnew(FetchPage);
        if (pageBusy || !PageFresh()) return;
        for (uint i = 0; i < page.Length; i++) {
            auto row = page[i];
            string id = JsonText(row["sessionId"]), rowKind = JsonText(row["sessionType"]);
            UI::PushID(rowKind + ":" + id);
            string name = rowKind == "matches" ? JsonText(row["homeTeam"]["name"]) + " vs " + JsonText(row["awayTeam"]["name"]) :
                "Scrim - " + JsonText(row["queueKey"]);
            UI::TextWrapped(name + " | " + JsonText(row["status"]) + " | " + id);
            if (rowKind == "matches") UI::Text("Scheduled UTC epoch: " + tostring(uint64(row["scheduledStartAt"])));
            auto expectedRoom = row["expectedRoom"];
            string expected = IsObject(expectedRoom) ? JsonText(expectedRoom["serverLogin"]) : "";
            if (expected.Length > 0) UI::Text(expected == Game::RoomLogin() ? "Room login matches (advisory)" : "Room login differs");
            else UI::Text("Room identity unavailable");
            if (UI::Button("Select session")) Select(row);
            UI::PopID();
        }
        if (cursor.Length > 0 && UI::Button("Next page")) {
            nextPage = true;
            startnew(FetchPage);
        }
    }

    void DrawSelection() {
        DrawPage();
        if (contextBusy || pageBusy) return;
        if (selected && UI::Button("Use manual capture")) {
            Clear();
            manualLogin = "";
            manualRoomName = "";
        }
        if (UI::Button(kind == "matches" ? "Type: Match" : "Type: Scrim")) {
            kind = kind == "matches" ? "scrims" : "matches";
            Clear();
        }
        string edited = UI::InputText("Session ID / local label", label);
        if (edited != label) {
            label = edited;
            Clear();
            manualLogin = "";
            manualRoomName = "";
        }
        if (Account::Linked() && UI::Button("Load room context")) startnew(FetchContext);
        UI::TextWrapped(contextStatus);
        if (Fresh()) {
            UI::Text(Format() + " | scope: " + JsonText(context["scopeToken"]));
            if (Format() == "Free-for-all scrim") UI::Text("Assigned slot: " + JsonText(context["side"]));
            auto expectedRoom = context["expectedRoom"];
            if (IsObject(expectedRoom)) {
                string roomStatus = IsTrue(expectedRoom["stale"]) ? "stale" : JsonText(expectedRoom["status"]);
                UI::TextWrapped("Expected room: " + ExpectedName() + " | " + roomStatus);
            } else UI::Text("Expected room unavailable");
            string name = Game::RoomName();
            if (name.Length == 0) name = manualRoomName;
            if (ExpectedName().Length > 0 && name.Length > 0 && ExpectedName() != name)
                UI::TextWrapped("Room name differs from assignment (advisory).");
            string scheduledRoom = JsonText(context["manualRoomNumber"]);
            if (scheduledRoom.Length > 0) UI::Text("Scheduled room: " + scheduledRoom);
            if (ExpectedLogin().Length > 0 && ExpectedLogin() != Game::RoomLogin())
                UI::TextWrapped("Room login differs from assignment; evidence will retain the mismatch.");
        }
        manualRoomName = UI::InputText("Observed room name (optional)", manualRoomName);
        manualLogin = UI::InputText("Expected server login (optional)", manualLogin);
        if (selected && !Fresh()) UI::TextWrapped("Refresh context or choose manual capture.");
    }
}
