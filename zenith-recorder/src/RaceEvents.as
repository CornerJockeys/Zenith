// Observational lifecycle; neither local UI state nor a finish candidate is an official result.
namespace RaceEvents {
    string mapUid = "";
    int roundIndex = -1;
    bool active = false;

    bool OpenSession(const string &in sessionId, const string &in observedServerLogin,
        const string &in expectedServerLogin, const string &in expectedRoomSource, const string &in boundKind = "") {
        if (!CaptureJournal::Start(sessionId, boundKind)) return false;
        roundIndex = -1;
        mapUid = "";
        active = false;
        auto data = Json::Object();
        if (observedServerLogin.Length > 0) data["observedRoomId"] = observedServerLogin;
        else data["observedRoomId"] = Json::Value();
        if (expectedServerLogin.Length > 0) data["expectedRoomId"] = expectedServerLogin;
        else data["expectedRoomId"] = Json::Value();
        // Historical journal fields contain server logins, not numeric club-room IDs.
        string comparison = "unknown";
        if (expectedServerLogin.Length > 0 && observedServerLogin.Length > 0)
            comparison = expectedServerLogin == observedServerLogin ? "matches" : "mismatch";
        data["roomComparison"] = comparison;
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
