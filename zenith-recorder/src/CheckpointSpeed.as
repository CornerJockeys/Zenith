// Independently designed checkpoint-speed sampling boundary.
// Future hook must supply authoritative player identity, checkpoint ordinal,
// event timestamp and script-player speed measured for that observation.
namespace CheckpointSpeed {
    class Observation {
        string accountId;
        string mapUid;
        int roundIndex;
        int checkpointIndex;
        int checkpointTimeMs;
        float speedKph;
        int sampleAgeMs;
        string provenance;

        Observation(const string &in accountId, const string &in mapUid,
                    int roundIndex, int checkpointIndex, int checkpointTimeMs,
                    float speedKph, int sampleAgeMs, const string &in provenance) {
            this.accountId = accountId;
            this.mapUid = mapUid;
            this.roundIndex = roundIndex;
            this.checkpointIndex = checkpointIndex;
            this.checkpointTimeMs = checkpointTimeMs;
            this.speedKph = speedKph;
            this.sampleAgeMs = sampleAgeMs;
            this.provenance = provenance;
        }
    }

    // Called by the game-event adapter at a checkpoint. -1 means speed unknown.
    void Record(const string &in accountId, const string &in mapUid,
                int roundIndex, int checkpointIndex, int checkpointTimeMs,
                float speedKph) {
        auto data = Json::Object();
        data["accountId"] = accountId;
        data["mapUid"] = mapUid;
        data["roundIndex"] = roundIndex;
        data["checkpointIndex"] = checkpointIndex;
        data["checkpointTimeMs"] = checkpointTimeMs;
        if (speedKph >= 0) {
            data["speedKph"] = speedKph;
            data["provenance"] = "event";
        } else {
            data["speedKph"] = Json::Value();
            data["provenance"] = "unavailable";
        }
        data["sampleAgeMs"] = 0;
        CaptureJournal::Append("checkpoint", data);
    }

    // Called once for each frame by Main. No guessed checkpoint callbacks.
    void Tick() {
        // Await API validation: event-based checkpoint hook and exact speed sample.
    }
}
