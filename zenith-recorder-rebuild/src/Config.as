namespace Config {
    const string environment = "testing";
    const string apiOrigin = "https://zenith-api-test.zenithtrackmania.workers.dev";
    const string version = "0.0.14";
    const string root = "ZenithRecorderRebuildTesting";
    const string exports = "ZenithRecorderRebuildTestingExports";
    const uint uploadLimit = 5 * 1024 * 1024;
    const uint uploadWarning = 4 * 1024 * 1024;
    const uint maxPlayers = 128;
    const uint maxWaypoints = 512;
    const string digits = "0123456789";
    const string uncredited = "@uncredited";
}

string JsonText(Json::Value@ value) {
    if (value is null || value.GetType() != Json::Type::String) return "";
    return string(value);
}

bool IsNull(Json::Value@ value) {
    return value is null || value.GetType() == Json::Type::Null;
}

bool IsObject(Json::Value@ value) {
    return value !is null && value.GetType() == Json::Type::Object;
}

bool IsArray(Json::Value@ value) {
    return value !is null && value.GetType() == Json::Type::Array;
}

bool IsNumber(Json::Value@ value) {
    return value !is null && value.GetType() == Json::Type::Number;
}

bool IsTrue(Json::Value@ value) {
    return value !is null && value.GetType() == Json::Type::Boolean && bool(value);
}

bool IsFalse(Json::Value@ value) {
    return value !is null && value.GetType() == Json::Type::Boolean && !bool(value);
}

bool IsKind(const string &in kind) {
    return kind == "matches" || kind == "scrims";
}

bool IsHex(const string &in value, uint length) {
    if (value.Length != length) return false;
    const string hexDigits = Config::digits + "abcdef";
    for (uint i = 0; i < length; i++) {
        if (!hexDigits.Contains(value.SubStr(i, 1))) return false;
    }
    return true;
}

bool ValidId(const string &in id, bool allowPunctuation = true, uint maxLength = 120) {
    if (id.Length == 0 || id.Length > maxLength || id == "." || id == "..") return false;
    string allowed = Config::digits + "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-_";
    if (allowPunctuation) allowed += ".:";
    for (uint i = 0; i < id.Length; i++) {
        if (!allowed.Contains(id.SubStr(i, 1))) return false;
    }
    return true;
}

bool IsSeason(const string &in season) {
    if (!ValidId(season)) return false;
    return Config::environment == "testing" ? season == "sandbox-weekend" : season != "sandbox-weekend";
}

bool IsClaim(const string &in claim) {
    return claim == Config::uncredited || ValidId(claim);
}

Json::Value@ IntList(const array<int>@ values) {
    auto list = Json::Array();
    if (values is null) return list;
    for (uint i = 0; i < values.Length && i < Config::maxWaypoints; i++) list.Add(values[i]);
    return list;
}
