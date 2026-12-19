// Observational lifecycle; neither local UI state nor a finish candidate is an official result.
namespace RaceEvents {
    string mapUid = "";
    string roomId = "";
    int roundIndex = -1;
    bool active = false;

    bool OpenSession(const string &in sessionId, const string &in observedRoomId, const string &in expectedRoomId, const string &in expectedRoomSource, const string &in boundKind = "") {
        if (!CaptureJournal::Start(sessionId, boundKind)) return false;
        roomId = observedRoomId;
        roundIndex = -1;
        mapUid = "";
        active = false;
        auto data = Json::Object();
        if (roomId.Length > 0) data["observedRoomId"] = roomId;
        else data["observedRoomId"] = Json::Value();
        if (expectedRoomId.Length > 0) data["expectedRoomId"] = expectedRoomId;
        else data["expectedRoomId"] = Json::Value();
        data["roomComparison"] = expectedRoomId.Length == 0 || roomId.Length == 0 ? "unknown" : expectedRoomId == roomId ? "matches" : "mismatch";
        data["roomIdentifierType"] = "server_login";
        data["expectedRoomSource"] = expectedRoomSource;
        data["captureAdapter"] = "mlfeed_v4_poll";
        CaptureJournal::Append("session_open", data);
        return true;
    }
    Json::Value@ Context() {
        auto data = Json::Object();
        data["mapUid"] = mapUid;
        data["roundIndex"] = roundIndex;
        data["roundActive"] = active;
        return data;
    }
    void BeginRound(const string &in uid, bool partial) {
        if (active || CaptureJournal::sessionId.Length == 0 || CaptureJournal::closingRequested) return;
        mapUid = uid;
        roundIndex++;
        active = true;
        auto data = Context();
        data["warmupSignal"] = Json::Value();
        data["startBoundary"] = "ui_playing_observed";
        data["partialStart"] = partial;
        CaptureJournal::Append("round_begin", data);
    }
    void EndRound(const string &in boundary, bool interrupted) {
        if (!active) return;
        auto data = Context();
        data["boundary"] = boundary;
        data["interrupted"] = interrupted;
        data["officialScoring"] = Json::Value();
        CaptureJournal::Append(interrupted ? "round_interrupted" : "round_end", data);
        active = false;
    }
    void Stop(const string &in reason) {
        if (CaptureJournal::sessionId.Length == 0) return;
        if (active) EndRound(reason, true);
        auto data = Context();
        data["reason"] = reason;
        data["capturePollCount"] = GameplayCapture::pollCount;
        data["mapIdentityMissing"] = GameplayCapture::mapIdentityMissing;
        CaptureJournal::Append("session_observation_end", data);
        CaptureJournal::Close();
    }
}
