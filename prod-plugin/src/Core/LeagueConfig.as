class LeagueDivisionConfig {
    string key;
    string name;
    string shortName;
    string colorHex;
    vec4 color;
    array<string> aliases;
}

namespace LeagueConfig {
    string ActiveLeagueId = "";

    bool Loaded = false;
    string Status = "Not initialized";
    string Id = "";
    string Name = "League";
    string AssetNamespace = "";
    int DefaultRankingRows = 6;
    string DemoDivisionKey = "";
    string DemoTeamA = "";
    string DemoTeamB = "";
    array<string> DemoMaps;

    string BrandingLogoFile = "";
    string BrandingFallbackText = "League";
    vec4 BrandingGradientStart = vec4(0.12f, 0.75f, 0.36f, 1.0f);
    vec4 BrandingGradientEnd = vec4(0.01f, 0.73f, 0.91f, 1.0f);

    dictionary Divisions;
    array<string> DivisionOrder;
    vec4 DivisionFallbackColor = vec4(0.12f, 0.75f, 0.36f, 1.0f);

    string DataRoot() { return "data/leagues/" + ActiveLeagueId; }
    string DataPath(const string &in fileName) { return DataRoot() + "/" + fileName; }
    string TeamAssetRoot() { return "assets/teams/" + AssetNamespace; }
    string BrandingAssetRoot() { return "assets/branding/" + AssetNamespace; }
    string OverlayLeagueFolderName() { return "Overlay/" + ActiveLeagueId; }
    string OverlayTeamFolderName() { return "Overlay/teams/" + ActiveLeagueId; }
    string OverlayBrandingFolderName() { return "Overlay/branding/" + ActiveLeagueId; }
    string OverlayThemeFolderName() { return "Overlay/themes/" + ActiveLeagueId; }
    string OverlayThemeFileName() { return OverlayThemeFolderName() + "/theme.json"; }
    string OverlayReadmeFileName() { return OverlayLeagueFolderName() + "/README.txt"; }

    bool IsHexDigit(const string &in c) {
        string x = c.ToLower();
        return x == "0" || x == "1" || x == "2" || x == "3" || x == "4"
            || x == "5" || x == "6" || x == "7" || x == "8" || x == "9"
            || x == "a" || x == "b" || x == "c" || x == "d" || x == "e" || x == "f";
    }

    uint HexDigit(const string &in c) {
        string x = c.ToLower();
        if (x == "0") return 0;
        if (x == "1") return 1;
        if (x == "2") return 2;
        if (x == "3") return 3;
        if (x == "4") return 4;
        if (x == "5") return 5;
        if (x == "6") return 6;
        if (x == "7") return 7;
        if (x == "8") return 8;
        if (x == "9") return 9;
        if (x == "a") return 10;
        if (x == "b") return 11;
        if (x == "c") return 12;
        if (x == "d") return 13;
        if (x == "e") return 14;
        if (x == "f") return 15;
        return 0;
    }

    uint ParseHexPair(const string &in value, uint start) {
        return HexDigit(value.SubStr(start, 1)) * 16 + HexDigit(value.SubStr(start + 1, 1));
    }

    bool TryParseColor(const string &in raw, vec4 &out color) {
        string value = raw;
        if (value.StartsWith("#")) value = value.SubStr(1);
        if (value.Length != uint(6)) return false;

        for (uint i = 0; i < value.Length; i++) {
            if (!IsHexDigit(value.SubStr(i, 1))) return false;
        }

        uint r = ParseHexPair(value, 0);
        uint g = ParseHexPair(value, 2);
        uint b = ParseHexPair(value, 4);
        color = vec4(float(r) / 255.0f, float(g) / 255.0f, float(b) / 255.0f, 1.0f);
        return true;
    }

    vec4 ParseColorOr(const string &in raw, const vec4 &in fallback) {
        vec4 parsed;
        return TryParseColor(raw, parsed) ? parsed : fallback;
    }

    Json::Value@ ReadObjectAt(const string &in path, const string &in label) {
        try {
            IO::FileSource file(path);
            auto root = Json::Parse(file.ReadToEnd());
            if (root.GetType() != Json::Type::Object) {
                error("PROD " + label + " root is not an object.");
                return null;
            }
            return root;
        } catch {
            error("PROD failed to load " + label + " " + path + ": " + getExceptionInfo());
            return null;
        }
    }

