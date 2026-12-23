// Fixed build profile. Packaging selects the testing or production values.
// No user-supplied URLs or shared credential/recording paths.
namespace RecorderBuild {
    const string Environment = "testing";
    const string ApiBaseUrl = "https://zenith-api-test.zenithtrackmania.workers.dev";
    const string DeviceFile = "recorder-device-testing-v1.txt";
    const string RecordingsRoot = "ZenithRecorder";
    const string ExportsRoot = "ZenithRecorderExports";

    bool IsTesting() {
        return Environment == "testing";
    }

    string PairingInstructions() {
        if (IsTesting()) return "Ask the sandbox operator to approve this code.";
        return "Use /recorder pair in the Zenith Discord to approve this code.";
    }
}
