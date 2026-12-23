namespace Speed {
    const uint maxSamples = 64;
    const uint64 intervalMs = 50;
    const uint64 expiryMs = 4000;
    // The feed's checkpoint time can arrive after the native speed sample.
    const int toleranceMs = 150;
    const float kphPerMps = 3.6f;
    const float maxKph = 3000.0f;

    class Sample {
        int raceTime;
        float kph;
        uint64 observedAt;
    }

    class Buffer {
        string attempt;
        uint respawns = 0;
        uint64 lastAt = 0;
        int previousTime = -1;
        array<Sample@> samples;
    }

    dictionary buffers;
    bool unavailable = false;

    void Observe(const string &in identity, const string &in attempt, const MLFeed::PlayerCpInfo_V4@ player) {
        if (unavailable || !player.PlayerIsRacing || !player.IsSpawned || player.IsFinished || player.Eliminated) return;
        int raceTime = player.CurrentRaceTime;
        if (raceTime < 0) return;
        Buffer@ buffer;
        if (!buffers.Get(identity, @buffer) || buffer is null || buffer.attempt != attempt || buffer.respawns != player.NbRespawnsRequested ||
            raceTime < buffer.previousTime) {
            @buffer = Buffer();
            buffer.attempt = attempt;
            buffer.respawns = player.NbRespawnsRequested;
            buffers.Set(identity, @buffer);
        }
        if (raceTime == buffer.previousTime || (buffer.lastAt > 0 && Time::Now - buffer.lastAt < intervalMs)) return;
        try {
            auto nativePlayer = player.FindCSmPlayer();
            if (nativePlayer is null || nativePlayer.ScriptAPI is null) return;
            auto script = cast<CSmScriptPlayer>(nativePlayer.ScriptAPI);
            if (script is null) return;
            float kph = script.Speed * kphPerMps;
            if (!(kph >= 0.0f && kph <= maxKph)) return;
            auto sample = Sample();
            sample.raceTime = raceTime;
            sample.kph = kph;
            sample.observedAt = Time::Now;
            buffer.samples.InsertLast(sample);
            if (buffer.samples.Length > maxSamples) buffer.samples.RemoveAt(0);
            buffer.previousTime = raceTime;
            buffer.lastAt = Time::Now;
        } catch {
            unavailable = true;
            buffers.DeleteAll();
            Race::OptionalFailure("checkpoint_speed");
        }
    }

    void Attach(Json::Value@ event, const string &in identity, const string &in attempt, int checkpointTime, bool local) {
        event["source"] = "unavailable";
        event["speedKph"] = Json::Value();
        Buffer@ buffer;
        if (!buffers.Get(identity, @buffer) || buffer is null || buffer.attempt != attempt) return;
        Sample@ nearest;
        int distance = toleranceMs + 1;
        for (uint i = 0; i < buffer.samples.Length; i++) {
            auto sample = buffer.samples[i];
            if (Time::Now - sample.observedAt > expiryMs) continue;
            int offset = sample.raceTime - checkpointTime;
            int difference = offset < 0 ? -offset : offset;
            if (difference < distance || (difference == distance && offset <= 0)) {
                @nearest = sample;
                distance = difference;
            }
        }
        if (nearest is null || distance > toleranceMs) return;
        event["speedKph"] = nearest.kph;
        event["source"] = local ? "local_script_api_nearest_race_clock" : "remote_script_api_nearest_race_clock";
        event["sampleRaceTimeMs"] = nearest.raceTime;
        event["sampleRaceTimeOffsetMs"] = nearest.raceTime - checkpointTime;
        event["sampleAgeMs"] = Time::Now - nearest.observedAt;
        event["sampleObservedAtMs"] = tostring(nearest.observedAt);
        event["speedEstimated"] = true;
        event["serverAuthoritative"] = false;
    }
}
