// Uses the read-only native speed API demonstrated in prod-plugin/src/Recorder/ProdRecorder.as.
// A matched sample is an estimate, not a server-authoritative checkpoint event.
namespace CheckpointSpeed {
    const uint MaxSamples = 64;
    const int MaxDifferenceMs = 150;
    const uint64 SampleIntervalMs = 50;
    const uint64 SampleExpiryMs = 4000;
    const float MetersPerSecondToKph = 3.6f;
    const float MaxPlausibleSpeedKph = 3000.0f;
    class Sample {
        int raceTimeMs;
        float speedKph;
        uint64 observedAt;
        Sample(int time, float speed) {
            raceTimeMs = time;
            speedKph = speed;
            observedAt = Time::Now;
        }
    }
    class Buffer {
        string attempt;
        int lastRaceTime = -1;
        uint64 lastSampleAt = 0;
        array<Sample@> samples;
    }
    dictionary buffers;

    void Reset() { buffers.DeleteAll(); }
    void Forget(const string &in identity) { buffers.Delete(identity); }

    void Observe(const string &in identity, const string &in attempt, const MLFeed::PlayerCpInfo_V4@ playerInfo) {
        if (playerInfo is null || !playerInfo.PlayerIsRacing || !playerInfo.IsSpawned || playerInfo.IsFinished || playerInfo.Eliminated) return;
        Buffer@ buffer;
        if (!buffers.Get(identity, @buffer) || buffer is null || buffer.attempt != attempt) {
            @buffer = Buffer();
            buffer.attempt = attempt;
            buffers.Set(identity, @buffer);
        }
        int raceTime = playerInfo.CurrentRaceTime;
        if (raceTime < 0) return;
        if (buffer.lastRaceTime > raceTime) {
            buffer.samples.Resize(0);
            buffer.lastSampleAt = 0;
        }
        if (buffer.lastRaceTime == raceTime && buffer.samples.Length > 0) return;
        if (buffer.lastSampleAt > 0 && Time::Now - buffer.lastSampleAt < SampleIntervalMs) return;
        auto player = playerInfo.FindCSmPlayer();
        if (player is null || player.ScriptAPI is null) return;
        auto script = cast<CSmScriptPlayer>(player.ScriptAPI);
        if (script is null) return;
        float speed = script.Speed * MetersPerSecondToKph;
        if (!(speed >= 0.0f && speed <= MaxPlausibleSpeedKph)) return;
        buffer.samples.InsertLast(Sample(raceTime, speed));
        if (buffer.samples.Length > MaxSamples) buffer.samples.RemoveAt(0);
        buffer.lastRaceTime = raceTime;
        buffer.lastSampleAt = Time::Now;
    }

    void Attach(Json::Value@ data, const string &in identity, const string &in attempt, int checkpointTime, bool localPlayer) {
        data["speedKph"] = Json::Value();
        data["sampleAgeMs"] = Json::Value();
        data["source"] = "unavailable";
        Buffer@ buffer;
        if (!buffers.Get(identity, @buffer) || buffer is null || buffer.attempt != attempt) return;
        int best = -1;
        int distance = MaxDifferenceMs + 1;
        for (uint i = 0; i < buffer.samples.Length; i++) {
            auto sample = buffer.samples[i];
            if (Time::Now - sample.observedAt > SampleExpiryMs) continue;
            int delta = sample.raceTimeMs - checkpointTime;
            int absDelta = delta < 0 ? -delta : delta;
            if (absDelta < distance || (absDelta == distance && delta <= 0)) {
                best = int(i);
                distance = absDelta;
            }
        }
        if (best < 0 || distance > MaxDifferenceMs) return;
        auto chosen = buffer.samples[best];
        data["speedKph"] = chosen.speedKph;
        data["sampleRaceTimeMs"] = chosen.raceTimeMs;
        data["sampleRaceTimeOffsetMs"] = chosen.raceTimeMs - checkpointTime;
        data["sampleAgeMs"] = distance;
        data["sampleObservedAtMs"] = tostring(chosen.observedAt);
        data["source"] = localPlayer ? "local_script_api_nearest_race_clock" : "remote_script_api_nearest_race_clock";
        data["speedEstimated"] = true;
        data["serverAuthoritative"] = false;
    }
}
