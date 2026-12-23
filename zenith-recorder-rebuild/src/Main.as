// Zenith Recorder: explicitly armed, read-only development capture.
[Setting category = "Zenith Recorder" name = "Enable experimental capture"]
bool ZR_Enabled = false;

[Setting category = "Zenith Recorder" name = "Automatically record eligible sessions"]
bool ZR_AutoArm = false;

[Setting category = "Zenith Recorder" name = "Report approved-room presence to Zenith"]
bool ZR_SharePresence = false;

[Setting category = "Zenith Recorder" name = "Archived retention days (0 = forever; preview only)"]
uint ZR_RetentionDays = 30;

dictionary tickFailures;
void ReportTickFailure(const string &in task) {
    if (tickFailures.Exists(task)) return;
    tickFailures.Set(task, true);
    warn("Zenith Recorder tick failed: " + task);
}

void Main() {
    while (true) {
        yield();
        // Keep observational capture independent of optional account/delivery work.
        try {
            GameplayCapture::Tick();
            tickFailures.Delete("capture");
        } catch {
            GameplayCapture::armed = false;
            GameplayCapture::status = "Capture interrupted; retry stop and save";
            ReportTickFailure("capture");
        }
        try {
            CaptureJournal::Tick();
            tickFailures.Delete("journal");
        } catch {
            ReportTickFailure("journal");
        }
        try {
            RecorderPairing::Tick();
            tickFailures.Delete("pairing");
        } catch {
            ReportTickFailure("pairing");
        }
        try {
            InstanceValidation::Tick();
            tickFailures.Delete("instance");
        } catch {
            ReportTickFailure("instance");
        }
        try {
            RoomPresence::Tick();
            tickFailures.Delete("presence");
        } catch {
            ReportTickFailure("presence");
        }
        try {
            SessionDiscovery::Tick();
            tickFailures.Delete("discovery");
        } catch {
            ReportTickFailure("discovery");
        }
        try {
            RecordingDelivery::Tick();
            tickFailures.Delete("delivery");
        } catch {
            ReportTickFailure("delivery");
        }
        try {
            ReceiptTracking::Tick();
            tickFailures.Delete("receipt");
        } catch {
            ReportTickFailure("receipt");
        }
    }
}

void RenderMenu() {
    if (UI::MenuItem("Zenith Recorder - HTTP audit", "", HttpAudit::windowOpen))
        HttpAudit::windowOpen = !HttpAudit::windowOpen;
    if (UI::MenuItem("Zenith Recorder - Account", "", RecorderPairing::windowOpen))
        RecorderPairing::windowOpen = !RecorderPairing::windowOpen;
    if (UI::MenuItem("Zenith Recorder - Recordings", "", RecordingDelivery::windowOpen))
        RecordingDelivery::windowOpen = !RecordingDelivery::windowOpen;
    if (UI::MenuItem("Zenith Recorder - Capture", "", GameplayCapture::windowOpen))
        GameplayCapture::windowOpen = !GameplayCapture::windowOpen;
}

void RenderInterface() {
    RecorderPairing::Draw();
    HttpAudit::Draw();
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
