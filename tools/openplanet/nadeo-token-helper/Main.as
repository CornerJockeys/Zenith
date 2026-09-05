const string LIVE_AUDIENCE = "NadeoLiveServices";
const uint MLE_CLUB_ID = 51617;
const uint TARGET_ACTIVITY_ID = 1162515;
const string OUTPUT_FILE = "mle-room-1162515.json";

void Main() {
    print("[MLE Club Room Probe] Starting read-only probe.");
    print("[MLE Club Room Probe] Club ID: " + MLE_CLUB_ID + ", activity/room ID: " + TARGET_ACTIVITY_ID);

    NadeoServices::AddAudience(LIVE_AUDIENCE);
    while (!NadeoServices::IsAuthenticated(LIVE_AUDIENCE)) {
        yield();
    }

    const string url = NadeoServices::BaseURLLive()
        + "/api/token/club/" + MLE_CLUB_ID
        + "/room/" + TARGET_ACTIVITY_ID;

    auto req = NadeoServices::Get(LIVE_AUDIENCE, url);
    req.Start();
    while (!req.Finished()) {
        yield();
    }

    const string body = req.String();
    auto roomJson = Json::Parse(body);
    const string outputPath = IO::FromStorageFolder(OUTPUT_FILE);
    Json::ToFile(outputPath, roomJson);

    print("[MLE Club Room Probe] Saved full room JSON to: " + outputPath);
    print("[MLE Club Room Probe] Read-only probe complete. No write endpoints were called.");
}
