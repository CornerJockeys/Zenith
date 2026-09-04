void Main() {
    trace(LeagueConfig::BrandingFallbackText + " PROD plugin loaded.");
    ProdState::Initialize();
    ProdWhitelist::Initialize();
    ProdRecorder::Initialize();
    LiveDataSource::SetSimulationStatus();
}

void Update(float dt) {
    AssetReloadGuard::Update();
    ChatVisibility::Update();
    ProdWhitelist::Update();
    ProdRecorder::Update(dt);
    ProdOverlay::UpdateState();
}

// Openplanet/dev/operator controls. These are not part of the clean broadcast layer.
void Render() {
    ProdOverlay::RenderControls();
}

// The actual production HUD belongs on the interface layer so it can remain visible
// independently of whether the Openplanet overlay/menu is open.
void RenderInterface() {
    ProdOverlay::RenderBroadcast();
}

void RenderMenu() {
    string menuPrefix = LeagueConfig::BrandingFallbackText + " PROD - ";

    if (UI::MenuItem(menuPrefix + "Overlay", "", S_ShowProdOverlay)) {
        S_ShowProdOverlay = !S_ShowProdOverlay;
    }
    if (UI::MenuItem(menuPrefix + "Test Controls", "", S_ShowTestControls)) {
        S_ShowTestControls = !S_ShowTestControls;
    }
    if (UI::MenuItem(menuPrefix + "Setup Mode", "", S_LayoutSetupMode)) {
        S_LayoutSetupMode = !S_LayoutSetupMode;
    }
    if (UI::MenuItem(menuPrefix + "League Logo", "", S_ShowLeagueLogo)) {
        S_ShowLeagueLogo = !S_ShowLeagueLogo;
    }
    if (UI::MenuItem(menuPrefix + "Recorder", "", S_RecorderEnabled)) {
        S_RecorderEnabled = !S_RecorderEnabled;
    }
    if (UI::MenuItem(menuPrefix + "Open Recorder Folder")) {
        ProdRecorder::OpenFolder();
    }
    if (UI::MenuItem(menuPrefix + "Open Overlay Folder")) {
        OverlayTheme::OpenFolder();
    }
}

UI::InputBlocking OnKeyPress(bool down, VirtualKey key) {
    ProdHotkeys::Handle(down, key);
    return UI::InputBlocking::DoNothing;
}

void ShutdownProd() {
    ProdRecorder::Shutdown();
    ChatVisibility::Shutdown();
}

void OnDisabled() {
    ShutdownProd();
}

void OnDestroyed() {
    ShutdownProd();
}
