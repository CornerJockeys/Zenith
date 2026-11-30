// Immutable local checkpoint files: a failed write cannot overwrite a prior checkpoint.
// Capture is independent of authentication, transport and official round classification.
namespace CaptureJournal {
    Json::Value@ records = Json::Array();
    string sessionId = "";
    string fileName = "";
    string captureKey = "";
    string captureFolder = "Unassigned";
    uint nextSequence = 0;
    string recordingId = "";
    uint checkpointNumber = 0;
    uint persistedCount = 0;
    uint lastSavedBytes = 0;
    uint64 totalWrittenBytes = 0;
    bool diskError = false;
    bool finalized = false;
    string status = "Idle";

    bool Start(const string &in newSessionId, const string &in boundKind = "") {
        if (sessionId.Length > 0) {
            status = "Existing recording must be closed first";
            return false;
        }
        if (newSessionId.Length == 0) return false;
        closingRequested = false;
        sessionId = newSessionId;
        nextSequence = 0;
        checkpointNumber = 0;
        persistedCount = 0;
        lastSavedBytes = 0;
        totalWrittenBytes = 0;
        nextCheckpointAt = Time::Now + 15000;
        diskError = false;
        finalized = false;
        @records = Json::Array();
        captureFolder = RecordingFolders::Category(boundKind);
        string prefix = "ZenithRecorder/session-" + tostring(Time::Stamp) + "-" + tostring(Time::Now);
        captureKey = prefix;
        uint suffix = 0;
        while (RecordingFolders::CheckpointExists(captureKey + "-0.json")) {
            captureKey = prefix + "-" + tostring(++suffix);
        }
        fileName = "";
        recordingId = "";
        try {
            RecordingFolders::Ensure("ZenithRecorder",captureFolder);
        } catch {}
        recordingId = RecordingDelivery::NewId(captureKey);
        Flush();
        return true;
    }

    bool Flush(bool closing = false) {
        if (sessionId.Length == 0 || finalized) return false;
        if (!closing && fileName.Length > 0 && persistedCount == records.Length) return true;
        auto root = Json::Object();
        root["schemaVersion"] = 1;
        root["source"] = "zenith-recorder";
        root["sessionId"] = sessionId;
        root["captureKey"] = captureKey;
        root["recordingId"] = recordingId;
        root["complete"] = closing;
        root["eventCount"] = records.Length;
        root["events"] = records;
        string candidate;
        do {
            candidate = RecordingFolders::CapturePath(captureKey + "-" + tostring(checkpointNumber++) + ".json",captureFolder);
        } while (IO::FileExists(IO::FromStorageFolder(candidate)));
        try {
            RecordingFolders::Ensure("ZenithRecorder",captureFolder);
            string path = IO::FromStorageFolder(candidate);
            Json::ToFile(path, root);
            auto check = Json::FromFile(path);
            if (string(check["captureKey"]) != captureKey ||
                uint(check["eventCount"]) != records.Length ||
                check["events"].Length != records.Length ||
                bool(check["complete"]) != closing ||
                string(check["recordingId"]) != recordingId ||
                Json::Write(check["events"]) != Json::Write(records)) {
                throw("checkpoint readback failed");
            }
            string verifiedBody = RecordingDelivery::Read(path);
            if (verifiedBody.Length == 0) throw("checkpoint bytes unavailable");
            lastSavedBytes = verifiedBody.Length;
            totalWrittenBytes += lastSavedBytes;
            fileName = candidate;
            persistedCount = records.Length;
            diskError = false;
            finalized = closing;
            status = closing ? "Final recording saved" : "Checkpoint saved";
            if (lastSavedBytes > RecordingDelivery::UploadLimit) status += " - exceeds upload limit; retained locally";
            else if (lastSavedBytes >= RecordingDelivery::UploadWarning) status += " - approaching upload limit";
            return true;
        } catch {
            diskError = true;
            status = "Recording write failed - evidence retained in memory";
            return false;
        }
    }

    void Append(const string &in kind, Json::Value@ payload) {
        if (sessionId.Length == 0 || finalized || closingRequested) return;
        auto record = Json::Object();
        record["sequence"] = int(nextSequence++);
        record["kind"] = kind;
        record["capturedAtMs"] = tostring(Time::Now);
        record["data"] = payload;
        records.Add(record);
        // Player finishes and later scoring observations are durability boundaries, independently of map/round rollover.
        if (kind == "session_open" || kind == "round_end" || kind == "round_interrupted" || kind == "podium" || kind == "finish_observation" || kind == "finish_score_observation" || kind == "finish_confirmation" || kind == "respawn_observation" || kind == "finish_order_observation" || kind == "race_context_observation" || kind == "player_not_observed") Flush();
    }

    uint64 nextCheckpointAt = 0;
    void Tick() {
        if (sessionId.Length == 0 || Time::Now < nextCheckpointAt) return;
        nextCheckpointAt = Time::Now + (diskError ? 5000 : 15000);
        if (closingRequested) Close();
        else if (diskError || persistedCount != records.Length) Flush();
    }

    bool closingRequested = false;
    void Close() {
        if (sessionId.Length == 0) return;
        if (!closingRequested) {
            auto end = Json::Object();
            Append("capture_stopped", end);
            closingRequested = true;
        }
        if (Flush(true)) {
            sessionId = "";
            closingRequested = false;
            RecordingDelivery::refreshPending = true;
        }
    }
}
