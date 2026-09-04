class TeamTheme {
    string name;
    string displayName;
    string clubTag;
    vec4 homePrimary;
    vec4 homeSecondary;
    vec4 awayPrimary;
    vec4 awaySecondary;
    vec4 alternatePrimary;
    vec4 alternateSecondary;
    string bundledHomePrimaryHex;
    string bundledHomeSecondaryHex;
    string bundledAlternateSecondaryHex;
    string bundledLogoPath;
    string overrideLogoFile;
}

namespace TeamThemes {
    dictionary Teams;
    array<string> TeamOrder;
    TeamTheme@ Fallback;

    vec4 Color(uint rgb, float alpha = 1.0f) {
        return vec4(
            float((rgb >> 16) & 0xff) / 255.0f,
            float((rgb >> 8) & 0xff) / 255.0f,
            float(rgb & 0xff) / 255.0f,
            alpha
        );
    }

    vec4 WithAlpha(const vec4 &in color, float alpha) {
        return vec4(color.x, color.y, color.z, Math::Clamp(alpha, 0.0f, 1.0f));
    }

    float Luma(const vec4 &in color) {
        return color.x * 0.299f + color.y * 0.587f + color.z * 0.114f;
    }

    vec4 ReadableTextOn(const vec4 &in background) {
        return Luma(background) >= 0.50f ? Color(0x11151a) : Color(0xffffff);
    }

    string JsonString(Json::Value@ value, const string &in key, const string &in fallback = "") {
        if (value is null || !value.HasKey(key) || value[key].GetType() != Json::Type::String) return fallback;
        return string(value[key]);
    }

    TeamTheme@ FromJson(const string &in key, Json::Value@ value) {
        if (value is null || value.GetType() != Json::Type::Object || !value.HasKey("colors")) return null;
        auto colors = value["colors"];
        if (colors.GetType() != Json::Type::Object) return null;

        auto theme = TeamTheme();
        theme.name = key.ToUpper();
        theme.displayName = JsonString(value, "displayName", theme.name);
        theme.clubTag = JsonString(value, "clubTag", "");
        theme.overrideLogoFile = JsonString(value, "overrideLogoFile", "Unknown.png");

        string logoFile = JsonString(value, "logoFile", "");
        theme.bundledLogoPath = logoFile.Length > 0 ? LeagueConfig::TeamAssetRoot() + "/" + logoFile : "";

        string neutralDark = "#30343a";
        string neutralLight = "#f2f2f2";
        theme.bundledHomePrimaryHex = JsonString(colors, "homePrimary", neutralDark);
        theme.bundledHomeSecondaryHex = JsonString(colors, "homeSecondary", neutralLight);
        theme.bundledAlternateSecondaryHex = JsonString(colors, "alternateSecondary", neutralLight);

        theme.homePrimary = LeagueConfig::ParseColorOr(theme.bundledHomePrimaryHex, Color(0x30343a));
        theme.homeSecondary = LeagueConfig::ParseColorOr(theme.bundledHomeSecondaryHex, Color(0xf2f2f2));
        theme.awayPrimary = LeagueConfig::ParseColorOr(JsonString(colors, "awayPrimary", neutralDark), Color(0x30343a));
        theme.awaySecondary = LeagueConfig::ParseColorOr(JsonString(colors, "awaySecondary", neutralLight), Color(0xf2f2f2));
        theme.alternatePrimary = LeagueConfig::ParseColorOr(JsonString(colors, "alternatePrimary", neutralDark), Color(0x30343a));
        theme.alternateSecondary = LeagueConfig::ParseColorOr(theme.bundledAlternateSecondaryHex, Color(0xf2f2f2));
        return theme;
    }

    void InsertTeamKeySorted(const string &in key) {
        uint insertAt = TeamOrder.Length;
        for (uint i = 0; i < TeamOrder.Length; i++) {
            if (key < TeamOrder[i]) {
                insertAt = i;
                break;
            }
        }
        TeamOrder.InsertAt(insertAt, key);
    }

