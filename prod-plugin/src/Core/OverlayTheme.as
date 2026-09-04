class TeamLogoAsset {
    string team;
    string sourcePath;
    bool usingOverride;
    UI::Texture@ texture;

    TeamLogoAsset(const string &in team) {
        this.team = team;
        sourcePath = "";
        usingOverride = false;
        @texture = null;
    }
}

namespace OverlayTheme {
    const string StorageRootName = "Overlay";

    dictionary Logos;
    string Status = "Not initialized";
    bool LastReloadOk = false;

    string StorageRoot() { return IO::FromStorageFolder(StorageRootName); }
    string LeagueFolder() { return IO::FromStorageFolder(LeagueConfig::OverlayLeagueFolderName()); }
    string TeamFolder() { return IO::FromStorageFolder(LeagueConfig::OverlayTeamFolderName()); }
    string ThemeFolder() { return IO::FromStorageFolder(LeagueConfig::OverlayThemeFolderName()); }
    string ThemeFile() { return IO::FromStorageFolder(LeagueConfig::OverlayThemeFileName()); }
    string ReadmeFile() { return IO::FromStorageFolder(LeagueConfig::OverlayReadmeFileName()); }

    string DefaultThemeJson() {
        auto root = Json::Object();
        root["schemaVersion"] = 1;
        root["leagueId"] = LeagueConfig::Id;
        root["notes"] = "Optional PROD presentation overrides. Delete values or this file to use bundled league defaults.";

        auto teams = Json::Object();
        for (uint i = 0; i < TeamThemes::TeamOrder.Length; i++) {
            string key = TeamThemes::TeamOrder[i];
            auto theme = TeamThemes::Get(key);
            if (theme is null || theme is TeamThemes::Fallback) continue;

            auto value = Json::Object();
            value["primary"] = theme.bundledHomePrimaryHex;
            value["secondary"] = theme.bundledHomeSecondaryHex;
            value["racingStripe2"] = theme.bundledAlternateSecondaryHex;
            teams[key] = value;
        }

        root["teams"] = teams;
        return Json::Write(root);
    }

    string DefaultReadme() {
        string result = LeagueConfig::BrandingFallbackText + " PROD - Overlay Overrides\n"
            + "================================\n\n"
            + "Presentation overrides are namespaced by league so sibling league folders can coexist.\n\n"
            + "Team logos: " + LeagueConfig::OverlayTeamFolderName() + "/\n";

        for (uint i = 0; i < TeamThemes::TeamOrder.Length; i++) {
            auto theme = TeamThemes::Get(TeamThemes::TeamOrder[i]);
            if (theme !is null && theme !is TeamThemes::Fallback) result += "  " + theme.overrideLogoFile + "\n";
        }

        result += "\nLeague logo: " + LeagueConfig::OverlayBrandingFolderName() + "/" + LeagueConfig::BrandingLogoFile + "\n"
            + "Theme: " + LeagueConfig::OverlayThemeFileName() + "\n\n"
            + "Invalid or missing override values fall back to bundled league configuration.\n"
            + "Reload from the PROD control panel after editing. Removing these overrides restores bundled assets.\n";
        return result;
    }

    void WriteTextFileIfMissing(const string &in path, const string &in contents) {
        if (IO::FileExists(path)) return;
        IO::File file(path, IO::FileMode::Write);
        auto lines = contents.Split("\n");
        for (uint i = 0; i < lines.Length; i++) file.WriteLine(lines[i]);
        file.Close();
    }

    void EnsureStorage() {
        string root = StorageRoot();
        if (!IO::FolderExists(root)) IO::CreateFolder(root, true);

        string league = LeagueFolder();
        if (!IO::FolderExists(league)) IO::CreateFolder(league, true);

        string teams = TeamFolder();
        if (!IO::FolderExists(teams)) IO::CreateFolder(teams, true);

        string branding = IO::FromStorageFolder(LeagueConfig::OverlayBrandingFolderName());
        if (!IO::FolderExists(branding)) IO::CreateFolder(branding, true);

        string themes = ThemeFolder();
        if (!IO::FolderExists(themes)) IO::CreateFolder(themes, true);

        WriteTextFileIfMissing(ThemeFile(), DefaultThemeJson());
        WriteTextFileIfMissing(ReadmeFile(), DefaultReadme());
    }

    void ResetThemeColorsToBundled() {
        TeamThemes::Initialize();
        MatchState::SyncFromSettings();
    }

