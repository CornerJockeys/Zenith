namespace BrandingLogo {
    UI::Texture@ LogoTexture;
    UI::Font@ FallbackFont;
    string Source = "Not loaded";

    void EnsureExternalFolder() {
        string folder = IO::FromStorageFolder(LeagueConfig::OverlayBrandingFolderName());
        if (!IO::FolderExists(folder)) IO::CreateFolder(folder, true);
    }

    void Reload() {
        EnsureExternalFolder();
        @LogoTexture = null;
        Source = "Fallback text";

        if (LeagueConfig::BrandingLogoFile.Length > 0) {
            string overrideRelative = LeagueConfig::OverlayBrandingFolderName() + "/" + LeagueConfig::BrandingLogoFile;
            string overridePath = IO::FromStorageFolder(overrideRelative);
            if (S_EnableLocalThemeOverrides && IO::FileExists(overridePath)) {
                try {
                    @LogoTexture = UI::LoadTexture(overridePath);
                    Source = "External " + overrideRelative;
                    return;
                } catch {
                    warn("PROD branding override failed: " + getExceptionInfo());
                }
            }

            string bundledPath = LeagueConfig::BrandingAssetRoot() + "/" + LeagueConfig::BrandingLogoFile;
            try {
                @LogoTexture = UI::LoadTexture(bundledPath);
                Source = "Bundled " + bundledPath;
            } catch {
                @LogoTexture = null;
            }
        }
    }

    void Initialize() {
        @FallbackFont = UI::LoadFont("DroidSans.ttf", 24);
        Reload();
    }

    void Render() {
        if (!S_ShowLeagueLogo) return;

        LayoutState::PrepareLogo();
        UI::PushStyleColor(UI::Col::WindowBg, vec4(0, 0, 0, 0));
        UI::PushStyleColor(UI::Col::Border, vec4(0, 0, 0, 0));
        UI::PushStyleVar(UI::StyleVar::WindowPadding, vec2(0, 0));
        UI::PushStyleVar(UI::StyleVar::WindowRounding, 0.0f);

        bool visible = UI::Begin("##ProdBrandingLogo", LayoutState::BroadcastWindowFlags());
        if (visible) {
            LayoutState::CaptureLogo();
            vec2 size = UI::GetWindowSize();

            if (LogoTexture !is null) {
                UI::Image(LogoTexture, size);
            } else {
                auto drawList = UI::GetWindowDrawList();
                vec2 pos = UI::GetWindowPos();
                drawList.AddRectFilled(vec4(pos, size), vec4(0.035f, 0.045f, 0.055f, S_NonBannerOpacity), 5.0f);
                UI::SetCursorPos(vec2(12, size.y * 0.40f));
                UI::PushStyleColor(UI::Col::Text, LeagueConfig::BrandingGradientStart);
                if (FallbackFont !is null) UI::PushFont(FallbackFont);
                UI::Text(LeagueConfig::BrandingFallbackText);
                if (FallbackFont !is null) UI::PopFont();
                UI::PopStyleColor();
            }
        }
        UI::End();

        UI::PopStyleVar();
        UI::PopStyleVar();
        UI::PopStyleColor(2);
    }
}
