// Independent rebuild: testing only until native and owner acceptance.
// Keep the original recorder credentials and evidence separate.
namespace RecorderBuild {
    const string Environment = "testing";
    const string ApiBaseUrl = "https://zenith-api-test.zenithtrackmania.workers.dev";
    const string DeviceFile = "recorder-rebuild-device-testing-v1.txt";
    const string RecordingsRoot = "ZenithRecorderRebuild";
    const string ExportsRoot = "ZenithRecorderRebuildExports";

    bool IsTesting() {
        return Environment == "testing";
    }

    string PairingInstructions() {
        if (IsTesting()) return "Ask the sandbox operator to approve this code.";
        return "Use /recorder pair in the Zenith Discord to approve this code.";
    }
}
