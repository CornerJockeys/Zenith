namespace Journal {
    const uint64 checkpointMs = 15000;
    const uint64 retryMs = 5000;
    Json::Value@ events = Json::Array();
    string id;
    string session;
    string captureKey;
    string category = "Unassigned";
    string savedPath;
    string savedHash;
    string status = "Idle";
    uint revision = 0;
    uint savedCount = 0;
    uint savedBytes = 0;
    uint64 totalBytes = 0;
    uint64 nextSave = 0;
    bool closing = false;
    bool diskError = false;
    bool cleanupWarning = false;
    bool finalized = false;

    bool Active() {
        return session.Length > 0;
    }

    bool KeyExists(const string &in key, const string &in recordingId) {
        if (IO::FileExists(Files::Path(recordingId + "-consent.json")) ||
            IO::FileExists(Files::Path(recordingId + "-receipt.json"))) return true;
        for (uint i = 0; i < Files::categories.Length; i++) {
            auto paths = IO::IndexFolder(Files::Path(Files::categories[i]), false);
            for (uint j = 0; j < paths.Length; j++) {
                if (paths[j].Contains(key + "-") && paths[j].EndsWith(".json")) return true;
            }
        }
        return false;
    }

    bool Start(const string &in label, const string &in kind) {
        if (Active() || label.Length == 0) return false;
        string base = "session-" + tostring(Time::Stamp) + "-" + tostring(Time::Now);
        string key = base;
        string recordingId = Files::RecordingId(key);
        uint suffix = 0;
        while (KeyExists(key, recordingId)) {
            key = base + "-" + tostring(++suffix);
            recordingId = Files::RecordingId(key);
        }
        session = label;
        captureKey = key;
        id = recordingId;
        category = Files::Category(kind);
        @events = Json::Array();
        savedPath = "";
        savedHash = "";
        revision = 0;
        savedCount = 0;
        savedBytes = 0;
        totalBytes = 0;
        nextSave = Time::Now + checkpointMs;
        closing = false;
        diskError = false;
        cleanupWarning = false;
        finalized = false;
        return true;
    }

    Json::Value@ Snapshot() {
        auto journal = Json::Object();
        journal["schemaVersion"] = 1;
        journal["source"] = "zenith-recorder";
        journal["captureEnvironment"] = Config::environment;
        journal["sessionId"] = session;
        journal["captureKey"] = captureKey;
        journal["recordingId"] = id;
        journal["complete"] = closing;
        journal["eventCount"] = events.Length;
        journal["events"] = events;
        return journal;
    }

    bool RetireCheckpoint(const string &in oldPath, const string &in oldHash, Json::Value@ latest) {
        if (oldPath.Length == 0) return true;
        try {
            if (IO::FileExists(Files::Path(id + "-consent.json")) || IO::FileExists(Files::Path(id + "-receipt.json"))) return false;
            if (!IO::FileExists(oldPath)) return true;
            string body = Files::Read(oldPath);
            if (Files::Hash(body) != oldHash) return false;
            auto oldJournal = Json::Parse(body);
            if (IsTrue(oldJournal["complete"]) || !Files::Compatible(oldJournal, latest)) return false;
            IO::Delete(oldPath);
            return !IO::FileExists(oldPath);
        } catch {
            return false;
        }
    }

    bool Save() {
        if (!Active() || events.Length == 0) return false;
        if (!closing && !diskError && events.Length == savedCount) return true;
        try {
            auto snapshot = Snapshot();
            string body = Json::Write(snapshot);
            string path;
            do {
                path = Files::Path(category + "/" + captureKey + "-" + tostring(revision++) + ".json");
            } while (IO::FileExists(path));
            if (!Files::Write(path, body)) {
                diskError = true;
                nextSave = Time::Now + retryMs;
                status = "Recording file write not confirmed; recording remains in memory";
                return false;
            }
            string oldPath = savedPath, oldHash = savedHash;
            savedPath = path;
            savedHash = Files::Hash(body);
            savedCount = events.Length;
            savedBytes = body.Length;
            totalBytes += savedBytes;
            diskError = false;
            status = closing ? "Final recording saved" : "Checkpoint saved";
            if (!RetireCheckpoint(oldPath, oldHash, snapshot)) cleanupWarning = true;
            if (cleanupWarning) status += " | superseded file retained";
            if (closing) {
                finalized = true;
                session = "";
                closing = false;
                Recordings::refreshNeeded = true;
            }
            nextSave = Time::Now + checkpointMs;
            return true;
        } catch {
            diskError = true;
            nextSave = Time::Now + retryMs;
            status = "Could not save recording; recording remains in memory";
            return false;
        }
    }

    void Add(const string &in kind, Json::Value@ payload, bool checkpoint = false) {
        if (!Active() || closing) return;
        auto event = Json::Object();
        event["sequence"] = events.Length;
        event["capturedAtMs"] = tostring(Time::Now);
        event["kind"] = kind;
        event["data"] = payload;
        events.Add(event);
        if (checkpoint) Save();
    }

    void Close() {
        if (!Active()) return;
        if (!closing) {
            Add("capture_stopped", Json::Object());
            closing = true;
        }
        Save();
    }

    void Tick() {
        if (Active() && Time::Now >= nextSave) Save();
    }
}
