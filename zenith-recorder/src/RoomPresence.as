// Central Recorder config and explicitly opted-in, scoped latest room presence.
// Neither an observed room nor an observed player proves competitive eligibility.
namespace RoomPresence {
    const uint RefreshSeconds = 300;
    const uint64 Interval = 300000;
    const uint64 ConfigRetryMs = 30000;
    const uint64 PresenceTickMs = 500;
    const uint64 ParticipantSampleMs = 1000;
    const uint64 InitialRetryMs = 15000;
    const uint MaxApprovedRooms = 128;
    const uint MaxApprovedMaps = 512;
    const uint MaxObservedPlayers = 128;
    const uint MaxAckBytes = 1024;
    const uint64 ParticipantDebounce = 15000;
    const uint MaxResponse = 65536;
    bool configBusy = false, reportBusy = false, presencePossiblyStored = false;
    uint64 configFetchedAt = 0, nextConfig = 0, nextReport = 0;
    uint64 nextPoll = 0, participantPendingSince = 0, nextTick = 0;
    uint failures = 0;
    uint configGeneration = 0;
    string reportDevice = "", reportAccount = "";
    string configDevice = "", configAccount = "";
    string observedRoom = "", observedMap = "", observedAccount = "";
    bool observedRecording = false;
    string lastRoom = "", lastMap = "", lastAccounts = "null";
    bool lastRecording = false;
    string pendingAccounts = "", stableAccounts = "null";
    Json::Value@ centralRooms = Json::Array();
    Json::Value@ centralMaps = Json::Array();
    Json::Value@ stableObservedAccounts = Json::Value();
    string status = "Recorder presence is off";