    Json::Value@ ReadObject(const string &in fileName) {
        return ReadObjectAt(DataPath(fileName), "league config " + fileName);
    }

    bool LoadActiveLeague() {
        auto root = ReadObjectAt("data/active-league.json", "active league selection");
        if (root is null || !root.HasKey("leagueId")) return false;

        ActiveLeagueId = string(root["leagueId"]);
        if (ActiveLeagueId.Length == 0) return false;

        Id = ActiveLeagueId;
        AssetNamespace = ActiveLeagueId;
        return true;
    }

    bool LoadLeague() {
        auto root = ReadObject("league.json");
        if (root is null || !root.HasKey("id") || !root.HasKey("assetNamespace")) return false;

        Id = string(root["id"]);
        if (Id != ActiveLeagueId) {
            error("PROD league config ID mismatch: expected " + ActiveLeagueId + ", got " + Id);
            return false;
        }

        if (root.HasKey("name")) Name = string(root["name"]);
        AssetNamespace = string(root["assetNamespace"]);
        DemoMaps.RemoveRange(0, DemoMaps.Length);

        if (root.HasKey("presentation") && root["presentation"].GetType() == Json::Type::Object) {
            auto presentation = root["presentation"];
            if (presentation.HasKey("defaultRankingRows")) DefaultRankingRows = int(presentation["defaultRankingRows"]);
            if (presentation.HasKey("demoDivision")) DemoDivisionKey = string(presentation["demoDivision"]).ToUpper();
            if (presentation.HasKey("demoTeamA")) DemoTeamA = string(presentation["demoTeamA"]).ToUpper();
            if (presentation.HasKey("demoTeamB")) DemoTeamB = string(presentation["demoTeamB"]).ToUpper();
            if (presentation.HasKey("demoMaps") && presentation["demoMaps"].GetType() == Json::Type::Array) {
                auto maps = presentation["demoMaps"];
                for (uint i = 0; i < maps.Length; i++) {
                    string mapName = string(maps[i]).ToUpper();
                    if (mapName.Length > 0) DemoMaps.InsertLast(mapName);
                }
            }
        }
        return true;
    }

    bool LoadBranding() {
        auto root = ReadObject("branding.json");
        if (root is null || !root.HasKey("leagueId")) return false;
        if (string(root["leagueId"]) != ActiveLeagueId) return false;

        if (root.HasKey("logoFile")) BrandingLogoFile = string(root["logoFile"]);
        if (root.HasKey("fallbackText")) BrandingFallbackText = string(root["fallbackText"]);
        if (root.HasKey("gradient") && root["gradient"].GetType() == Json::Type::Object) {
            auto gradient = root["gradient"];
            if (gradient.HasKey("start")) BrandingGradientStart = ParseColorOr(string(gradient["start"]), BrandingGradientStart);
            if (gradient.HasKey("end")) BrandingGradientEnd = ParseColorOr(string(gradient["end"]), BrandingGradientEnd);
        }
        return true;
    }

    bool LoadDivisions() {
        Divisions.DeleteAll();
        DivisionOrder.RemoveRange(0, DivisionOrder.Length);

        auto root = ReadObject("divisions.json");
        if (root is null || !root.HasKey("leagueId") || !root.HasKey("divisions")) return false;
        if (string(root["leagueId"]) != ActiveLeagueId) return false;

        if (root.HasKey("fallbackColor")) {
            DivisionFallbackColor = ParseColorOr(string(root["fallbackColor"]), DivisionFallbackColor);
        }

        auto divisionsJson = root["divisions"];
        if (divisionsJson.GetType() != Json::Type::Object) return false;

        auto keys = divisionsJson.GetKeys();
        for (uint i = 0; i < keys.Length; i++) {
            string key = keys[i].ToUpper();
            auto value = divisionsJson[keys[i]];
            if (value.GetType() != Json::Type::Object) continue;

            auto division = LeagueDivisionConfig();
            division.key = key;
            division.name = value.HasKey("name") ? string(value["name"]) : key;
            division.shortName = value.HasKey("shortName") ? string(value["shortName"]) : division.name;
            division.colorHex = value.HasKey("color") ? string(value["color"]) : "";
            division.color = ParseColorOr(division.colorHex, DivisionFallbackColor);
            division.aliases.InsertLast(key);

            if (value.HasKey("aliases") && value["aliases"].GetType() == Json::Type::Array) {
                auto aliases = value["aliases"];
                for (uint a = 0; a < aliases.Length; a++) {
                    string alias = string(aliases[a]).ToUpper();
                    if (alias.Length > 0) division.aliases.InsertLast(alias);
                }
            }

            @Divisions[key] = division;
        }

        if (root.HasKey("order") && root["order"].GetType() == Json::Type::Array) {
            auto order = root["order"];
            for (uint i = 0; i < order.Length; i++) {
                string key = string(order[i]).ToUpper();
                if (Divisions.Exists(key)) DivisionOrder.InsertLast(key);
            }
        }

        if (DivisionOrder.Length == 0) {
            auto loadedKeys = Divisions.GetKeys();
            for (uint i = 0; i < loadedKeys.Length; i++) DivisionOrder.InsertLast(loadedKeys[i]);
        }

        return Divisions.GetKeys().Length > 0;
    }

