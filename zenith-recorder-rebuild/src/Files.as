namespace Files {
    const array<string> categories = {"Matches", "Scrims", "Unassigned"};

    string Category(const string &in kind) {
        if (kind == "matches") return "Matches";
        if (kind == "scrims") return "Scrims";
        return "Unassigned";
    }

    string Path(const string &in name) {
        return IO::FromStorageFolder(Config::root + "/" + name);
    }

    void MakeFolder(const string &in folder) {
        try { IO::CreateFolder(IO::FromStorageFolder(folder)); }
        catch { warn("Zenith Recorder: folder creation not confirmed"); }
    }

    string Read(const string &in path) {
        IO::File file(path, IO::FileMode::Read);
        return file.ReadToEnd();
    }

    bool Write(const string &in path, const string &in contents) {
        try {
            {
                IO::File file(path, IO::FileMode::Write);
                file.Write(contents);
            }
            return Read(path) == contents;
        } catch {
            return false;
        }
    }

    bool SaveNew(const string &in path, Json::Value@ value) {
        if (IO::FileExists(path)) return false;
        return Write(path, Json::Write(value));
    }

    string Hash(const string &in contents) {
        return Crypto::Sha256(contents).ToLower();
    }

    bool IsRecordingId(const string &in id) {
        if (id.Length != 36) return false;
        auto parts = id.Split("-");
        if (parts.Length != 5) return false;
        return IsHex(parts[0], 8) && IsHex(parts[1], 4) &&
            IsHex(parts[2], 4) && IsHex(parts[3], 4) && IsHex(parts[4], 12);
    }

    string RecordingId(const string &in captureKey) {
        // Keep the same UUID-shaped ID across checkpoint recovery and upload retries.
        string digest = Hash(Config::environment + ":" + captureKey + ":" + Account::deviceId);
        string prefix = digest.SubStr(0, 8) + "-" + digest.SubStr(8, 4);
        string versionPart = "8" + digest.SubStr(13, 3);
        string variantPart = "8" + digest.SubStr(17, 3);
        return prefix + "-" + versionPart + "-" + variantPart + "-" + digest.SubStr(20, 12);
    }

    bool ValidJournal(Json::Value@ journal) {
        if (!IsObject(journal) || JsonText(journal["source"]) != "zenith-recorder" ||
            !IsNumber(journal["schemaVersion"]) || uint(journal["schemaVersion"]) != 1) return false;
        if (JsonText(journal["captureEnvironment"]) != Config::environment) return false;
        if (!IsRecordingId(JsonText(journal["recordingId"])) || JsonText(journal["sessionId"]).Length == 0 ||
            JsonText(journal["captureKey"]).Length == 0) return false;
        auto events = journal["events"];
        if (!IsArray(events) || !IsNumber(journal["eventCount"]) || events.Length == 0 ||
            events.Length != uint(journal["eventCount"])) return false;
        if (JsonText(events[0]["kind"]) != "session_open") return false;
        if (!IsTrue(journal["complete"]) && !IsFalse(journal["complete"])) return false;
        for (uint i = 0; i < events.Length; i++) {
            auto event = events[i];
            if (!IsObject(event) || Json::Write(event["sequence"]) != tostring(i) ||
                JsonText(event["kind"]).Length == 0 || !IsObject(event["data"])) return false;
            string capturedAt = JsonText(event["capturedAtMs"]);
            if (capturedAt.Length == 0) return false;
            for (uint j = 0; j < capturedAt.Length; j++)
                if (!Config::digits.Contains(capturedAt.SubStr(j, 1))) return false;
            if (JsonText(events[i]["kind"]) == "capture_stopped" && i + 1 != events.Length) return false;
        }
        return !IsTrue(journal["complete"]) || JsonText(events[events.Length - 1]["kind"]) == "capture_stopped";
    }

    bool Compatible(Json::Value@ a, Json::Value@ b) {
        if (JsonText(a["recordingId"]) != JsonText(b["recordingId"]) ||
            JsonText(a["captureKey"]) != JsonText(b["captureKey"]) ||
            JsonText(a["sessionId"]) != JsonText(b["sessionId"])) return false;
        auto first = a["events"];
        auto second = b["events"];
        if (IsTrue(a["complete"]) && first.Length < second.Length) return false;
        if (IsTrue(b["complete"]) && second.Length < first.Length) return false;
        for (uint i = 0; i < first.Length && i < second.Length; i++) {
            if (Json::Write(first[i]) != Json::Write(second[i])) return false;
        }
        return true;
    }
}
