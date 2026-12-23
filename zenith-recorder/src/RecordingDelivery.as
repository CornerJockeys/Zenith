// Storage/delivery only. No gameplay hooks or scoring decisions.
namespace RecordingDelivery {
    bool windowOpen = false;
    bool initialized = false;
    bool busy = false;
    bool refreshPending = false;
    const uint UploadLimit = 5 * 1024 * 1024;
    const uint UploadWarning = 4 * 1024 * 1024;
    const uint64 AttributionLifetimeMs = 60000;
    const uint InitialRetrySeconds = 5;
    const uint MaxRetrySeconds = 300;
    string status = "Local recordings";
    const string UncreditedClaim = "@uncredited";
    string attributionRequestId = "";

    class Item {
        string id;
        string path;
        string key;
        string target;
        string team;
        string owner;
        string origin;
        string hash;
        string receipt;
        string sessionLabel;
        string pinnedPath;
        string pinnedHash;
        string capturedKind = "";
        string capturedScope = "";
        string capturedSeason = "";
        bool capturedContextConfirmed = false;
        string attributionOwner = "";
        string attributionDevice = "";
        string attributionAccount = "";
        string attributionTarget = "";
        string attributionScope = "";
        string attributionStatus = "Load available franchise choices";
        uint attributionGeneration = 0;
        uint64 attributionFetchedAt = 0;
        Json::Value@ attributionOptions = Json::Array();
        uint localRevision = 0;
        bool protectedLocal = false;
        bool deliveryPaused = false;
        bool localStateInvalid = false;
        bool manualReupload = false;
        uint64 acknowledgedAt = 0;
        string exportPath = "";
        bool creditKnown = false;
        string creditedTeam = "";
        uint pinnedCount = 0;
        uint pinnedBytes = 0;
        bool pinnedComplete = false;
        uint count = 0;
        uint bytes = 0;
        uint64 retryAt = 0;
        uint delay = InitialRetrySeconds;
        bool complete = false;
        bool consent = false;
        bool declined = false;
        bool archived = false;
        bool blocked = false;
        bool hasMapObservation = false;
        string mode = "matches";
    }
    array<Item@> items;
    string NewId(const string &in seed) {
        // UUIDv8, derived from local capture identity plus installation identity.
        // Not a credential. Collision checks remain local and backend retries are immutable.
        string digest = Crypto::Sha256(seed + "|" + RecorderPairing::deviceId + "|" + tostring(Time::Now) + "|" + tostring(Time::Stamp)).ToLower();
        return digest.SubStr(0, 8) + "-" + digest.SubStr(8, 4) + "-8" + digest.SubStr(13, 3) + "-8" + digest.SubStr(17, 3) + "-" + digest.SubStr(20, 12);
    }
    string Read(const string &in path) {
        IO::File file(path, IO::FileMode::Read);
        return file.ReadToEnd();
    }
    string Sidecar(Item@ item, const string &in suffix) {
        return IO::FromStorageFolder(RecorderBuild::RecordingsRoot + "/" + item.id + "-" + suffix + ".json");
    }
    bool SaveNew(const string &in path, Json::Value@ value) {
        if (IO::FileExists(path)) return false;
        try {
            Json::ToFile(path, value);
            auto check = Json::FromFile(path);
            return Json::Write(check) == Json::Write(value);
        } catch { return false; }
    }
    bool ValidId(const string &in recordingId) {
        if (recordingId.Length != 36) return false;
        for (uint i = 0; i < recordingId.Length; i++) {
            if (i == 8 || i == 13 || i == 18 || i == 23) { if (recordingId[i] != 45) return false; }
            else if (!RecorderPairing::Hex(recordingId.SubStr(i, 1), 1)) return false;
        }
        return true;
    }
    bool Key(const string &in key) {
        if (key.Length == 0 || key.Length > 120 || key == "." || key == "..") return false;
        for (uint i = 0; i < key.Length; i++) {
            uint c = key[i];
            if (!((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c == 45 || c == 46 || c == 95 || c == 58)) return false;
        }
        return true;
    }
    bool Claim(const string &in claim) { return claim == UncreditedClaim || Key(claim); }
    void ClearAttribution(Item@ item) {
        @item.attributionOptions = Json::Array();
        item.attributionFetchedAt = 0;
        item.attributionTarget = "";
        item.attributionScope = "";
        item.attributionOwner = "";
        item.attributionDevice = "";
        item.attributionAccount = "";
        if (!item.consent) item.team = "";
        item.attributionStatus = "Load available franchise choices";
    }
    bool AttributionFresh(Item@ item) {
        return item.mode == "matches" && !item.consent && RecorderPairing::IsLinked() &&
            item.attributionFetchedAt> 0 && Time::Now-item.attributionFetchedAt <= AttributionLifetimeMs &&
            item.attributionTarget == item.target && item.attributionOwner == RecorderPairing::playerTmid &&
            item.attributionDevice == RecorderPairing::deviceId && item.attributionAccount == RecorderPairing::accountId &&
            item.attributionGeneration == RecorderPairing::generation;
    }
    bool Offered(Item@ item) {
        if (!AttributionFresh(item) || !Claim(item.team)) return false;
        for (uint i = 0; i < item.attributionOptions.Length; i++)
            if (SessionDiscovery::Text(item.attributionOptions[i]["claim"]) == item.team) return true;
        return false;
    }
    bool HasMapObservation(Json::Value@ journal) {
        auto events = journal["events"];
        for (uint i = 0; i < events.Length; i++) {
            string kind = SessionDiscovery::Text(events[i]["kind"]);
            if (kind != "map_observed" && kind != "round_begin") continue;
            if (SessionDiscovery::Text(events[i]["data"]["mapUid"]).Length > 0) return true;
        }
        return false;
    }

    // Optional historical metadata only. Never alter raw bytes or treat the
    // captured target as a trusted receipt binding.
    void ReadCaptureHint(Item@ item) {
        try {
            auto journal = Json::FromFile(item.path);
            auto events = journal["events"];
            for (uint i = 0; i < events.Length; i++) {
                if (SessionDiscovery::Text(events[i]["kind"]) != "room_context") continue;
                auto roomContext = events[i]["data"];
                string sessionKind = SessionDiscovery::Text(roomContext["sessionType"]);
                if ((sessionKind != "matches" && sessionKind != "scrims") ||
                    SessionDiscovery::Text(roomContext["requestedSessionId"]) != item.sessionLabel) continue;
                item.capturedKind = sessionKind;
                item.mode = sessionKind;
                auto backendContext = roomContext["backendContext"];
                if (Json::Write(backendContext) != "null" && SessionDiscovery::Text(backendContext["sessionType"]) == sessionKind &&
                    SessionDiscovery::Text(backendContext["sessionId"]) == item.sessionLabel) {
                    item.capturedContextConfirmed = Json::Write(roomContext["backendContextAvailable"]) == "true";
                    item.capturedScope = SessionDiscovery::Text(backendContext["scopeToken"]);
                    item.capturedSeason = SessionDiscovery::Text(backendContext["seasonId"]);
                }
                break;
            }
        } catch {
            // A historical hint is optional; do not leave a half-read context available.
            item.capturedKind = "";
            item.mode = "matches";
            item.capturedContextConfirmed = false;
            item.capturedScope = "";
            item.capturedSeason = "";
        }
    }
    void ValidateAttribution(Json::Value@ response, Json::Value@ options, const string &in target) {
        if (SessionDiscovery::Text(response["schema"]) != "zenith.match-attribution-options.v1" ||
            SessionDiscovery::Text(response["matchId"]) != target ||
            !SessionDiscovery::SeasonAllowed(SessionDiscovery::Text(response["seasonId"])))
            throw("invalid attribution scope");

        if (Json::Write(response["selectionRequired"]) != "true" ||
            Json::Write(response["creditGuaranteed"]) != "false" ||
            Json::Write(response["independentQuorumGuaranteed"]) != "false" ||
            !Json::Write(options).StartsWith("[") || options.Length < 1 || options.Length > 3)
            throw("invalid attribution schema");

        uint uncreditedCount = 0;
        for (uint i = 0; i < options.Length; i++) {
            auto option = options[i];
            string claim = SessionDiscovery::Text(option["claim"]);
            string kind = SessionDiscovery::Text(option["kind"]);
            if (!Claim(claim) || SessionDiscovery::Text(option["label"]).Length == 0)
                throw("invalid option");

            if (claim == UncreditedClaim) {
                if (kind != "uncredited" || Json::Write(option["franchiseKey"]) != "null")
                    throw("invalid uncredited option");
                uncreditedCount++;
            } else if (kind != "franchise" || SessionDiscovery::Text(option["franchiseKey"]) != claim) {
                throw("invalid franchise option");
            }
            for (uint j = 0; j < i; j++) {
                if (SessionDiscovery::Text(options[j]["claim"]) == claim) throw("duplicate option");
            }
        }

        if (uncreditedCount != 1 || Json::Write(response["ambiguous"]) != (options.Length > 2 ? "true" : "false"))
            throw("invalid choice count");
    }

    // The single delivery lock serializes preview, refresh, consent and upload.
    // No attribution response is stored to disk; only the explicitly chosen claim is pinned.
    void FetchAttribution() {
        auto item = Find(attributionRequestId);
        attributionRequestId = "";
        if (item is null) {
            busy = false;
            return;
        }
        ClearAttribution(item);
        item.attributionStatus = "Loading franchise choices...";
        if (item.consent || item.blocked || item.mode != "matches" || !Key(item.target) || !RecorderPairing::IsLinked() ||
            CaptureJournal::sessionId.Length > 0) {
            item.attributionStatus = "Cannot load choices for this recording now";
            busy = false;
            return;
        }
        string target = item.target, owner = RecorderPairing::playerTmid, device = RecorderPairing::deviceId, account = RecorderPairing::accountId;
        uint attempt = RecorderPairing::generation;
        try {
            auto request = Net::HttpRequest();
            request.Url = RecorderBuild::ApiBaseUrl + "/v1/recorder/matches/" + target + "/attribution";
            request.Method = Net::HttpMethod::Get;
            request.Headers["Authorization"] = "Bearer " + RecorderPairing::capability;
            if (!RecorderPairing::SendAndWait(request, attempt, "GET /v1/recorder/matches/{matchId}/attribution")) throw("attribution timeout");
            int code = request.ResponseCode();
            if (code != 200) {
                if (code == 404) item.attributionStatus = "Match not found; check the destination";
                else if (code == 409) item.attributionStatus = "Match or affiliation changed; reload choices";
                else item.attributionStatus = SessionDiscovery::ErrorStatus(code);
                busy = false;
                return;
            }
            string responseBody = request.String();
            if (responseBody.Length > SessionDiscovery::MaxResponse || !RecorderPairing::IsLinked() || attempt != RecorderPairing::generation ||
                owner != RecorderPairing::playerTmid || device != RecorderPairing::deviceId || account != RecorderPairing::accountId ||
                item.target != target || item.mode != "matches" || item.consent || item.blocked || CaptureJournal::sessionId.Length> 0) throw("attribution changed");
            auto response = Json::Parse(responseBody);
            auto options = response["options"];
            ValidateAttribution(response, options, target);
            @item.attributionOptions = options;
            item.attributionScope = tostring(uint64(response["scheduleVersion"]));
            item.attributionOwner = owner;
            item.attributionDevice = device;
            item.attributionAccount = account;
            item.attributionGeneration = attempt;
            item.attributionTarget = target;
            item.attributionFetchedAt = Time::Now;
            item.attributionStatus = options.Length> 2 ? "Multiple franchise options; select one explicitly" : "Select a submission attribution";
        } catch {
            ClearAttribution(item);
            item.attributionStatus = "Choices unavailable; recording retained locally. Reload when connected.";
        }
        busy = false;
    }
    void RequestAttribution(Item@ item) {
        if (busy || item.consent || item.blocked || item.mode != "matches" || !Key(item.target) || !RecorderPairing::IsLinked() ||
            CaptureJournal::sessionId.Length > 0) return;
        busy = true;
        attributionRequestId = item.id;
        startnew(FetchAttribution);
    }
    // Read optional credit from an archive ack or a newer receipt sidecar.
    // Older receipts have no such field; unknown must not be rendered as uncredited.
    void ParseCredit(Item@ item, Json::Value@ response, bool &out known, string &out creditedTeam) {
        known = false;
        creditedTeam = "";
        if (item.mode != "matches") return;
        Json::Value@ credit;
        // Historical receipt files may not include the field.
        try {
            @credit = response["creditedFranchiseKey"];
        } catch {
            return;
        }
        if (credit is null) return;
        if (Json::Write(credit) == "null") {
            known = true;
            return;
        }
        string team = SessionDiscovery::Text(credit);
        if (!Key(team) || team != item.team || item.team == UncreditedClaim)
            throw("invalid credited franchise");
        known = true;
        creditedTeam = team;
    }

    void ReadCredit(Item@ item, Json::Value@ response) {
        bool known;
        string creditedTeam;
        ParseCredit(item, response, known, creditedTeam);
        item.creditKnown = known;
        item.creditedTeam = creditedTeam;
    }
    Item@ Find(const string &in id) {
        for (uint i = 0; i < items.Length; i++) if (items[i].id == id) return items[i];
        return null;
    }
    void LoadConsent(Item@ item, Json::Value@ consent) {
        item.target = string(consent["target"]);
        item.team = string(consent["team"]);
        item.mode = string(consent["mode"]);
        item.owner = string(consent["owner"]);
        item.origin = string(consent["origin"]);
        item.hash = string(consent["sha256"]);
        item.bytes = uint(consent["byteLength"]);

        if (item.origin.Length == 0 || item.owner.Length == 0 || !Key(item.target) ||
            (item.mode != "matches" && item.mode != "scrims") ||
            (item.mode == "matches" && !Claim(item.team)))
            throw("invalid consent destination");

        string body = Read(item.path);
        if (item.hash != Crypto::Sha256(body).ToLower() || item.bytes != body.Length)
            throw("consented evidence differs");
        item.consent = true;
    }

    void LoadReceipt(Item@ item, Json::Value@ receipt) {
        if (!item.consent || string(receipt["sha256"]) != item.hash ||
            uint(receipt["byteLength"]) != item.bytes || string(receipt["receiptId"]).Length == 0 ||
            !bool(receipt["archived"]))
            throw("invalid receipt");
        ReadCredit(item, receipt);
        item.receipt = string(receipt["receiptId"]);
        item.archived = true;
        // Older acknowledgments may lack an age. Such files never qualify for cleanup.
        try { item.acknowledgedAt = uint64(receipt["acknowledgedAt"]); }
        catch { item.acknowledgedAt = 0; }
    }

    void LoadState(Item@ item) {
        try {
            string consentPath = Sidecar(item, "consent");
            if (IO::FileExists(consentPath)) LoadConsent(item, Json::FromFile(consentPath));

            item.declined = IO::FileExists(Sidecar(item, "declined")) && !item.consent;
            string receiptPath = Sidecar(item, "receipt");
            if (IO::FileExists(receiptPath)) LoadReceipt(item, Json::FromFile(receiptPath));
        } catch {
            item.blocked = true;
        }
    }
    // This is a local routing guard, not cryptographic proof of provenance.
    // Older unmarked recordings are accepted only in the original testing root.
    bool CaptureEnvironmentAllowed(Json::Value@ root) {
        auto marker = root["captureEnvironment"];
        if (Json::Write(marker) == "null") return RecorderBuild::IsTesting();
        return SessionDiscovery::Text(marker) == RecorderBuild::Environment;
    }

    // Compatible snapshots must share every event in their common prefix.
    // A completed snapshot cannot have a longer successor under the same recording ID.
    bool Compatible(Json::Value@ firstSnapshot, Json::Value@ secondSnapshot) {
        if (string(firstSnapshot["sessionId"]) != string(secondSnapshot["sessionId"]) ||
           string(firstSnapshot["captureKey"]) != string(secondSnapshot["captureKey"])) return false;
        auto firstEvents = firstSnapshot["events"];
        auto secondEvents = secondSnapshot["events"];
        if ((bool(firstSnapshot["complete"]) && firstEvents.Length < secondEvents.Length) || (bool(secondSnapshot["complete"]) &&
            secondEvents.Length < firstEvents.Length)) return false;
        uint commonEventCount = firstEvents.Length<secondEvents.Length ? firstEvents.Length : secondEvents.Length;
        for (uint i = 0; i < commonEventCount; i++) if (Json::Write(firstEvents[i]) != Json::Write(secondEvents[i])) return false;
        return true;
    }
    void ReadPin(Item@ item) {
        string path = Sidecar(item, "consent");
        if (!IO::FileExists(path)) return;
        try {
            auto consent = Json::FromFile(path);
            item.pinnedHash = string(consent["sha256"]);
            item.pinnedBytes = uint(consent["byteLength"]);
            if (!RecorderPairing::Hex(item.pinnedHash, 64) || item.pinnedBytes == 0) item.blocked = true;
        } catch { item.blocked = true; }
    }
    void ConsiderPin(Item@ item, const string &in path, uint count, bool complete) {
        if (item.pinnedHash.Length == 0) return;
        string bytes = Read(path);
        if (bytes.Length == item.pinnedBytes && Crypto::Sha256(bytes).ToLower() == item.pinnedHash) {
            item.pinnedPath = path;
            item.pinnedCount = count;
            item.pinnedComplete = complete;
        }
    }
    bool IsRecordingFile(const string &in path) {
        if (!path.EndsWith(".json")) return false;
        if (path.EndsWith("-consent.json") || path.EndsWith("-declined.json") ||
            path.EndsWith("-receipt.json") || path.Contains("-local-")) return false;
        return true;
    }

    string LegacyRecordingId(const string &in captureKey) {
        string digest = Crypto::Sha256("legacy:" + captureKey).ToLower();
        return digest.SubStr(0, 8) + "-" + digest.SubStr(8, 4) + "-8" +
            digest.SubStr(13, 3) + "-8" + digest.SubStr(17, 3) + "-" + digest.SubStr(20, 12);
    }

    bool ValidEventSequence(Json::Value@ events, uint expectedCount, bool complete) {
        if (events.Length != expectedCount) return false;
        for (uint i = 0; i < expectedCount; i++) {
            if (uint(events[i]["sequence"]) != i) return false;
        }
        if (!complete) return true;
        return expectedCount > 0 && string(events[expectedCount - 1]["kind"]) == "capture_stopped";
    }

    // Conflicting snapshots block delivery, even if one is longer or final.
    // No evidence is removed by this scan.
    bool ReadSnapshot(const string &in path) {
        auto journal = Json::FromFile(path);
        if (string(journal["source"]) != "zenith-recorder" || uint(journal["schemaVersion"]) != 1) return true;

        string recordingId = string(journal["recordingId"]);
        string captureKey = string(journal["captureKey"]);
        if (!CaptureEnvironmentAllowed(journal) || captureKey.Length == 0) return false;
        if (!ValidId(recordingId)) recordingId = LegacyRecordingId(captureKey);

        uint eventCount = uint(journal["eventCount"]);
        bool complete = bool(journal["complete"]);
        if (!ValidEventSequence(journal["events"], eventCount, complete)) return false;

        string sessionLabel = string(journal["sessionId"]);
        Item@ item = Find(recordingId);
        if (item is null) {
            @item = Item();
            item.id = recordingId;
            item.key = captureKey;
            item.sessionLabel = sessionLabel;
            if (Key(sessionLabel)) item.target = sessionLabel;
            items.InsertLast(item);
            ReadPin(item);
        }
        if (item.key != captureKey || item.sessionLabel != sessionLabel) {
            item.blocked = true;
            return true;
        }
        if (item.path.Length > 0 && !Compatible(Json::FromFile(item.path), journal)) {
            item.blocked = true;
            return true;
        }
        ConsiderPin(item, path, eventCount, complete);
        bool newer = eventCount > item.count;
        bool finalizedVersion = eventCount == item.count && complete && !item.complete;
        if (item.path.Length == 0 || newer || finalizedVersion) {
            item.path = path;
            item.count = eventCount;
            item.complete = complete;
        }
        return true;
    }

    // Surface orphan consent/acknowledgment even when all snapshots are missing.
    void ReadOrphanSidecar(const string &in path) {
        string suffix = "";
        if (path.EndsWith("-consent.json")) suffix = "-consent.json";
        else if (path.EndsWith("-receipt.json")) suffix = "-receipt.json";
        if (suffix.Length == 0 || path.Length < 36 + suffix.Length) return;

        string recordingId = path.SubStr(path.Length - suffix.Length - 36, 36);
        if (!ValidId(recordingId) || Find(recordingId) !is null) return;
        Item@ orphan = Item();
        orphan.id = recordingId;
        orphan.sessionLabel = "Missing recording bytes";
        orphan.blocked = true;
        items.InsertLast(orphan);
    }

    void RestoreLocalState(Item@ item, const array<string> &in paths, const array<string> &in misplacedIds) {
        for (uint i = 0; i < misplacedIds.Length; i++) {
            if (misplacedIds[i] == item.id) item.blocked = true;
        }
        LocalRecordingManager::Load(item, paths);
        // Consent pins exact bytes; a more recent snapshot is not a replacement.
        if (item.pinnedHash.Length > 0) {
            if (item.pinnedPath.Length == 0) {
                item.blocked = true;
            } else {
                item.path = item.pinnedPath;
                item.count = item.pinnedCount;
                item.complete = item.pinnedComplete;
            }
        }
        if (item.path.Length == 0) return;
        item.hasMapObservation = HasMapObservation(Json::FromFile(item.path));
        ReadCaptureHint(item);
        LoadState(item);
    }

    void Refresh() {
        if (busy || CaptureJournal::sessionId.Length > 0) {
            refreshPending = true;
            return;
        }
        refreshPending = false;
        items.Resize(0);
        uint invalidSnapshots = 0;
        try {
            array<string> paths;
            array<string> misplacedIds;
            RecordingFolders::Scan(paths, misplacedIds);
            for (uint i = 0; i < paths.Length; i++) {
                if (!IsRecordingFile(paths[i])) continue;
                try {
                    if (!ReadSnapshot(paths[i])) invalidSnapshots++;
                } catch {
                    // A malformed file stays on disk; continue inspecting other files.
                    invalidSnapshots++;
                }
            }
            for (uint i = 0; i < paths.Length; i++) ReadOrphanSidecar(paths[i]);
            for (uint i = 0; i < items.Length; i++) RestoreLocalState(items[i], paths, misplacedIds);
            status = "Local recordings: " + tostring(items.Length) +
                "; unreadable or invalid files retained: " + tostring(invalidSnapshots);
        } catch {
            for (uint i = 0; i < items.Length; i++) items[i].blocked = true;
            status = "Could not scan local recordings; delivery paused";
        }
    }

    bool CanConsent(Item@ item) {
        if (busy || item.blocked || !item.hasMapObservation || item.localStateInvalid || item.consent) return false;
        if (!RecorderPairing::IsLinked() || !Key(item.target)) return false;
        if (CaptureJournal::sessionId.Length > 0) return false;
        if (item.mode == "matches") return Offered(item);
        return item.mode == "scrims";
    }

    void Confirm(Item@ item) {
        if (!CanConsent(item)) return;
        try {
            string body = Read(item.path);
            if (body.Length == 0 || body.Length > UploadLimit) {
                status = "Recording exceeds upload limit or is empty; retained locally";
                return;
            }
            auto consent = Json::Object();
            consent["target"] = item.target;
            consent["team"] = item.mode == "matches" ? item.team : "";
            consent["mode"] = item.mode;
            // Preview scope is a historical consent hint, not a server credit grant.
            if (item.mode == "matches") consent["attributionScheduleVersion"] = item.attributionScope;
            consent["owner"] = RecorderPairing::playerTmid;
            consent["origin"] = RecorderBuild::ApiBaseUrl;
            consent["sha256"] = Crypto::Sha256(body).ToLower();
            consent["byteLength"] = body.Length;
            if (!SaveNew(Sidecar(item, "consent"), consent)) {
                status = "Could not persist consent; no upload started";
                return;
            }
            LoadState(item);
            item.retryAt = 0;
            item.delay = InitialRetrySeconds;
        } catch {
            status = "Consent could not be saved; recording retained";
        }
    }

    void Decline(Item@ item) {
        if (busy || item.consent || item.blocked || item.declined) return;
        auto decision = Json::Object();
        decision["declined"] = true;
        if (SaveNew(Sidecar(item, "declined"), decision)) item.declined = true;
        else status = "Could not save decline decision; no upload started";
    }

    bool DeliveryReady(Item@ item) {
        if (!item.consent || !item.hasMapObservation || item.blocked || item.localStateInvalid) return false;
        if (Time::Stamp < item.retryAt) return false;
        if (item.owner != RecorderPairing::playerTmid || item.origin != RecorderBuild::ApiBaseUrl) return false;
        if (item.archived) return item.manualReupload;
        return !item.deliveryPaused;
    }

    Item@ Next() {
        for (uint i = 0; i < items.Length; i++) {
            if (DeliveryReady(items[i])) return items[i];
        }
        return null;
    }

    void ValidateArchiveAck(Item@ item, Json::Value@ acknowledgment) {
        if (string(acknowledgment["status"]) != "archived" || !bool(acknowledgment["archived"]) ||
            string(acknowledgment["sha256"]) != item.hash || uint(acknowledgment["byteLength"]) != item.bytes ||
            string(acknowledgment["receiptId"]).Length == 0)
            throw("invalid acknowledgment");
    }

    void ConfirmReupload(Item@ item, Json::Value@ acknowledgment) {
        if (string(acknowledgment["receiptId"]) != item.receipt)
            throw("retry returned different receipt");

        bool creditKnown;
        string creditedTeam;
        ParseCredit(item, acknowledgment, creditKnown, creditedTeam);
        if (item.creditKnown && creditKnown && item.creditedTeam != creditedTeam)
            throw("retry credit differs");

        // Validation never changes the original acknowledgment or its credit.
        status = "Original receipt confirmed again; archive acknowledgment unchanged";
    }

    void SaveArchiveAck(Item@ item, Json::Value@ acknowledgment) {
        auto receipt = Json::Object();
        receipt["acknowledgedAt"] = Time::Stamp;
        receipt["archived"] = true;
        receipt["sha256"] = item.hash;
        receipt["byteLength"] = item.bytes;
        receipt["receiptId"] = string(acknowledgment["receiptId"]);

        bool creditKnown;
        string creditedTeam;
        ParseCredit(item, acknowledgment, creditKnown, creditedTeam);
        if (creditKnown) {
            if (creditedTeam.Length > 0) receipt["creditedFranchiseKey"] = creditedTeam;
            else receipt["creditedFranchiseKey"] = Json::Value();
        }
        if (!SaveNew(Sidecar(item, "receipt"), receipt)) throw("could not persist receipt");
        LoadState(item);
        if (item.blocked || !item.archived) throw("saved receipt could not be verified");
        item.delay = InitialRetrySeconds;
        item.retryAt = 0;
        status = "Archive confirmed; original recording retained";
    }

    void ScheduleUploadRetry(Item@ item, bool reupload) {
        item.retryAt = Time::Stamp + item.delay;
        item.delay = Math::Min(item.delay * 2, MaxRetrySeconds);
        if (reupload) status = "Re-upload not confirmed; saved acknowledgment unchanged";
        else if (item.blocked) status = "Recording needs review; local evidence retained";
        else if (item.deliveryPaused) status = "Delivery paused; inspect destination or retry explicitly";
        else status = "Delivery not confirmed; retry scheduled";
    }

    void Upload() {
        if (!RecorderPairing::IsLinked() || CaptureJournal::sessionId.Length > 0) {
            busy = false;
            return;
        }
        auto item = Next();
        if (item is null) {
            busy = false;
            return;
        }

        bool reupload = item.archived && item.manualReupload;
        item.manualReupload = false;
        status = reupload ? "Re-uploading original recording with same UUID..." : "Uploading recording...";
        try {
            string recordingBytes = Read(item.path);
            if (recordingBytes.Length != item.bytes || Crypto::Sha256(recordingBytes).ToLower() != item.hash) {
                item.blocked = true;
                throw("local evidence changed");
            }

            auto request = Net::HttpRequest();
            request.Url = RecorderBuild::ApiBaseUrl + "/v1/recorder/" + item.mode + "/" + item.target + "/recordings";
            request.Method = Net::HttpMethod::Post;
            request.Headers["Content-Type"] = "application/json";
            request.Headers["Authorization"] = "Bearer " + RecorderPairing::capability;
            request.Headers["X-Recording-Id"] = item.id;
            request.Headers["X-Recording-Filename"] = item.id + ".json";
            if (item.mode == "matches") request.Headers["X-Franchise-Key"] = item.team;
            uint attempt = RecorderPairing::generation;
            string token = RecorderPairing::capability;
            string device = RecorderPairing::deviceId;
            string account = RecorderPairing::accountId;
            request.Body = recordingBytes;
            if (!RecorderPairing::SendAndWait(request, attempt, item.mode == "matches" ? "POST /v1/recorder/matches/{sessionId}/recordings" : "POST /v1/recorder/scrims/{sessionId}/recordings"))
                throw("upload transport not confirmed");
            if (attempt != RecorderPairing::generation || device != RecorderPairing::deviceId ||
                account != RecorderPairing::accountId || item.owner != RecorderPairing::playerTmid)
                throw("upload not confirmed for current identity");

            int code = request.ResponseCode();
            if (code == 401) {
                if (token == RecorderPairing::capability) {
                    RecorderPairing::capability = "";
                    RecorderPairing::expiresAt = 0;
                }
                throw("renewal required");
            }
            if (code != 200) {
                if (!reupload && code >= 400 && code < 500 && code != 408 && code != 429)
                    LocalRecordingManager::Set(item, item.protectedLocal, true);
                throw("upload not confirmed");
            }

            string responseBody = request.String();
            if (responseBody.Length > SessionDiscovery::MaxResponse) throw("acknowledgment too large");
            auto acknowledgment = Json::Parse(responseBody);
            ValidateArchiveAck(item, acknowledgment);
            if (reupload) ConfirmReupload(item, acknowledgment);
            else SaveArchiveAck(item, acknowledgment);
        } catch {
            ScheduleUploadRetry(item, reupload);
        }
        busy = false;
    }

    void Tick() {
        if (!initialized) {
            initialized = true;
            Refresh();
        }
        if (refreshPending && !busy && CaptureJournal::sessionId.Length == 0) Refresh();
        if (!busy && CaptureJournal::sessionId.Length == 0 && RecorderPairing::IsLinked() && Next() !is null) {
            busy = true;
            startnew(Upload);
        }
    }
    string RecordingStatus(Item@ item) {
        if (item.blocked) return "Needs review";
        if (!item.hasMapObservation) return "Local only - no map observed";
        if (item.archived) return "Archive confirmed";
        if (item.consent) return "Queued";
        if (item.declined) return "Kept locally";
        return "Awaiting consent";
    }

    void DrawSavedConsent(Item@ item) {
        if (!item.consent) return;
        UI::TextWrapped("Consented destination: " + item.mode + " / " + item.target);
        if (item.mode == "matches") {
            UI::TextWrapped("Consented claim: " + (item.team == UncreditedClaim ? "Uncredited evidence" : item.team));
            if (item.archived) {
                string creditLabel = "Uncredited";
                if (!item.creditKnown) creditLabel = "Unknown (older acknowledgment)";
                else if (item.creditedTeam.Length > 0) creditLabel = item.creditedTeam;
                UI::TextWrapped("Recorded credit: " + creditLabel + " - not verification");
            }
        }
        if (item.owner != RecorderPairing::playerTmid || item.origin != RecorderBuild::ApiBaseUrl)
            UI::TextWrapped("Saved consent belongs to a different linked identity or environment; no upload.");
    }

    void DrawAttribution(Item@ item) {
        if (RecorderPairing::IsLinked() && Key(item.target) && UI::Button("Load franchise choices"))
            RequestAttribution(item);
        UI::TextWrapped(item.attributionStatus);
        if (busy || !AttributionFresh(item)) {
            if (item.attributionFetchedAt > 0)
                UI::TextWrapped("Choices expired or identity changed; reload before consenting.");
            return;
        }
        UI::TextWrapped("Current schedule revision: " + item.attributionScope);
        if (item.capturedScope.Length > 0 && item.capturedKind == "matches" &&
            item.capturedScope != item.attributionScope)
            UI::TextWrapped("WARNING: Capture revision differs from current match. Evidence may need review.");

        for (uint i = 0; i < item.attributionOptions.Length; i++) {
            auto option = item.attributionOptions[i];
            string claim = SessionDiscovery::Text(option["claim"]);
            UI::PushID(claim);
            if (UI::Button((item.team == claim ? "Selected: " : "Select: ") + SessionDiscovery::Text(option["label"])))
                item.team = claim;
            UI::TextWrapped(SessionDiscovery::Text(option["basis"]));
            UI::PopID();
        }
        UI::TextWrapped("Credit is checked again at submission. Uncredited evidence cannot satisfy either team's quorum.");
    }

    void DrawConsentControls(Item@ item) {
        if (item.consent || !item.hasMapObservation || item.blocked || item.localStateInvalid ||
            busy || CaptureJournal::sessionId.Length > 0) return;
        if (UI::Button(item.mode == "matches" ? "Type: Match" : "Type: Scrim")) {
            item.mode = item.mode == "matches" ? "scrims" : "matches";
            ClearAttribution(item);
        }
        string target = UI::InputText(item.mode == "matches" ? "Match ID" : "Scrim ID", item.target);
        if (target != item.target) {
            item.target = target;
            ClearAttribution(item);
        }
        if (item.target != item.sessionLabel || (item.capturedKind.Length > 0 && item.mode != item.capturedKind))
            UI::TextWrapped("WARNING: Destination differs from capture label/type. Verify before consenting; original evidence is unchanged.");

        if (item.mode == "matches") DrawAttribution(item);
        else UI::TextWrapped("Scrim submission has no franchise claim; participant authorization is checked by the backend.");

        if (!busy && RecorderPairing::IsLinked() && Key(item.target) && (item.mode == "scrims" || Offered(item))) {
            UI::TextWrapped("Submit original recording bytes to " + item.mode + " / " +
                item.target + " as " + RecorderPairing::playerTmid + "?");
            if (UI::Button("Confirm submission")) Confirm(item);
        } else {
            UI::TextWrapped("Recording remains local until valid destination, linked account and required attribution are selected.");
        }
        if (!busy && UI::Button("Do not upload")) Decline(item);
    }

    void DrawRecording(Item@ item) {
        UI::PushID(item.id);
        UI::Separator();
        UI::Text(item.id + " - " + (item.complete ? "Finalized" : "Recovered checkpoint"));
        UI::TextWrapped("Session: " + item.sessionLabel + " | events: " + tostring(item.count));
        UI::Text(RecordingStatus(item));
        if (item.path.Length > 0 && UI::Button("Copy local file path")) IO::SetClipboard(item.path);
        LocalRecordingManager::Draw(item);
        if (item.blocked) UI::TextWrapped("Conflicting or missing evidence/consent. Originals retained; no automatic upload.");
        else if (!item.hasMapObservation) UI::TextWrapped("No map observed; retained locally for export, not eligible for upload.");
        DrawSavedConsent(item);
        ReceiptTracking::Draw(item);
        DrawConsentControls(item);
        UI::PopID();
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - Recordings", windowOpen)) {
            UI::Text("Recorder environment: " + RecorderBuild::Environment);
            UI::TextWrapped(status);
            if (!busy && UI::Button("Refresh recordings")) Refresh();
            LocalRecordingManager::DrawSettings();
            for (uint i = 0; i < items.Length; i++) DrawRecording(items[i]);
        }
        UI::End();
    }
}
