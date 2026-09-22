const string LIVE_AUDIENCE = "NadeoLiveServices";

// Configure these values for the room you want to inspect before running the helper.
const uint TARGET_CLUB_ID = 0;
const uint TARGET_ACTIVITY_ID = 0;
const string OUTPUT_FILE = "tm-league-room-probe.json";

void Main() {
    if (TARGET_CLUB_ID == 0 || TARGET_ACTIVITY_ID == 0) {
        print("[TM League Club Room Probe] Configure TARGET_CLUB_ID and TARGET_ACTIVITY_ID before running.");
        return;
    }

    print("[TM League Club Room Probe] Starting read-only probe.");
    print("[TM League Club Room Probe] Club ID: " + TARGET_CLUB_ID + ", activity/room ID: " + TARGET_ACTIVITY_ID);

    NadeoServices::AddAudience(LIVE_AUDIENCE);
    while (!NadeoServices::IsAuthenticated(LIVE_AUDIENCE)) {
        yield();
    }

    const string url = NadeoServices::BaseURLLive()
        + "/api/token/club/" + TARGET_CLUB_ID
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

    print("[TM League Club Room Probe] Saved full room JSON to: " + outputPath);
    print("[TM League Club Room Probe] Read-only probe complete. No write endpoints were called.");
}