    bool Initialize() {
        Loaded = false;
        Status = "Loading";
        ActiveLeagueId = "";
        Id = "";
        AssetNamespace = "";

        bool activeOk = LoadActiveLeague();
        bool leagueOk = activeOk && LoadLeague();
        bool divisionsOk = leagueOk && LoadDivisions();
        bool brandingOk = leagueOk && LoadBranding();
        Loaded = activeOk && leagueOk && divisionsOk && brandingOk;
        Status = Loaded ? "Loaded " + Id : "League config load failed";

        if (Loaded) trace("PROD league config loaded: " + Name + " (" + Id + ")");
        else warn("PROD league config failed; generic fallbacks will be used where possible.");
        return Loaded;
    }

    LeagueDivisionConfig@ GetDivision(const string &in value) {
        string normalized = value.ToUpper();
        for (uint i = 0; i < DivisionOrder.Length; i++) {
            LeagueDivisionConfig@ division = null;
            if (!Divisions.Get(DivisionOrder[i], @division) || division is null) continue;
            for (uint a = 0; a < division.aliases.Length; a++) {
                if (division.aliases[a] == normalized) return division;
            }
        }
        return null;
    }

    string DivisionKey(const string &in value) {
        auto division = GetDivision(value);
        return division is null ? value.ToUpper() : division.key;
    }

    string DivisionName(const string &in value) {
        auto division = GetDivision(value);
        return division is null ? value : division.name.ToUpper();
    }

    vec4 DivisionColor(const string &in value) {
        auto division = GetDivision(value);
        return division is null ? DivisionFallbackColor : division.color;
    }

    string NextDivisionName(const string &in current) {
        if (DivisionOrder.Length == 0) return current;
        string currentKey = DivisionKey(current);
        for (uint i = 0; i < DivisionOrder.Length; i++) {
            if (DivisionOrder[i] != currentKey) continue;
            string nextKey = DivisionOrder[(i + 1) % DivisionOrder.Length];
            LeagueDivisionConfig@ next = null;
            if (Divisions.Get(nextKey, @next) && next !is null) return next.name.ToUpper();
        }

        LeagueDivisionConfig@ first = null;
        if (Divisions.Get(DivisionOrder[0], @first) && first !is null) return first.name.ToUpper();
        return current;
    }

    string DefaultDivisionName() {
        auto division = GetDivision(DemoDivisionKey);
        if (division !is null) return division.name.ToUpper();

        if (DivisionOrder.Length > 0) {
            LeagueDivisionConfig@ first = null;
            if (Divisions.Get(DivisionOrder[0], @first) && first !is null) return first.name.ToUpper();
        }
        return "";
    }

    bool HasDemoMap(const string &in value) {
        string key = value.ToUpper();
        for (uint i = 0; i < DemoMaps.Length; i++) {
            if (DemoMaps[i] == key) return true;
        }
        return false;
    }

    string DefaultMapName() {
        return DemoMaps.Length > 0 ? DemoMaps[0] : "MAP";
    }

    string NextDemoMap(const string &in current) {
        if (DemoMaps.Length == 0) return current;
        string key = current.ToUpper();
        for (uint i = 0; i < DemoMaps.Length; i++) {
            if (DemoMaps[i] == key) return DemoMaps[(i + 1) % DemoMaps.Length];
        }
        return DemoMaps[0];
    }
}
