namespace Rooms {
    const uint64 refreshMs = 300000;
    const uint64 tickMs = 500;
    const uint64 sampleMs = 1000;
    const uint64 debounceMs = 15000;
    uint64 nextTick = 0;
    uint64 nextConfig = 0;
    uint64 configAt = 0;
    uint configEpoch = 0;
    bool configBusy = false;
    Json::Value@ approvedRooms = Json::Array();
    Json::Value@ approvedMaps = Json::Array();

    bool reportBusy = false;
    bool mayBeStored = false;
    string reportOwner;
    string room;
    string map;
    string ownAccount;
    string lastReport;
    string candidateAccounts;
    Json::Value@ stableAccounts = Json::Value();
    uint64 candidateSince = 0;
    uint64 nextSample = 0;
    uint64 nextReport = 0;
    uint retryMs = 15000;
    string status = "Presence sharing off";

    bool ConfigCurrent() {
        return Account::Current(configEpoch) && configAt > 0 && Time::Now - configAt <= refreshMs;
    }

    bool Approved(const string &in login) {
        if (!ConfigCurrent() || !ValidId(login, false)) return false;
        for (uint i = 0; i < approvedRooms.Length; i++) {
            if (JsonText(approvedRooms[i]["serverLogin"]) == login) return true;
        }
        return false;
    }

    bool ApprovedMap(const string &in uid) {
        if (!ConfigCurrent() || uid.Length == 0) return false;
        for (uint i = 0; i < approvedMaps.Length; i++) {
            if (JsonText(approvedMaps[i]["mapUid"]) == uid) return true;
        }
        return false;
    }

    bool ValidList(Json::Value@ rows, const string &in field, const string &in name, uint limit, bool punctuation) {
        if (!IsArray(rows) || rows.Length > limit) return false;
        dictionary seen;
        for (uint i = 0; i < rows.Length; i++) {
            if (!IsObject(rows[i])) return false;
            string key = JsonText(rows[i][field]);
            if (!ValidId(key, punctuation, punctuation ? 128 : 120) || JsonText(rows[i][name]).Length == 0 ||
                seen.Exists(key)) return false;
            seen.Set(key, true);
        }
        return true;
    }

    void FetchConfig() {
        if (configBusy || !Account::Linked()) return;
        configBusy = true;
        uint epoch = Account::epoch;
        auto reply = ZenithAPI::Whitelist();
        configBusy = false;
        configAt = 0;
        nextConfig = Time::Now + 30000;
        if (!reply.Ok() || !Account::Current(epoch)) return;
        auto response = reply.json;
        if (JsonText(response["schema"]) != "zenith.recorder-whitelist.v1" ||
            !IsNumber(response["refreshSeconds"]) || uint(response["refreshSeconds"]) != 300 ||
            !ValidList(response["rooms"], "serverLogin", "roomName", 128, false) ||
            !ValidList(response["maps"], "mapUid", "name", 512, true)) return;
        @approvedRooms = response["rooms"];
        @approvedMaps = response["maps"];
        configEpoch = epoch;
        configAt = Time::Now;
        nextConfig = Time::Now + refreshMs;
    }

    void ResetAccounts() {
        candidateAccounts = "";
        candidateSince = 0;
        nextSample = 0;
        @stableAccounts = Json::Value();
    }

    void Sample() {
        if (Time::Now < nextSample) return;
        nextSample = Time::Now + sampleMs;
        auto accounts = Game::RacingAccounts(map);
        string signature = Json::Write(accounts);
        if (signature != candidateAccounts) {
            candidateAccounts = signature;
            candidateSince = Time::Now;
        }
        if (Time::Now - candidateSince >= debounceMs) @stableAccounts = accounts;
    }

    Json::Value@ Presence() {
        auto presence = Json::Object();
        if (room.Length == 0) {
            presence["roomLogin"] = Json::Value();
            return presence;
        }
        presence["roomLogin"] = room;
        if (map.Length > 0) presence["mapUid"] = map;
        else presence["mapUid"] = Json::Value();
        presence["observedAccount"] = ownAccount;
        presence["observedAccounts"] = stableAccounts;
        presence["recording"] = Journal::Active();
        return presence;
    }

    void Report() {
        if (reportBusy || !Account::Linked()) return;
        if (room.Length > 0 && (!sharePresence || !Approved(room) || ownAccount != Account::gameAccount)) return;
        reportBusy = true;
        uint epoch = Account::epoch;
        auto snapshot = Presence();
        bool reporting = room.Length > 0;
        if (reporting) mayBeStored = true;
        auto reply = ZenithAPI::Presence(snapshot);
        reportBusy = false;
        if (reply.Ok() && Account::Current(epoch) &&
            JsonText(reply.json["schema"]) == "zenith.recorder-presence.v1" &&
            JsonText(reply.json["status"]) == (reporting ? "reported" : "cleared")) {
            mayBeStored = reporting;
            lastReport = Json::Write(snapshot);
            nextReport = Time::Now + refreshMs;
            retryMs = 15000;
            status = reporting ? "Room presence reported" : "Room presence cleared";
            return;
        }
        status = "Presence not confirmed; retry scheduled";
        nextReport = Time::Now + retryMs;
        retryMs = Math::Min(retryMs * 2, uint(240000));
    }

    void Tick() {
        if (Time::Now < nextTick) return;
        nextTick = Time::Now + tickMs;
        bool needsConfig = Account::Linked() && (sharePresence || (recordEnabled && autoRecord));
        if (!needsConfig) {
            configAt = 0;
            nextConfig = 0;
        } else {
            if (configEpoch != Account::epoch && configAt > 0) {
                configAt = 0;
                nextConfig = 0;
            }
            if (!configBusy && Time::Now >= nextConfig) startnew(FetchConfig);
        }
        if (!Account::Linked() || reportBusy) return;
        string owner = Account::deviceId + ":" + Account::gameAccount;
        if (owner != reportOwner) {
            reportOwner = owner;
            mayBeStored = false;
            lastReport = "";
            nextReport = 0;
            retryMs = 15000;
            ResetAccounts();
        }
        string login = sharePresence ? Game::RoomLogin() : "";
        string account = sharePresence ? Game::LocalAccount() : "";
        bool canReport = sharePresence && Approved(login) && account == Account::gameAccount && ValidId(account, false);
        string nextRoom = canReport ? login : "";
        string nextMap = canReport ? Game::MapUid() : "";
        if (!ValidId(nextMap, true, 128)) nextMap = "";
        if (nextRoom != room || nextMap != map) ResetAccounts();
        room = nextRoom;
        map = nextMap;
        ownAccount = canReport ? account : "";
        if (canReport) Sample();
        string signature = Json::Write(Presence());
        bool changed = canReport ? signature != lastReport : mayBeStored;
        if (changed && retryMs == 15000) nextReport = 0;
        if ((changed || canReport) && Time::Now >= nextReport) startnew(Report);
    }

    void Draw() {
        UI::TextWrapped(ConfigCurrent() ? "Central approvals current" : "Central approvals unavailable or inactive");
        if (ConfigCurrent()) {
            UI::Text("Approved rooms: " + tostring(approvedRooms.Length) + " | maps: " + tostring(approvedMaps.Length));
            if (Approved(Game::RoomLogin()) && Game::MapUid().Length > 0 && !ApprovedMap(Game::MapUid()))
                UI::TextWrapped("Current map is outside central approvals; recording evidence is retained.");
        }
        UI::TextWrapped(sharePresence ? status : "Presence sharing disabled");
    }
}
