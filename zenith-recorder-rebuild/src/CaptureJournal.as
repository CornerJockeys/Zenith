// Rolling verified local checkpoints: write a new candidate before retiring a superseded snapshot.
// Capture is independent of authentication, transport and official round classification.
namespace CaptureJournal {
    Json::Value@ records = Json::Array();
    string sessionId = "";
    string fileName = "";
    string savedHash = "";
    bool cleanupWarning = false;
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
    const uint64 CheckpointIntervalMs = 15000;
    const uint64 DiskRetryIntervalMs = 5000;

    bool Start(const string &in newSessionId, const string &in boundKind = "") {
        if (sessionId.Length > 0) {
            status = "Existing recording must be closed first";
            return false;
        }
        if (newSessionId.Length == 0) return false;
        string prefix = "ZenithRecorder/session-" + tostring(Time::Stamp) + "-" + tostring(Time::Now);
        string nextCaptureKey = prefix;
        string nextRecordingId;
        try {
            uint suffix = 0;
            while (RecordingFolders::CheckpointExists(nextCaptureKey + "-0.json")) {
                nextCaptureKey = prefix + "-" + tostring(++suffix);
            }
            nextRecordingId = RecordingDelivery::NewId(nextCaptureKey);
        } catch {
            status = "Could not prepare recording identity; no new capture started";
            return false;
        }

        closingRequested = false;
        sessionId = newSessionId;
        nextSequence = 0;
        checkpointNumber = 0;
        persistedCount = 0;
        lastSavedBytes = 0;
        totalWrittenBytes = 0;
        nextCheckpointAt = Time::Now + CheckpointIntervalMs;
        diskError = false;
        finalized = false;
        @records = Json::Array();
        captureFolder = RecordingFolders::Category(boundKind);
        captureKey = nextCaptureKey;
        fileName = "";
        savedHash = "";
        cleanupWarning = false;
        recordingId = nextRecordingId;
        Flush();
        return true;
    }

    // Only the previous verified snapshot produced by this live capture is eligible.
    // Never scan/delete legacy evidence, failed candidates, or consent-pinned bytes.
    bool RetirePrevious(const string &in prior, const string &in priorHash, uint priorCount, Json::Value@ successor) {
        if (prior.Length == 0) return true;
        if (prior == fileName || priorHash.Length != 64) return false;
        try {
            string sidecar = IO::FromStorageFolder(RecorderBuild::RecordingsRoot + "/" + recordingId);
            if (IO::FileExists(sidecar + "-consent.json") || IO::FileExists(sidecar + "-receipt.json")) return false;
            string path = IO::FromStorageFolder(prior);
            if (!IO::FileExists(path)) return true;
            string body = RecordingDelivery::Read(path);
            if (Crypto::Sha256(body).ToLower() != priorHash) return false;
            auto previous = Json::FromFile(path);
            if (string(previous["recordingId"]) != recordingId ||
                string(previous["captureKey"]) != captureKey ||
                bool(previous["complete"]) ||
                uint(previous["eventCount"]) != priorCount ||
                previous["events"].Length != priorCount ||
                successor["events"].Length < priorCount ||
                !RecordingDelivery::Compatible(previous, successor)) return false;
            IO::Delete(path);
            return !IO::FileExists(path);
        } catch {
            return false;
        }
    }

    bool Flush(bool closing = false) {
        if (sessionId.Length == 0 || finalized) return false;
        if (!closing && fileName.Length > 0 && persistedCount == records.Length) return true;
        try {
            auto root = Json::Object();
            root["schemaVersion"] = 1;
            root["source"] = "zenith-recorder";
            root["captureEnvironment"] = RecorderBuild::Environment;
            root["sessionId"] = sessionId;
            root["captureKey"] = captureKey;
            root["recordingId"] = recordingId;
            root["complete"] = closing;
            root["eventCount"] = records.Length;
            root["events"] = records;
            string candidate;
            do {
                candidate = RecordingFolders::CapturePath(captureKey + "-" +
                    tostring(checkpointNumber++) + ".json", captureFolder);
            } while (IO::FileExists(IO::FromStorageFolder(candidate)));
            RecordingFolders::Ensure(RecorderBuild::RecordingsRoot, captureFolder);
            string path = IO::FromStorageFolder(candidate);
            Json::ToFile(path, root);
            auto check = Json::FromFile(path);
            if (SessionDiscovery::Text(check["source"]) != "zenith-recorder" ||
                uint(check["schemaVersion"]) != 1 ||
                SessionDiscovery::Text(check["sessionId"]) != sessionId ||
                SessionDiscovery::Text(check["captureEnvironment"]) != RecorderBuild::Environment ||
                string(check["captureKey"]) != captureKey ||
                uint(check["eventCount"]) != records.Length ||
                check["events"].Length != records.Length ||
                bool(check["complete"]) != closing ||
                string(check["recordingId"]) != recordingId ||
                Json::Write(check["events"]) != Json::Write(records)) {
                throw("checkpoint readback failed");
            }
            string verifiedBody = RecordingDelivery::Read(path);
            if (verifiedBody.Length == 0) throw("checkpoint bytes unavailable");
            string prior = fileName;
            string priorHash = savedHash;
            uint priorCount = persistedCount;
            string digest = Crypto::Sha256(verifiedBody).ToLower();
            lastSavedBytes = verifiedBody.Length;
            totalWrittenBytes += lastSavedBytes;
            fileName = candidate;
            savedHash = digest;
            persistedCount = records.Length;
            diskError = false;
            finalized = closing;
            status = closing ? "Final recording saved" : "Checkpoint saved";
            if (lastSavedBytes > RecordingDelivery::UploadLimit) status += " - exceeds upload limit; retained locally";
            else if (lastSavedBytes >= RecordingDelivery::UploadWarning) status += " - approaching upload limit";
            if (!RetirePrevious(prior, priorHash, priorCount, check)) cleanupWarning = true;
            if (cleanupWarning) status += " - superseded snapshot retained for review";
            return true;
        } catch {
            diskError = true;
            status = "Recording write failed - evidence retained in memory";
            return false;
        }
    }

    // Losing these events before the periodic checkpoint would erase evidence
    // of a finish, score change, player disappearance or round boundary.
    bool NeedsImmediateCheckpoint(const string &in kind) {
        return kind == "session_open" ||
            kind == "round_end" ||
            kind == "round_interrupted" ||
            kind == "podium" ||
            kind == "finish_observation" ||
            kind == "finish_score_observation" ||
            kind == "finish_confirmation" ||
            kind == "elimination_observation" ||
            kind == "room_identity_observation" ||
            kind == "optional_adapter_unavailable" ||
            kind == "respawn_observation" ||
            kind == "finish_order_observation" ||
            kind == "race_context_observation" ||
            kind == "player_not_observed";
    }

    void Append(const string &in kind, Json::Value@ payload) {
        if (sessionId.Length == 0 || finalized || closingRequested) return;
        auto record = Json::Object();
        record["sequence"] = int(nextSequence++);
        record["kind"] = kind;
        record["capturedAtMs"] = tostring(Time::Now);
        record["data"] = payload;
        records.Add(record);
        if (NeedsImmediateCheckpoint(kind)) Flush();
    }

    uint64 nextCheckpointAt = 0;
    void Tick() {
        if (sessionId.Length == 0 || Time::Now < nextCheckpointAt) return;
        nextCheckpointAt = Time::Now + (diskError ? DiskRetryIntervalMs : CheckpointIntervalMs);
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
