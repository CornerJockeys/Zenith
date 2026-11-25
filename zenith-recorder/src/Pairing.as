// Experimental Openplanet UI. Credentials are never settings or journal fields.
namespace RecorderPairing {
    bool windowOpen = false;
    bool busy = false;
    uint generation = 0;
    string status = "Not linked";
    string pairingId, pairingSecret, userCode, capability, playerTmid, accountId;
    string baseUrl = ""; // Commissioned HTTPS origin supplied by release configuration.
    uint64 expiresAt = 0;

    bool IsLinked() {
        return capability.Length > 0 && Time::Stamp < expiresAt;
    }

    void Disconnect() {
        generation++;
        busy = false;
        pairingId = ""; pairingSecret = ""; userCode = "";
        capability = ""; playerTmid = ""; accountId = ""; expiresAt = 0;
        status = "Not linked";
    }

    string DisplayCode() {
        if (userCode.Length != 16) return userCode;
        return userCode.SubStr(0,4) + "-" + userCode.SubStr(4,4) + "-" + userCode.SubStr(8,4) + "-" + userCode.SubStr(12,4);
    }

    Net::HttpRequest@ Post(const string &in path, const string &in bearer = "") {
        auto req = Net::HttpRequest();
        req.Url = baseUrl + path;
        req.Method = Net::HttpMethod::Post;
        req.Headers["Content-Type"] = "application/json";
        if (bearer.Length > 0) req.Headers["Authorization"] = "Bearer " + bearer;
        req.Body = "{}";
        req.Start();
        return req;
    }

    bool Wait(Net::HttpRequest@ req, uint attempt) {
        uint64 started = Time::Now;
        while (!req.Finished()) {
            if (attempt != generation || Time::Now - started > 15000) return false;
            yield();
        }
        return attempt == generation;
    }

    void Pair() {
        if (busy || IsLinked()) return;
        if (baseUrl.Length == 0 || !baseUrl.StartsWith("https://")) {
            status = "Recorder API is not commissioned";
            return;
        }
        Disconnect();
        uint attempt = generation;
        busy = true;
        status = "Requesting pairing code...";
        try {
            auto req = Post("/v1/recorder/pairings");
            if (!Wait(req, attempt) || req.ResponseCode() != 200) throw("pairing request failed");
            auto data = Json::Parse(req.String());
            pairingId = string(data["pairingId"]);
            pairingSecret = string(data["secret"]);
            userCode = string(data["userCode"]);
            uint64 deadline = uint64(data["expiresAt"]);
            if (pairingId.Length != 32 || pairingSecret.Length != 64 || userCode.Length != 16) throw("invalid response");
            status = "Approve the code in My Zenith on Discord";
            while (attempt == generation && Time::Stamp < deadline) {
                sleep(5000);
                if (attempt != generation) return;
                @req = Post("/v1/recorder/pairings/" + pairingId + "/redeem", pairingSecret);
                if (!Wait(req, attempt)) {
                    if (attempt != generation) return;
                    continue;
                }
                if (req.ResponseCode() == 202 || req.ResponseCode() >= 500) continue;
                if (req.ResponseCode() != 200) throw("pairing unavailable");
                auto result = Json::Parse(req.String());
                string token = string(result["capability"]);
                auto session = result["session"];
                auto actor = session["actor"];
                uint64 expiry = uint64(session["expiresAt"]);
                if (token.Length == 0 || expiry <= Time::Stamp) throw("invalid session");
                playerTmid = string(actor["tmid"]);
                accountId = string(actor["tmAccountId"]);
                capability = token;
                expiresAt = expiry;
                pairingId = ""; pairingSecret = ""; userCode = "";
                busy = false; status = "Linked";
                return;
            }
        } catch {
            // Do not log exception details: request data may contain secrets.
        }
        if (attempt != generation) return;
        Disconnect();
        status = "Pairing expired or failed. Please try again.";
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - Account", windowOpen)) {
            UI::Text(status);
            if (IsLinked()) {
                UI::Text("Zenith ID: " + playerTmid);
                UI::Text("Upload-only session");
                if (UI::Button("Disconnect")) Disconnect();
            } else {
                if (capability.Length > 0) { Disconnect(); status = "Session expired. Link again."; }
                if (busy) {
                    if (userCode.Length > 0) {
                        string code = DisplayCode();
                        UI::InputText("Pairing code", code, UI::InputTextFlags::ReadOnly);
                        UI::SameLine();
                        if (UI::Button("Copy Code")) IO::SetClipboard(code);
                        UI::TextWrapped("Open My Zenith in Discord and approve this code.");
                    }
                    if (UI::Button("Cancel")) Disconnect();
                } else if (UI::Button("Link Recorder")) startnew(Pair);
            }
        }
        UI::End();
    }
}
