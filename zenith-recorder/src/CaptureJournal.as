// Zenith-owned event journal. Every observation is append-only within a session.
// Transport and official-round classification belong to the backend.
namespace CaptureJournal {
    Json::Value@ records = Json::Array();
    string sessionId = "";
    string fileName = "";
    uint nextSequence = 0;

    void Start(const string &in newSessionId) {
        sessionId = newSessionId;
        nextSequence = 0;
        @records = Json::Array();
        fileName = "ZenithRecorder/session-" + tostring(Time::Stamp) + "-" + tostring(Time::Now) + ".json";
        Flush();
    }

    void Flush() {
        if (fileName.Length == 0) return;
        auto root = Json::Object();
        root["schemaVersion"] = 1;
        root["source"] = "zenith-recorder";
        root["sessionId"] = sessionId;
        root["events"] = records;
        Json::ToFile(IO::FromStorageFolder(fileName), root);
    }

    void Append(const string &in kind, Json::Value@ payload) {
        if (sessionId.Length == 0) return;
        auto record = Json::Object();
        record["sequence"] = int(nextSequence++);
        record["kind"] = kind;
        record["capturedAtMs"] = int(Time::Now);
        record["data"] = payload;
        records.Add(record);
        Flush();
    }

    void Close() {
        if (sessionId.Length == 0) return;
        auto end = Json::Object();
        Append("capture_stopped", end);
        sessionId = "";
    }
}
