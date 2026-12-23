namespace Account {
    string deviceId;
    string credential;
    string token;
    string owner;
    string gameAccount;
    string code;
    string status = "Not linked";
    uint64 expiresAt = 0;
    uint64 retryAt = 0;
    uint retrySeconds = 5;
    uint epoch = 0;
    bool busy = false;
    bool revoking = false;
    bool storageBlocked = false;
    bool windowOpen = false;
    const uint renewLeadSeconds = 120;
    const uint retryMaxSeconds = 300;
    const uint pollSeconds = 5;
    const uint pairLifetimeMs = 300000;

    bool Linked() {
        return !revoking && token.Length > 0 && expiresAt > Time::Stamp;
    }

    bool Current(uint expectedEpoch) {
        return Linked() && expectedEpoch == epoch;
    }

    void ClearToken() {
        token = "";
        expiresAt = 0;
    }

    void Reset() {
        epoch++;
        busy = false;
        ClearToken();
        owner = "";
        gameAccount = "";
        code = "";
    }

    string DevicePath() {
        return Files::Path("device.txt");
    }

    bool SaveDevice() {
        return Files::Write(DevicePath(), Config::apiOrigin + "\n" + deviceId + "\n" + credential + "\n" +
            (revoking ? "revoke" : "active") + "\n");
    }

    void ForgetDevice() {
        storageBlocked = !Files::Write(DevicePath(), "revoked\n");
        deviceId = "";
        credential = "";
        revoking = false;
        Reset();
        status = storageBlocked ? "Device revoked; local credential cleanup failed" : "Not linked";
    }

    void Load() {
        try {
            if (!IO::FileExists(DevicePath())) return;
            string contents = Files::Read(DevicePath());
            if (contents == "revoked\n") return;
            auto fields = contents.Split("\n");
            if (fields.Length < 4 || fields[0] != Config::apiOrigin ||
                !IsHex(fields[1], 32) || !IsHex(fields[2], 64) ||
                (fields[3] != "active" && fields[3] != "revoke")) {
                storageBlocked = true;
                status = "Invalid or other-environment credential file";
                return;
            }
            deviceId = fields[1];
            credential = fields[2];
            revoking = fields[3] == "revoke";
            status = revoking ? "Revocation pending" : "Restoring authorization";
        } catch {
            storageBlocked = true;
            status = "Credential file could not be read";
        }
    }

    bool Accept(Json::Value@ response, const string &in expectedDevice) {
        try {
            auto session = response["session"];
            if (!IsObject(session)) return false;
            auto actor = session["actor"];
            if (!IsObject(actor)) return false;
            auto scopes = session["scopes"];
            string capability = JsonText(response["capability"]);
            string playerId = JsonText(actor["tmid"]);
            string account = JsonText(actor["tmAccountId"]);
            if (!IsNumber(session["expiresAt"]) ||
                !IsNumber(session["slidingTtlSeconds"])) return false;
            uint64 expiry = uint64(session["expiresAt"]);
            if (JsonText(response["status"]) != "ok" || capability.Length == 0 ||
                JsonText(session["source"]) != "recorder" || JsonText(session["deviceId"]) != expectedDevice ||
                !IsArray(scopes) || scopes.Length != 1 || JsonText(scopes[0]) != "submission.upload" ||
                expiry <= Time::Stamp || uint(session["slidingTtlSeconds"]) != 3600 ||
                !ValidId(playerId, false) || !ValidId(account, false)) return false;
            if (owner.Length > 0 && (owner != playerId || gameAccount != account)) epoch++;
            owner = playerId;
            gameAccount = account;
            token = capability;
            expiresAt = expiry;
            retryAt = 0;
            retrySeconds = 5;
            return true;
        } catch {
            return false;
        }
    }

    bool AwaitApproval(const string &in pairingId, const string &in secret, uint64 deadline, uint pairEpoch) {
        uint64 started = Time::Now;
        while (Time::Stamp < deadline && Time::Now - started < pairLifetimeMs) {
            sleep(pollSeconds * 1000);
            if (pairEpoch != epoch) return false;
            if (Time::Stamp >= deadline || Time::Now - started >= pairLifetimeMs) break;
            auto reply = ZenithAPI::Redeem(pairingId, secret);
            if (pairEpoch != epoch) return false;
            if (reply.code == 202 || reply.code >= 500 || reply.code <= 0) continue;
            if (!reply.Ok()) {
                status = "Pairing rejected; request a new code";
                return false;
            }
            if (JsonText(reply.json["deviceId"]) != pairingId ||
                JsonText(reply.json["deviceCredential"]) != secret || !Accept(reply.json, pairingId)) {
                status = "Invalid pairing response";
                return false;
            }
            deviceId = pairingId;
            credential = secret;
            code = "";
            status = SaveDevice() ? "Linked" : "Linked for this launch; credential save failed";
            return true;
        }
        if (pairEpoch == epoch) status = "Pairing expired; try again";
        return false;
    }

    bool RequestPairing(uint pairEpoch) {
        auto reply = ZenithAPI::OpenPairing();
        if (pairEpoch != epoch) return false;
        if (!reply.Ok()) {
            status = "Could not request pairing code";
            return false;
        }
        auto challenge = reply.json;
        string pairingId = JsonText(challenge["pairingId"]);
        string secret = JsonText(challenge["secret"]);
        string userCode = JsonText(challenge["userCode"]);
        if (!IsNumber(challenge["expiresAt"]) ||
            !IsNumber(challenge["pollIntervalSeconds"])) {
            status = "Invalid pairing expiry or poll interval";
            return false;
        }
        uint64 deadline = uint64(challenge["expiresAt"]);
        if (!IsHex(pairingId, 32) || !IsHex(secret, 64) || !IsHex(userCode.ToLower(), 16) ||
            deadline <= Time::Stamp || uint(challenge["pollIntervalSeconds"]) != pollSeconds) {
            status = "Invalid pairing response";
            return false;
        }
        code = userCode;
        status = Config::environment == "testing" ? "Ask the sandbox operator to approve this code" :
            "Approve with /recorder pair in Zenith Discord";
        return AwaitApproval(pairingId, secret, deadline, pairEpoch);
    }

    void Pair() {
        if (busy || storageBlocked || deviceId.Length > 0) return;
        Reset();
        uint pairEpoch = epoch;
        busy = true;
        status = "Requesting pairing code";
        bool linked = false;
        try { linked = RequestPairing(pairEpoch); }
        catch { status = "Pairing response not confirmed"; }
        if (pairEpoch != epoch) return;
        if (linked) {
            busy = false;
            return;
        }
        Reset();
    }

    void Retry(const string &in message) {
        retryAt = Time::Stamp + retrySeconds;
        retrySeconds = Math::Min(retrySeconds * 2, retryMaxSeconds);
        status = message;
        busy = false;
    }

    void Renew() {
        if (busy || revoking || credential.Length == 0) return;
        busy = true;
        auto reply = ZenithAPI::Renew(deviceId, credential);
        if (reply.code == 401) {
            ForgetDevice();
            if (!storageBlocked) status = "Authorization revoked or expired; link again";
            return;
        }
        if (reply.Ok() && Accept(reply.json, deviceId)) {
            busy = false;
            status = "Linked";
            return;
        }
        Retry(reply.Ok() ? "Invalid renewal response; authorization retained" :
            "Renewal not confirmed; authorization retained");
    }

    void Revoke() {
        if (busy || credential.Length == 0) return;
        busy = true;
        if (!revoking) epoch++;
        revoking = true;
        ClearToken();
        bool saved = SaveDevice();
        auto reply = ZenithAPI::Revoke(deviceId, credential);
        if (reply.code == 401 || (reply.Ok() && JsonText(reply.json["status"]) == "revoked")) {
            ForgetDevice();
            return;
        }
        Retry(saved ? "Revocation pending" : "Revocation pending; intent could not be saved");
    }

    void Tick() {
        if (busy || storageBlocked || credential.Length == 0 || Time::Stamp < retryAt) return;
        if (revoking) startnew(Revoke);
        else if (expiresAt <= Time::Stamp + renewLeadSeconds || token.Length == 0) startnew(Renew);
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - Account", windowOpen)) {
            UI::Text(Config::environment + " | " + status);
            if (Linked()) {
                UI::Text("Zenith ID: " + owner);
                if (!busy && UI::Button("Disconnect")) startnew(Revoke);
            } else if (storageBlocked) {
                UI::TextWrapped("Resolve credential storage before linking again.");
            } else if (deviceId.Length > 0) {
                if (!busy && !revoking && UI::Button("Reconnect")) startnew(Renew);
                if (!busy && UI::Button("Disconnect / retry revocation")) startnew(Revoke);
            } else if (busy) {
                if (code.Length > 0) {
                    string display = code.SubStr(0, 4) + "-" + code.SubStr(4, 4) + "-" +
                        code.SubStr(8, 4) + "-" + code.SubStr(12, 4);
                    UI::InputText("Pairing code", display, UI::InputTextFlags::ReadOnly);
                    if (UI::Button("Copy code")) IO::SetClipboard(display);
                }
                if (UI::Button("Cancel")) {
                    Reset();
                    status = "Not linked";
                }
            } else if (UI::Button("Link recorder")) startnew(Pair);
        }
        UI::End();
    }
}
