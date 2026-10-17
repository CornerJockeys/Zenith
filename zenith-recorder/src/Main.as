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
        ZenithRecorder::Tick();
    }
}
