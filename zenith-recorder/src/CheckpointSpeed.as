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

    // Called once for each frame by Main. No guessed checkpoint callbacks.
    void Tick() {
        // Await API validation: event-based checkpoint hook and exact speed sample.
    }
}