    bool OwnerCurrent() {
        return RecorderPairing::IsLinked() && configGeneration == RecorderPairing::generation &&
            configDevice == RecorderPairing::deviceId && configAccount == RecorderPairing::accountId;
    }
    bool ConfigCurrent() {
        return OwnerCurrent() && configFetchedAt > 0 &&
            Time::Now >= configFetchedAt && Time::Now - configFetchedAt <= Interval;
    }
    void ResetConfig() {
        configFetchedAt = 0;
        @centralRooms = Json::Array();
        @centralMaps = Json::Array();
    }
    bool Approved(const string &in login) {
        if (!ConfigCurrent() || !InstanceValidation::ValidIdentifier(login)) return false;
        for (uint i = 0; i < centralRooms.Length; i++)
            if (SessionDiscovery::Text(centralRooms[i]["serverLogin"]) == login) return true;
        return false;
    }
    bool ApprovedMap(const string &in uid) {
        if (!ConfigCurrent() || uid.Length == 0) return false;
        for (uint i = 0; i < centralMaps.Length; i++)
            if (SessionDiscovery::Text(centralMaps[i]["mapUid"]) == uid) return true;
        return false;
    }
    bool ValidMap(const string &in uid) {
        if (uid.Length == 0 || uid.Length > 128) return false;
        for (uint i = 0; i < uid.Length; i++) {
            uint c = uid[i];
            if (!((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ||
                c == 45 || c == 95 || c == 46 || c == 58)) return false;
        }
        return true;
    }
    string MapUid() {
        try {
            auto pg = cast<CSmArenaClient>(GetApp().CurrentPlayground);
            if (pg is null || pg.Map is null) return "";
            auto app = cast<CTrackMania>(GetApp());
            string uid = "";
            if (app !is null && app.RootMap !is null && app.RootMap.MapInfo !is null)
                uid = app.RootMap.MapInfo.MapUid;
            if (uid.Length == 0) uid = pg.Map.IdName;
            return ValidMap(uid) ? uid : "";
        } catch { return ""; }
    }
    void ValidateApprovedRooms(Json::Value@ rooms) {
        if (!Json::Write(rooms).StartsWith("[") || rooms.Length > MaxApprovedRooms)
            throw("invalid approved room list");

        dictionary seenRooms;
        for (uint i = 0; i < rooms.Length; i++) {
            string login = SessionDiscovery::Text(rooms[i]["serverLogin"]);
            string name = SessionDiscovery::Text(rooms[i]["roomName"]);
            if (!InstanceValidation::ValidIdentifier(login) || name.Length == 0 ||
                name.Length > 120 || seenRooms.Exists(login))
                throw("invalid approved room");
            seenRooms.Set(login, true);
        }
    }

    void ValidateApprovedMaps(Json::Value@ maps) {
        if (!Json::Write(maps).StartsWith("[") || maps.Length > MaxApprovedMaps)
            throw("invalid approved map list");

        dictionary seenMaps;
        for (uint i = 0; i < maps.Length; i++) {
            string uid = SessionDiscovery::Text(maps[i]["mapUid"]);
            string name = SessionDiscovery::Text(maps[i]["name"]);
            if (!ValidMap(uid) || name.Length == 0 || seenMaps.Exists(uid))
                throw("invalid approved map");
            seenMaps.Set(uid, true);
        }
    }

    void ValidateWhitelist(Json::Value@ response, Json::Value@ rooms, Json::Value@ maps) {
        if (SessionDiscovery::Text(response["schema"]) != "zenith.recorder-whitelist.v1" ||
            uint(response["refreshSeconds"]) != RefreshSeconds)
            throw("invalid configuration schema");

        ValidateApprovedRooms(rooms);
        ValidateApprovedMaps(maps);
    }

    void FetchConfig() {
        if (configBusy || !RecorderPairing::IsLinked()) return;
        configBusy = true;
        uint generation = RecorderPairing::generation;
        string device = RecorderPairing::deviceId, account = RecorderPairing::accountId;
        try {
            auto request = Net::HttpRequest();
            request.Url = RecorderBuild::ApiBaseUrl + "/v1/recorder/whitelist";
            request.Method = Net::HttpMethod::Get;
            request.Headers["Authorization"] = "Bearer " + RecorderPairing::capability;
            if (!RecorderPairing::SendAndWait(request, generation, "GET /v1/recorder/whitelist") || request.ResponseCode() != 200 ||
                request.String().Length > MaxResponse || !RecorderPairing::IsLinked() ||
                device != RecorderPairing::deviceId || account != RecorderPairing::accountId) throw("configuration unavailable");
            auto data = Json::Parse(request.String());
            auto rooms = data["rooms"], maps = data["maps"];
            ValidateWhitelist(data, rooms, maps);
            @centralRooms = rooms;
            @centralMaps = maps;
            configGeneration = generation;
            configDevice = device;
            configAccount = account;
            configFetchedAt = Time::Now;
            nextConfig = Time::Now + Interval;
            status = "Central Recorder approvals refreshed";
        } catch {
            // The old local-only whitelist is not an authority in the new client.
            ResetConfig();
            nextConfig = Time::Now + ConfigRetryMs;
            status = "Central approvals unavailable; automatic capture denied";
        }
        configBusy = false;
    }
    // MLFeed only identifies positive racing/progress observations, not the
    // spectator list or all people connected to the server.
    Json::Value@ RacingAccounts(const string &in mapUid) {
        try {
            auto feed = MLFeed::GetRaceData_V4();
            if (mapUid.Length == 0 || feed is null || feed.Map != mapUid ||
                feed.SortedPlayers_Race_Respawns is null) return Json::Value();
            auto players = feed.SortedPlayers_Race_Respawns;
            if (players.Length > MaxObservedPlayers) return Json::Value();
            dictionary seen;
            array<string> accounts;
            for (uint i = 0; i < players.Length; i++) {
                auto player = cast<const MLFeed::PlayerCpInfo_V4>(players[i]);
                if (player is null || !(player.PlayerIsRacing || player.IsFinished || player.CpCount > 0)) continue;
                string account = player.WebServicesUserId;
                if (!InstanceValidation::ValidIdentifier(account) || seen.Exists(account)) continue;
                seen.Set(account, true);
                accounts.InsertLast(account);
            }
            accounts.SortAsc();
            auto observedAccounts = Json::Array();
            for (uint i = 0; i < accounts.Length; i++) observedAccounts.Add(accounts[i]);
            return observedAccounts;
        } catch { return Json::Value(); }
    }
    void ResetCandidate() {
        pendingAccounts = "";
        stableAccounts = "null";
        participantPendingSince = 0;
        @stableObservedAccounts = Json::Value();
    }
    void SampleAccounts() {
        if (Time::Now < nextPoll) return;
        nextPoll = Time::Now + ParticipantSampleMs;
        auto sampled = RacingAccounts(observedMap);
        string serialized = Json::Write(sampled);
        if (serialized != pendingAccounts) {
            pendingAccounts = serialized;
            participantPendingSince = Time::Now;
        }
        if (participantPendingSince > 0 && Time::Now - participantPendingSince >= ParticipantDebounce &&
            serialized != stableAccounts) {
            stableAccounts = serialized;
            @stableObservedAccounts = sampled;
        }
    }
    void Report() {
        if (reportBusy || !RecorderPairing::IsLinked()) return;
        reportBusy = true;
        uint generation = RecorderPairing::generation;
        string device = RecorderPairing::deviceId, account = RecorderPairing::accountId;
        string room = observedRoom, map = observedMap, own = observedAccount;
        string accountsSignature = stableAccounts;
        bool recording = observedRecording;
        try {
            if (room.Length > 0 && (!ZR_SharePresence || !Approved(room) || own != account ||
                !InstanceValidation::ValidIdentifier(own))) throw("observation changed");
            auto payload = Json::Object();
            if (room.Length == 0) payload["roomLogin"] = Json::Value();
            else {
                payload["roomLogin"] = room;
                if (map.Length > 0) payload["mapUid"] = map;
                else payload["mapUid"] = Json::Value();
                payload["observedAccount"] = own;
                payload["observedAccounts"] = stableObservedAccounts;
                payload["recording"] = recording;
            }
            auto request = Net::HttpRequest();
            request.Url = RecorderBuild::ApiBaseUrl + "/v1/recorder/presence";
            request.Method = Net::HttpMethod::Post;
            request.Headers["Authorization"] = "Bearer " + RecorderPairing::capability;
            request.Headers["Content-Type"] = "application/json";
            request.Body = Json::Write(payload);
            // A timeout does not prove that the server rejected this report.
            if (room.Length > 0) presencePossiblyStored = true;
            if (!RecorderPairing::SendAndWait(request, generation, "POST /v1/recorder/presence") || request.ResponseCode() != 200 ||
                request.String().Length > MaxAckBytes || !RecorderPairing::IsLinked() ||
                device != RecorderPairing::deviceId || account != RecorderPairing::accountId) throw("presence unavailable");
            auto ack = Json::Parse(request.String());
            if (SessionDiscovery::Text(ack["schema"]) != "zenith.recorder-presence.v1" ||
                SessionDiscovery::Text(ack["status"]) != (room.Length > 0 ? "reported" : "cleared")) throw("invalid acknowledgement");
            presencePossiblyStored = room.Length > 0;
            lastRoom = room;
            lastMap = map;
            lastRecording = recording;
            lastAccounts = accountsSignature;
            nextReport = Time::Now + Interval;
            failures = 0;
            status = room.Length > 0 ? "Approved room presence reported" : "Room presence cleared";
        } catch {
            // Coalesce on retry. No persistent queue and no historical replay.
            uint64 delay = InitialRetryMs;
            for (uint i = 0; i < failures && i < 4; i++) delay *= 2;
            if (failures < 5) failures++;
            nextReport = Time::Now + delay;
            status = "Presence not confirmed; queued state will retry";
        }
        reportBusy = false;
    }
    void Tick() {
        if (Time::Now < nextTick) return;
        nextTick = Time::Now + PresenceTickMs;
        bool linked = RecorderPairing::IsLinked();
        bool requiresConfig = linked && (ZR_SharePresence || (ZR_Enabled && ZR_AutoArm));
        if (!linked) {
            ResetConfig();
            // Retain uncertain delivery state across temporary token expiry.
            observedRoom = "";
            ResetCandidate();
            nextConfig = 0;
        } else if (configFetchedAt > 0 && !OwnerCurrent()) {
            // A changed device/identity invalidates previously fetched approvals.
            ResetConfig();
            nextConfig = 0;
        }
        if (requiresConfig && !configBusy && Time::Now >= nextConfig) startnew(FetchConfig);
        if (!requiresConfig) {
            ResetConfig();
            nextConfig = 0;
        }
        if (!linked) return;
        if (!reportBusy && (reportDevice != RecorderPairing::deviceId || reportAccount != RecorderPairing::accountId)) {
            reportDevice = RecorderPairing::deviceId;
            reportAccount = RecorderPairing::accountId;
            lastRoom = "";
            lastMap = "";
            lastAccounts = "null";
            lastRecording = false;
            presencePossiblyStored = false;
            failures = 0;
            nextReport = 0;
            ResetCandidate();
        }
        string login = ZR_SharePresence ? GameplayCapture::ObservedServerLogin() : "";
        string account = ZR_SharePresence ? InstanceValidation::LocalAccount() : "";
        bool canReport = ZR_SharePresence && Approved(login) && account == RecorderPairing::accountId &&
            InstanceValidation::ValidIdentifier(account);
        string room = canReport ? login : "";
        if (room != observedRoom) {
            observedRoom = room;
            ResetCandidate();
            nextPoll = 0;
            if (failures == 0) nextReport = 0;
        }
        observedAccount = canReport ? account : "";
        string map = canReport ? MapUid() : "";
        if (map != observedMap) {
            ResetCandidate();
            nextPoll = 0;
        }
        observedMap = map;
        observedRecording = canReport && CaptureJournal::sessionId.Length > 0;
        if (canReport) SampleAccounts();
        bool changed = (observedRoom.Length == 0 && presencePossiblyStored) || observedRoom != lastRoom || (observedRoom.Length > 0 &&
            (observedMap != lastMap || observedRecording != lastRecording ||
            stableAccounts != lastAccounts));
        // Changes are event driven. Only a failed attempt preserves retry backoff.
        if (changed && failures == 0) nextReport = 0;
        if (!reportBusy && Time::Now >= nextReport &&
            (changed || (canReport && nextReport > 0))) {
            startnew(Report);
        }
    }
    void Draw() {
        bool needsConfig = ZR_SharePresence || (ZR_Enabled && ZR_AutoArm);
        string configStatus = "unavailable/expired";
        if (!needsConfig) configStatus = "inactive (automatic capture and presence off)";
        else if (!RecorderPairing::IsLinked()) configStatus = "link recorder first";
        else if (ConfigCurrent()) configStatus = "current";
        else if (configBusy) configStatus = "refreshing";
        UI::TextWrapped("Central approvals: " + configStatus);
        UI::TextWrapped("Approved rooms: " + tostring(ConfigCurrent() ? centralRooms.Length : 0) +
            " | approved maps: " + tostring(ConfigCurrent() ? centralMaps.Length : 0));
        UI::TextWrapped(ZR_SharePresence ? "Approved-room presence sharing enabled" : "Approved-room presence sharing disabled");
        UI::TextWrapped(status);
        if (ConfigCurrent() && Approved(GameplayCapture::ObservedServerLogin())) {
            string uid = MapUid();
            if (uid.Length > 0 && !ApprovedMap(uid))
                UI::TextWrapped("Current map is outside central approved maps; capture evidence will be preserved.");
        }
    }
}
