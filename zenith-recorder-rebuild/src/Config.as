namespace Config {
    const string environment = "testing";
    const string apiOrigin = "https://zenith-api-test.zenithtrackmania.workers.dev";
    const string version = "0.0.13";
    const string root = "ZenithRecorderRebuildTesting";
    const string exports = "ZenithRecorderRebuildTestingExports";
    const uint uploadLimit = 5 * 1024 * 1024;
    const uint uploadWarning = 4 * 1024 * 1024;
    const uint maxPlayers = 128;
    const uint maxWaypoints = 512;
    const string uncredited = "@uncredited";
}

string Text(Json::Value@ value) {
    if (value is null || !Json::Write(value).StartsWith("\"")) return "";
    return string(value);
}

bool IsNull(Json::Value@ value) {
    return value is null || Json::Write(value) == "null";
}

bool IsObject(Json::Value@ value) {
    return value !is null && Json::Write(value).StartsWith("{");
}

bool IsArray(Json::Value@ value) {
    return value !is null && Json::Write(value).StartsWith("[");
}

bool IsTrue(Json::Value@ value) {
    return value !is null && Json::Write(value) == "true";
}

bool IsFalse(Json::Value@ value) {
    return value !is null && Json::Write(value) == "false";
}

bool IsKind(const string &in kind) {
    return kind == "matches" || kind == "scrims";
}

bool IsHex(const string &in value, uint length) {
    if (value.Length != length) return false;
    for (uint i = 0; i < length; i++) {
        uint c = value[i];
        if (!((c >= 48 && c <= 57) || (c >= 97 && c <= 102))) return false;
    }
    return true;
}

bool IsKey(const string &in value, bool punctuation = true, uint limit = 120) {
    if (value.Length == 0 || value.Length > limit || value == "." || value == "..") return false;
    for (uint i = 0; i < value.Length; i++) {
        uint c = value[i];
        if (c >= 48 && c <= 57) continue;
        if (c >= 65 && c <= 90) continue;
        if (c >= 97 && c <= 122) continue;
        if (c == 45 || c == 95) continue;
        if (punctuation && (c == 46 || c == 58)) continue;
        return false;
    }
    return true;
}

bool IsSeason(const string &in season) {
    if (!IsKey(season)) return false;
    return Config::environment == "testing" ? season == "sandbox-weekend" : season != "sandbox-weekend";
}

bool IsClaim(const string &in claim) {
    return claim == Config::uncredited || IsKey(claim);
}

Json::Value@ IntList(const array<int>@ values) {
    auto list = Json::Array();
    if (values is null) return list;
    for (uint i = 0; i < values.Length && i < Config::maxWaypoints; i++) list.Add(values[i]);
    return list;
}