    void ApplyTeamColorOverride(const string &in teamName, Json::Value@ value) {
        if (value is null || value.GetType() != Json::Type::Object) return;
        auto theme = TeamThemes::Get(teamName);
        if (theme is null || theme is TeamThemes::Fallback) return;

        vec4 parsed;
        if (value.HasKey("primary") && LeagueConfig::TryParseColor(string(value["primary"]), parsed)) {
            theme.homePrimary = parsed;
        }
        if (value.HasKey("secondary") && LeagueConfig::TryParseColor(string(value["secondary"]), parsed)) {
            theme.homeSecondary = parsed;
        }
        if (value.HasKey("racingStripe2") && LeagueConfig::TryParseColor(string(value["racingStripe2"]), parsed)) {
            theme.alternateSecondary = parsed;
        }
    }

    bool LoadThemeJson() {
        ResetThemeColorsToBundled();
        if (!S_EnableLocalThemeOverrides) {
            Status = "Local overrides disabled; bundled theme active";
            return true;
        }
        if (!IO::FileExists(ThemeFile())) return true;

        try {
            IO::File file(ThemeFile(), IO::FileMode::Read);
            string raw = file.ReadToEnd();
            file.Close();

            auto root = Json::Parse(raw);
            if (root.GetType() != Json::Type::Object) {
                Status = "theme.json root must be an object; using bundled colors";
                return false;
            }

            if (!root.HasKey("teams") || root["teams"].GetType() != Json::Type::Object) return true;
            auto teams = root["teams"];
            for (uint i = 0; i < TeamThemes::TeamOrder.Length; i++) {
                string name = TeamThemes::TeamOrder[i];
                if (teams.HasKey(name)) ApplyTeamColorOverride(name, teams[name]);
            }
            MatchState::SyncFromSettings();
            return true;
        } catch {
            warn("PROD theme reload failed: " + getExceptionInfo());
            Status = "theme.json parse failed; using bundled colors";
            ResetThemeColorsToBundled();
            return false;
        }
    }

    void ClearLogoCache() {
        Logos.DeleteAll();
    }

    UI::Texture@ TryLoadTexture(const string &in path, const string &in teamName) {
        if (path.Length == 0) return null;
        try {
            return UI::LoadTexture(path);
        } catch {
            warn("PROD failed to load logo for " + teamName + " from " + path + ": " + getExceptionInfo());
            return null;
        }
    }

    TeamLogoAsset@ GetLogoAsset(const string &in teamName) {
        string key = teamName.ToUpper();
        TeamLogoAsset@ asset = null;
        if (Logos.Get(key, @asset) && asset !is null) return asset;

        @asset = TeamLogoAsset(key);
        auto team = TeamThemes::Get(key);
        string overridePath = IO::FromStorageFolder(LeagueConfig::OverlayTeamFolderName() + "/" + team.overrideLogoFile);

        if (S_EnableLocalThemeOverrides && IO::FileExists(overridePath)) {
            @asset.texture = TryLoadTexture(overridePath, key);
            if (asset.texture !is null) {
                asset.sourcePath = overridePath;
                asset.usingOverride = true;
            }
        }

        if (asset.texture is null && team.bundledLogoPath.Length > 0) {
            @asset.texture = TryLoadTexture(team.bundledLogoPath, key);
            if (asset.texture !is null) asset.sourcePath = team.bundledLogoPath;
        }

        Logos[key] = @asset;
        return asset;
    }

    UI::Texture@ GetTeamLogo(const string &in teamName) {
        auto asset = GetLogoAsset(teamName);
        return asset is null ? null : asset.texture;
    }

    bool IsUsingLogoOverride(const string &in teamName) {
        auto asset = GetLogoAsset(teamName);
        return asset !is null && asset.usingOverride;
    }

    void Reload() {
        EnsureStorage();
        ClearLogoCache();
        bool themeOk = LoadThemeJson();
        LastReloadOk = themeOk;
        if (themeOk && S_EnableLocalThemeOverrides) Status = "Theme loaded; bundled fallbacks ready";
        trace("PROD overlay theme reloaded for " + LeagueConfig::Id + ": " + Status);
    }

    void OpenFolder() {
        EnsureStorage();
        OpenExplorerPath(StorageRoot());
    }

    void Initialize() {
        EnsureStorage();
        Reload();
    }
}
