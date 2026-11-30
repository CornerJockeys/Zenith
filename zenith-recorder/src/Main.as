// Zenith Recorder: explicitly armed, read-only development capture.
[Setting category="Zenith Recorder" name="Enable experimental capture"]
bool ZR_Enabled = false;

[Setting category="Zenith Recorder" name="Archived retention days (0 = forever; preview only)"]
uint ZR_RetentionDays = 30;

void Main() {
    while (true) {
        yield();
        RecorderPairing::Tick();
        SessionDiscovery::Tick();
        RecordingDelivery::Tick();
        ReceiptTracking::Tick();
        CaptureJournal::Tick();
        GameplayCapture::Tick();
    }
}

void RenderMenu() {
    if (UI::MenuItem("Zenith Recorder - Account", "", RecorderPairing::windowOpen))
        RecorderPairing::windowOpen = !RecorderPairing::windowOpen;
    if (UI::MenuItem("Zenith Recorder - Recordings", "", RecordingDelivery::windowOpen))
        RecordingDelivery::windowOpen = !RecordingDelivery::windowOpen;
    if (UI::MenuItem("Zenith Recorder - Capture", "", GameplayCapture::windowOpen))
        GameplayCapture::windowOpen = !GameplayCapture::windowOpen;
}

void RenderInterface() {
    RecorderPairing::Draw();
    RecordingDelivery::Draw();
    GameplayCapture::Draw();
}

// Best-effort synchronous persistence on plugin unload; hard crashes recover the last valid checkpoint.
void OnDestroyed() {
    if (CaptureJournal::sessionId.Length > 0) {
        if (CaptureJournal::closingRequested) CaptureJournal::Close();
        else GameplayCapture::Stop("plugin_unload");
    }
}
