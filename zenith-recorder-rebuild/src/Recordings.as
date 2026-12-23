namespace Recordings {
    class Entry {
        string id;
        string path;
        string scannedHash;
        string pinnedPath;
        string session;
        string kind = "matches";
        string target;
        string capturedKind;
        string capturedScope;
        string claim;
        uint count = 0;
        bool complete = false;
        bool hasMap = false;
        bool blocked = false;
        bool declined = false;
        bool protectedLocal = false;
        bool paused = false;
        bool stateInvalid = false;
        uint stateRevision = 0;
        Json::Value@ consent = Json::Value();
        Json::Value@ receipt = Json::Value();
        uint64 retryAt = 0;
        uint retrySeconds = 5;
        bool reupload = false;
        string exportPath;

        string Sidecar(const string &in suffix) {
            return Files::Path(id + "-" + suffix + ".json");
        }

        bool Consented() { return !IsNull(consent); }
        bool Archived() { return !IsNull(receipt); }
        bool Owned() {
            return Consented() && Account::Linked() &&
                Text(consent["owner"]) == Account::owner && Text(consent["origin"]) == Config::apiOrigin;
        }
    }

    array<Entry@> entries;
    bool refreshNeeded = true;
    bool windowOpen = false;
    string status = "Local recordings";

    Entry@ Find(const string &in id) {
        for (uint i = 0; i < entries.Length; i++) if (entries[i].id == id) return entries[i];
        return null;
    }

    bool ExactBytes(Entry@ entry, const string &in contents) {
        if (!entry.Consented()) return false;
        return contents.Length == uint(entry.consent["byteLength"]) &&
            Files::Hash(contents) == Text(entry.consent["sha256"]);
    }

    bool ValidConsent(Json::Value@ consent) {
        string kind = Text(consent["mode"]);
        return Text(consent["origin"]) == Config::apiOrigin && IsKey(Text(consent["owner"]), false) &&
            IsKind(kind) && IsKey(Text(consent["target"])) &&
            (kind == "scrims" || IsClaim(Text(consent["team"]))) &&
            IsHex(Text(consent["sha256"]), 64) && uint(consent["byteLength"]) > 0 &&
            uint(consent["byteLength"]) <= Config::uploadLimit;
    }

    void ReadConsent(Entry@ entry) {
        string path = entry.Sidecar("consent");
        if (!IO::FileExists(path)) return;
        auto consent = Json::FromFile(path);
        if (!ValidConsent(consent)) {
            entry.blocked = true;
            return;
        }
        @entry.consent = consent;
    }

    Entry@ GetEntry(const string &in id) {
        auto existing = Find(id);
        if (existing !is null) return existing;
        auto entry = Entry();
        entry.id = id;
        entries.InsertLast(entry);
        try { ReadConsent(entry); }
        catch { entry.blocked = true; }
        return entry;
    }

    bool AddSnapshot(const string &in path) {
        string bytes = Files::Read(path);
        auto journal = Json::Parse(bytes);
        if (!Files::ValidJournal(journal)) return false;
        auto entry = GetEntry(Text(journal["recordingId"]));
        if (entry.path.Length > 0 && !Files::Compatible(Json::FromFile(entry.path), journal)) {
            entry.blocked = true;
            return true;
        }
        if (entry.Consented() && ExactBytes(entry, bytes)) entry.pinnedPath = path;
        uint count = uint(journal["eventCount"]);
        bool complete = IsTrue(journal["complete"]);
        if (entry.path.Length == 0 || count > entry.count || (count == entry.count && complete && !entry.complete)) {
            entry.path = path;
            entry.count = count;
            entry.complete = complete;
        }
        return true;
    }

    void ReadCapture(Entry@ entry) {
        string bytes = Files::Read(entry.path);
        entry.scannedHash = Files::Hash(bytes);
        auto journal = Json::Parse(bytes);
        entry.session = Text(journal["sessionId"]);
        entry.count = uint(journal["eventCount"]);
        entry.complete = IsTrue(journal["complete"]);
        if (IsKey(entry.session)) entry.target = entry.session;
        auto events = journal["events"];
        for (uint i = 0; i < events.Length; i++) {
            string kind = Text(events[i]["kind"]);
            auto payload = events[i]["data"];
            if ((kind == "round_begin" || kind == "map_observed") && Text(payload["mapUid"]).Length > 0)
                entry.hasMap = true;
            if (kind != "room_context" || Text(payload["requestedSessionId"]) != entry.session) continue;
            string captureKind = Text(payload["sessionType"]);
            if (!IsKind(captureKind)) continue;
            entry.capturedKind = captureKind;
            entry.kind = captureKind;
            if (IsTrue(payload["backendContextAvailable"])) entry.capturedScope = Text(payload["backendContext"]["scopeToken"]);
        }
    }

    bool ValidCredit(Entry@ entry, Json::Value@ response) {
        if (entry.kind != "matches") return true;
        auto credit = response["creditedFranchiseKey"];
        if (IsNull(credit)) return true;
        string credited = Text(credit);
        return IsKey(credited) && credited == entry.claim && entry.claim != Config::uncredited;
    }

    bool ValidReceipt(Entry@ entry, Json::Value@ receipt) {
        return entry.Consented() && IsTrue(receipt["archived"]) && IsKey(Text(receipt["receiptId"])) &&
            uint(receipt["byteLength"]) == uint(entry.consent["byteLength"]) &&
            Text(receipt["sha256"]) == Text(entry.consent["sha256"]) && ValidCredit(entry, receipt);
    }

    void Restore(Entry@ entry, const array<string> &in rootPaths) {
        if (entry.path.Length == 0) {
            entry.session = "Missing recording bytes";
            entry.blocked = true;
            return;
        }
        if (entry.Consented()) {
            if (entry.pinnedPath.Length == 0) {
                entry.blocked = true;
                return;
            }
            entry.path = entry.pinnedPath;
        }
        ReadCapture(entry);
        if (entry.Consented()) {
            entry.kind = Text(entry.consent["mode"]);
            entry.target = Text(entry.consent["target"]);
            entry.claim = Text(entry.consent["team"]);
        }
        entry.declined = !entry.Consented() && IO::FileExists(entry.Sidecar("declined"));
        string receiptPath = entry.Sidecar("receipt");
        if (IO::FileExists(receiptPath)) {
            auto receipt = Json::FromFile(receiptPath);
            if (!ValidReceipt(entry, receipt)) entry.blocked = true;
            else @entry.receipt = receipt;
        }
        LocalState::Load(entry, rootPaths);
    }

    string SidecarId(const string &in path, const string &in suffix) {
        if (!path.EndsWith(suffix) || path.Length < 36 + suffix.Length) return "";
        string id = path.SubStr(path.Length - suffix.Length - 36, 36);
        return Files::IsRecordingId(id) ? id : "";
    }

    bool MisplacedSidecar(const string &in path) {
        string id = SidecarId(path, "-consent.json");
        if (id.Length == 0) id = SidecarId(path, "-receipt.json");
        if (id.Length == 0) id = SidecarId(path, "-declined.json");
        if (id.Length == 0 && path.Contains("-local-")) {
            auto parts = path.Split("-local-");
            if (parts.Length == 2 && parts[0].Length >= 36) {
                string candidate = parts[0].SubStr(parts[0].Length - 36, 36);
                if (Files::IsRecordingId(candidate)) id = candidate;
            }
        }
        if (id.Length == 0) return false;
        auto entry = GetEntry(id);
        entry.blocked = true;
        return true;
    }

    void FindOrphan(const string &in path) {
        string id = SidecarId(path, "-consent.json");
        if (id.Length == 0) id = SidecarId(path, "-receipt.json");
        if (id.Length > 0 && Find(id) is null) {
            auto entry = GetEntry(id);
            entry.blocked = true;
        }
    }

    void Refresh() {
        if (Delivery::busy || Journal::Active()) {
            refreshNeeded = true;
            return;
        }
        refreshNeeded = false;
        entries.Resize(0);
        Delivery::ClearChoices();
        uint invalid = 0;
        try {
            for (uint c = 0; c < Files::categories.Length; c++) {
                auto paths = IO::IndexFolder(Files::Path(Files::categories[c]), false);
                for (uint i = 0; i < paths.Length; i++) {
                    string path = paths[i];
                    if (!path.EndsWith(".json")) continue;
                    if (MisplacedSidecar(path)) {
                        invalid++;
                        continue;
                    }
                    try {
                        if (!AddSnapshot(path)) invalid++;
                    } catch {
                        invalid++;
                    }
                }
            }
            auto rootPaths = IO::IndexFolder(IO::FromStorageFolder(Config::root), false);
            for (uint i = 0; i < rootPaths.Length; i++) FindOrphan(rootPaths[i]);
            for (uint i = 0; i < entries.Length; i++) {
                try { Restore(entries[i], rootPaths); }
                catch { entries[i].blocked = true; }
            }
            status = "Recordings: " + tostring(entries.Length) + " | invalid files retained: " + tostring(invalid);
        } catch {
            for (uint i = 0; i < entries.Length; i++) entries[i].blocked = true;
            status = "Recording scan failed; delivery blocked";
        }
    }

    void Export(Entry@ entry) {
        if (entry.blocked || entry.path.Length == 0) return;
        try {
            string bytes = Files::Read(entry.path);
            if (bytes.Length == 0 || entry.scannedHash != Files::Hash(bytes) || (entry.Consented() && !ExactBytes(entry, bytes))) {
                status = "Export not confirmed: original bytes changed";
                return;
            }
            string category = Files::Category(entry.Consented() ? entry.kind : entry.capturedKind);
            Files::MakeFolder(Config::exports);
            Files::MakeFolder(Config::exports + "/" + category);
            string path = IO::FromStorageFolder(Config::exports + "/" + category + "/" + entry.id + "-" + Files::Hash(bytes) + ".json");
            if (!IO::FileExists(path) && !Files::Write(path, bytes)) {
                status = "Export write failed";
                return;
            }
            if (Files::Read(path) != bytes) {
                status = "Export bytes differ; original retained";
                return;
            }
            entry.exportPath = path;
            status = "Exact JSON export verified";
        } catch {
            status = "Export failed; original retained";
        }
    }

    string State(Entry@ entry) {
        if (entry.blocked || entry.stateInvalid) return "Needs review";
        if (!entry.hasMap) return "Local only - no map observed";
        if (entry.Archived()) return "Archive confirmed";
        if (entry.paused) return "Delivery paused";
        if (entry.Consented()) return "Queued";
        return entry.declined ? "Kept locally" : "Awaiting consent";
    }

    void DrawEntry(Entry@ entry) {
        UI::PushID(entry.id);
        UI::Separator();
        UI::TextWrapped((entry.complete ? "Finalized: " : "Recovered: ") + entry.session);
        UI::TextWrapped(entry.id + " | " + tostring(entry.count) + " events | " + State(entry));
        if (entry.path.Length > 0 && UI::Button("Copy local file path")) IO::SetClipboard(entry.path);
        if (entry.exportPath.Length > 0 && UI::Button("Copy export path")) IO::SetClipboard(entry.exportPath);
        if (entry.protectedLocal) UI::Text("Protected locally");
        if (!Delivery::busy && !Journal::Active() && !entry.blocked && entry.path.Length > 0) {
            if (!entry.stateInvalid && UI::Button(entry.protectedLocal ? "Remove protection" : "Protect recording"))
                LocalState::Save(entry, !entry.protectedLocal, entry.paused);
            if (UI::Button("Export exact JSON copy")) Export(entry);
        }
        if (entry.blocked || entry.stateInvalid) UI::TextWrapped("Conflicting, missing or invalid local state. No automatic delivery.");
        Delivery::Draw(entry);
        Receipts::Draw(entry);
        UI::PopID();
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - Recordings", windowOpen)) {
            UI::TextWrapped(status);
            if (!Delivery::busy && UI::Button("Refresh recordings")) Refresh();
            UI::Text("Recordings are retained locally; no automatic archive deletion.");
            for (uint i = 0; i < entries.Length; i++) DrawEntry(entries[i]);
        }
        UI::End();
    }
}
