const string CORE_AUDIENCE = "NadeoServices";
const string LIVE_AUDIENCE = "NadeoLiveServices";
const string EXPECTED_ACCOUNT_ID = "d789d7d0-adf8-4fbd-8449-48aa47e61e1d";
const string OUTPUT_FILE = "nadeo-live-refresh-token.json";

bool g_Running = false;
string g_Status = "Ready.";
string g_LastOutputPath = "";

void Main() {
    startnew(GenerateTokenFile);
}

void RenderMenu() {
    if (UI::MenuItem("Zenith Nadeo Session Bootstrap")) {
        if (!g_Running) startnew(GenerateTokenFile);
    }
}

void GenerateTokenFile() {
    if (g_Running) return;
    g_Running = true;
    g_Status = "Waiting for the in-game Nadeo session...";

    try {
        NadeoServices::AddAudience(CORE_AUDIENCE);

        for (uint i = 0; i < 1200 && !NadeoServices::IsAuthenticated(CORE_AUDIENCE); i++) {
            yield();
        }

        if (!NadeoServices::IsAuthenticated(CORE_AUDIENCE)) {
            g_Status = "FAILED: NadeoServices core session did not authenticate.";
            g_Running = false;
            return;
        }

        const string accountId = NadeoServices::GetAccountID();
        if (accountId != EXPECTED_ACCOUNT_ID) {
            g_Status = "REFUSED: logged-in Trackmania account is not ZenithDLTM (" + accountId + ").";
            g_Running = false;
            return;
        }

        g_Status = "Authenticated as ZenithDLTM. Requesting NadeoLiveServices token pair...";

        const string url = NadeoServices::BaseURLCore() + "/v2/authentication/token/nadeoservices";
        auto req = NadeoServices::Post(
            CORE_AUDIENCE,
            url,
            "{\"audience\":\"NadeoLiveServices\"}",
            "application/json"
        );
        req.Start();
        while (!req.Finished()) yield();

        const int responseCode = req.ResponseCode();
        if (responseCode < 200 || responseCode >= 300) {
            g_Status = "FAILED: Nadeo token endpoint returned HTTP " + responseCode + ".";
            g_Running = false;
            return;
        }

        auto result = Json::Parse(req.String());
        if (result is null || !result.HasKey("accessToken") || !result.HasKey("refreshToken")) {
            g_Status = "FAILED: Nadeo response did not contain both accessToken and refreshToken.";
            g_Running = false;
            return;
        }

        const string accessToken = string(result["accessToken"]);
        const string refreshToken = string(result["refreshToken"]);
        if (accessToken.Length == 0 || refreshToken.Length == 0) {
            g_Status = "FAILED: one or both returned tokens were empty.";
            g_Running = false;
            return;
        }

        Json::Value output = Json::Object();
        output["schemaVersion"] = 1;
        output["audience"] = LIVE_AUDIENCE;
        output["accountId"] = accountId;
        output["accessToken"] = accessToken;
        output["refreshToken"] = refreshToken;
        output["generatedAt"] = int64(Time::Stamp);

        const string outputPath = IO::FromStorageFolder(OUTPUT_FILE);
        Json::ToFile(outputPath, output);
        g_LastOutputPath = outputPath;
        g_Status = "SUCCESS: wrote " + OUTPUT_FILE + " to Openplanet plugin storage. Remove the file after Cloudflare bootstrap.";

        print("[Zenith Nadeo Session Bootstrap] Token file written successfully for account " + accountId + ".");
        print("[Zenith Nadeo Session Bootstrap] Output path: " + outputPath);
        print("[Zenith Nadeo Session Bootstrap] Token values were not logged.");
    } catch {
        g_Status = "FAILED: unexpected Openplanet/Nadeo error. Check Openplanet.log for non-secret diagnostics.";
    }

    g_Running = false;
}

void RenderInterface() {
    UI::SetNextWindowSize(vec2(650, 300), UI::Cond::FirstUseEver);
    if (!UI::Begin("Zenith Nadeo Session Bootstrap")) {
        UI::End();
        return;
    }

    UI::TextWrapped("Temporary developer helper for bootstrapping ZenithDLTM's NadeoLiveServices credentials. It refuses to run for any other Trackmania account.");
    UI::Separator();
    UI::TextWrapped(g_Status);

    if (g_LastOutputPath.Length > 0) {
        UI::TextWrapped("Output: " + g_LastOutputPath);
    }

    UI::Separator();
    UI::TextWrapped("The generated JSON contains live access + refresh tokens. Treat it like a password: do not paste it into Discord, GitHub, or chat. Delete it after the refresh token is stored in Cloudflare.");

    if (!g_Running && UI::Button("Generate fresh token file")) {
        startnew(GenerateTokenFile);
    }

    UI::End();
}
