// Independent event/state boundary. Game API adapters call these functions.
// Round/map transitions never silently delete previous evidence.
namespace RaceEvents {
    string mapUid = "";
    string roomId = "";
    int roundIndex = -1;
    bool active = false;

    void OpenSession(const string &in sessionId, const string &in observedRoomId) {
        CaptureJournal::Start(sessionId);
        roomId = observedRoomId;
        auto data = Json::Object();
        data["observedRoomId"] = roomId;
        CaptureJournal::Append("session_open", data);
    }

    void BeginRound(const string &in uid, int number, bool isWarmup) {
        mapUid = uid;
        roundIndex = number;
        active = true;
        auto data = Json::Object();
        data["mapUid"] = mapUid;
        data["roundIndex"] = roundIndex;
        data["warmupSignal"] = isWarmup;
        CaptureJournal::Append("round_begin", data);
    }

    void PlayerCheckpoint(const string &in accountId, int checkpointIndex, int raceTimeMs, float measuredSpeedKph) {
        if (!active) return;
        CheckpointSpeed::Record(accountId, mapUid, roundIndex, checkpointIndex, raceTimeMs, measuredSpeedKph);
    }

    void PlayerFinish(const string &in accountId, int finishTimeMs, int position, int roundPoints, int totalPoints) {
        if (!active) return;
        auto data = Json::Object();
        data["accountId"] = accountId;
        data["mapUid"] = mapUid;
        data["roundIndex"] = roundIndex;
        data["finishTimeMs"] = finishTimeMs;
        data["finishPosition"] = position;
        data["roundPoints"] = roundPoints;
        data["totalPoints"] = totalPoints;
        CaptureJournal::Append("finish", data);
    }

    void PlayerRespawn(const string &in accountId, int checkpointIndex, int raceTimeMs) {
        if (!active) return;
        auto data = Json::Object();
        data["accountId"] = accountId;
        data["mapUid"] = mapUid;
        data["roundIndex"] = roundIndex;
        data["checkpointIndex"] = checkpointIndex;
        data["raceTimeMs"] = raceTimeMs;
        CaptureJournal::Append("respawn", data);
    }

    void EndRound() {
        if (!active) return;
        auto data = Json::Object();
        data["mapUid"] = mapUid;
        data["roundIndex"] = roundIndex;
        CaptureJournal::Append("round_end", data);
        active = false;
    }

    void Stop() {
        if (active) EndRound();
        CaptureJournal::Close();
    }
}
