// Zenith Recorder: explicitly armed, read-only development capture.
[Setting category="Zenith Recorder" name="Enable experimental capture"]
bool ZR_Enabled = false;

void Main() {
    while (true) {
        yield();
        RecorderPairing::Tick();
        RecordingDelivery::Tick();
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
