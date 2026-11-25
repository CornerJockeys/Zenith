// Zenith Recorder: new isolated capture implementation.
// This is NOT the historical PROD / MLE recorder.
[Setting category="Zenith Recorder" name="Enable experimental capture"]
bool ZR_Enabled = false;

namespace ZenithRecorder {
    bool wasEnabled = false;
    uint frameCounter = 0;

    void Tick() {
        frameCounter++;
        if (!ZR_Enabled) {
            wasEnabled = false;
            return;
        }
        if (!wasEnabled) {
            wasEnabled = true;
            trace("[Zenith Recorder] Experimental capture enabled; session hooks not connected");
        }
        CheckpointSpeed::Tick();
    }
}

void Main() {
    while (true) {
        yield();
        RecorderPairing::Tick();
        RecordingDelivery::Tick();
        ZenithRecorder::Tick();
    }
}

void RenderMenu() {
    if (UI::MenuItem("Zenith Recorder - Account", "", RecorderPairing::windowOpen))
        RecorderPairing::windowOpen = !RecorderPairing::windowOpen;
    if (UI::MenuItem("Zenith Recorder - Recordings", "", RecordingDelivery::windowOpen))
        RecordingDelivery::windowOpen = !RecordingDelivery::windowOpen;
}

void RenderInterface() {
    RecorderPairing::Draw();
    RecordingDelivery::Draw();
}
