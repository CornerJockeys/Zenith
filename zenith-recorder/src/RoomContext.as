// Cached assignment is evidence, not proof of room membership. Never persist credentials.
namespace RoomContext {
    bool busy = false;
    string status = "No backend context loaded";
    string mode = "matches";
    string target = "";
    string owner = "";
    uint64 fetchedAt = 0;
    Json::Value@ snapshot = Json::Value();

    void Clear() {
        @snapshot = Json::Value();
        fetchedAt = 0;
        target = "";
        owner = "";
        status = "No backend context loaded";
    }
    bool Fresh(const string &in kind, const string &in id) {
        return !busy && fetchedAt > 0 && Time::Now - fetchedAt <= 60000 &&
            mode == kind && target == id && RecorderPairing::IsLinked() &&
            owner == RecorderPairing::playerTmid;
    }
    string ServerLogin() {
        try {
            auto room = snapshot["expectedRoom"];
            if (Json::Write(room) == "null") return "";
            auto login = room["serverLogin"];
            if (Json::Write(login) == "null") return "";
            return string(login);
        } catch { return ""; }
    }
    string RoomName() {
        try {
            auto room = snapshot["expectedRoom"];
            if (Json::Write(room) == "null") return "";
            auto name = room["roomName"];
            if (Json::Write(name) == "null") return "";
            return string(name);
        } catch { return ""; }
    }
    string ManualRoomNumber() {
        try {
            auto number = snapshot["manualRoomNumber"];
            if (Json::Write(number) == "null") return "";
            return string(number);
        } catch { return ""; }
    }
    void Fetch() {
        if (busy || GameplayCapture::armed || !RecorderPairing::IsLinked() ||
            !RecordingDelivery::Key(GameplayCapture::sessionLabel)) return;
        Clear();
        busy = true;
        status = "Checking backend assignment...";
        string id = GameplayCapture::sessionLabel;
        string kind = GameplayCapture::sessionMode;
        string actor = RecorderPairing::playerTmid;
        uint attempt = RecorderPairing::generation;
        try {
            auto req = Net::HttpRequest();
            req.Url = RecorderPairing::baseUrl + "/v1/recorder/" + kind + "/" + id + "/context";
            req.Method = Net::HttpMethod::Get;
            req.Headers["Authorization"] = "Bearer " + RecorderPairing::capability;
            req.Start();
            if (!RecorderPairing::Wait(req, attempt) || req.ResponseCode() != 200)
                throw("context request not confirmed");
            auto value = Json::Parse(req.String());
            if (string(value["sessionId"]) != id || string(value["sessionType"]) != kind ||
                GameplayCapture::sessionLabel != id || GameplayCapture::sessionMode != kind ||
                actor != RecorderPairing::playerTmid || !RecorderPairing::IsLinked())
                throw("context changed during request");
            @snapshot = value;
            mode = kind;
            target = id;
            owner = actor;
            fetchedAt = Time::Now;
            status = ServerLogin().Length > 0 ? "Backend expected login: " + ServerLogin() : "Session found; expected server login unknown";
        } catch {
            Clear();
            status = "Backend context unavailable; manual capture is still possible";
        }
        busy = false;
    }
}