    void Add(TeamTheme@ theme) {
        if (theme is null) return;
        string key = theme.name.ToUpper();
        Teams[key] = @theme;
        InsertTeamKeySorted(key);
    }

    bool Initialize() {
        Teams.DeleteAll();
        TeamOrder.RemoveRange(0, TeamOrder.Length);
        @Fallback = null;

        auto root = LeagueConfig::ReadObject("teams.json");
        if (root is null || !root.HasKey("leagueId") || !root.HasKey("teams")) {
            warn("PROD team config unavailable; using generic fallback only.");
            @Fallback = TeamTheme();
            Fallback.name = "UNKNOWN";
            Fallback.displayName = "Unknown";
            Fallback.homePrimary = Color(0x30343a);
            Fallback.homeSecondary = Color(0xf2f2f2);
            Fallback.awayPrimary = Color(0x30343a);
            Fallback.awaySecondary = Color(0xf2f2f2);
            Fallback.alternatePrimary = Color(0x30343a);
            Fallback.alternateSecondary = Color(0xf2f2f2);
            Fallback.overrideLogoFile = "Unknown.png";
            return false;
        }

        if (string(root["leagueId"]) != LeagueConfig::ActiveLeagueId) {
            error("PROD teams.json leagueId does not match active league.");
            return false;
        }

        if (root.HasKey("fallback")) @Fallback = FromJson("UNKNOWN", root["fallback"]);
        if (Fallback is null) {
            @Fallback = TeamTheme();
            Fallback.name = "UNKNOWN";
            Fallback.displayName = "Unknown";
            Fallback.homePrimary = Color(0x30343a);
            Fallback.homeSecondary = Color(0xf2f2f2);
            Fallback.awayPrimary = Color(0x30343a);
            Fallback.awaySecondary = Color(0xf2f2f2);
            Fallback.alternatePrimary = Color(0x30343a);
            Fallback.alternateSecondary = Color(0xf2f2f2);
            Fallback.overrideLogoFile = "Unknown.png";
        }

        auto teamsJson = root["teams"];
        if (teamsJson.GetType() != Json::Type::Object) return false;
        auto keys = teamsJson.GetKeys();
        for (uint i = 0; i < keys.Length; i++) Add(FromJson(keys[i], teamsJson[keys[i]]));

        trace("PROD team theme directory loaded from league config: " + TeamOrder.Length + " teams.");
        return TeamOrder.Length > 0;
    }

    TeamTheme@ Get(const string &in teamName) {
        TeamTheme@ theme = null;
        string key = teamName.ToUpper();
        if (Teams.Get(key, @theme) && theme !is null) return theme;
        return Fallback;
    }

    string NextTeamName(const string &in current) {
        if (TeamOrder.Length == 0) return current;
        string key = current.ToUpper();
        for (uint i = 0; i < TeamOrder.Length; i++) {
            if (TeamOrder[i] == key) return TeamOrder[(i + 1) % TeamOrder.Length];
        }
        return TeamOrder[0];
    }

    vec4 Primary(const string &in teamName) { return Get(teamName).homePrimary; }
    vec4 Secondary(const string &in teamName) { return Get(teamName).homeSecondary; }
    string ClubTag(const string &in teamName) { return Get(teamName).clubTag; }
    vec4 TextOnPrimary(const string &in teamName) { return ReadableTextOn(Primary(teamName)); }
    vec4 RacingStripeA(const string &in teamName) { return Get(teamName).homeSecondary; }
    vec4 RacingStripeB(const string &in teamName) { return Get(teamName).alternateSecondary; }
    vec4 DivisionColor(const string &in divisionName) { return LeagueConfig::DivisionColor(divisionName); }
    vec4 BrandGradientStart() { return LeagueConfig::BrandingGradientStart; }
    vec4 BrandGradientEnd() { return LeagueConfig::BrandingGradientEnd; }
}
