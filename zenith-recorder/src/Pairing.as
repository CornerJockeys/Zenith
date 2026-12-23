// Experimental Openplanet UI. Credentials are never settings or journal fields.
namespace RecorderPairing {
    bool windowOpen = false;
    bool busy = false;
    uint generation = 0;
    string status = "Not linked";
    string pairingId;
    string pairingSecret;
    string userCode;
    string capability;
    string playerTmid;
    string accountId;
    uint64 expiresAt = 0;
    string deviceId;
    string deviceCredential;
    uint64 retryAt = 0;
    const uint PairPollSeconds = 5;
    const uint64 PairLifetimeMs = 300000;
    const uint MaxResponseBytes = 131072;
    const uint RetryStartSeconds = 5;
    const uint RetryMaxSeconds = 300;
    const uint RenewLeadSeconds = 120;
    const uint SessionSlidingTtlSeconds = 3600;
    uint retryDelay = RetryStartSeconds;
    bool storageBlocked = false;
    bool revokePending = false;
    bool initialized = false;

    bool IsLinked() {
        return !revokePending && capability.Length > 0 && Time::Stamp < expiresAt;
    }

    void ClearSession() {
        generation++;
        busy = false;
        ClearChallenge();
        capability = "";
        playerTmid = "";
        accountId = "";
        expiresAt = 0;
        status = "Not linked";
    }

    void ClearChallenge() {
        pairingId = "";
        pairingSecret = "";
        userCode = "";
    }

    // Response shape is the Recorder capability contract in
    // backend/api/src/capability-sessions.js, not an external game API.
    bool ValidSession(Json::Value@ response, const string &in expectedDevice) {
        if (SessionDiscovery::Text(response["status"]) != "ok") return false;
        string token = SessionDiscovery::Text(response["capability"]);
        if (token.Length == 0 || token.Length > MaxResponseBytes) return false;

        auto session = response["session"];
        auto actor = session["actor"];
        auto scopes = session["scopes"];
        if (SessionDiscovery::Text(session["source"]) != "recorder") return false;
        if (SessionDiscovery::Text(session["deviceId"]) != expectedDevice) return false;
        if (!Json::Write(scopes).StartsWith("[") || scopes.Length != 1) return false;
        if (SessionDiscovery::Text(scopes[0]) != "submission.upload") return false;
        if (uint64(session["expiresAt"]) <= Time::Stamp) return false;
        if (uint64(session["slidingTtlSeconds"]) != SessionSlidingTtlSeconds) return false;
        if (!InstanceValidation::ValidIdentifier(SessionDiscovery::Text(actor["tmid"]))) return false;
        return InstanceValidation::ValidIdentifier(SessionDiscovery::Text(actor["tmAccountId"]));
    }

    void AcceptSession(Json::Value@ response) {
        auto session = response["session"];
        auto actor = session["actor"];
        capability = SessionDiscovery::Text(response["capability"]);
        playerTmid = SessionDiscovery::Text(actor["tmid"]);
        accountId = SessionDiscovery::Text(actor["tmAccountId"]);
        expiresAt = uint64(session["expiresAt"]);
    }

    Json::Value@ ReadResponse(Net::HttpRequest@ request) {
        string body = request.String();
        if (body.Length == 0 || body.Length > MaxResponseBytes) throw("invalid response size");
        return Json::Parse(body);
    }

    string DisplayCode() {
        if (userCode.Length != 16) return userCode;
        return userCode.SubStr(0, 4) + "-" + userCode.SubStr(4, 4) + "-" + userCode.SubStr(8, 4) + "-" + userCode.SubStr(12, 4);
    }

    Net::HttpRequest@ CreatePost(const string &in path, const string &in bearer = "") {
        auto request = Net::HttpRequest();
        request.Url = RecorderBuild::ApiBaseUrl + path;
        request.Method = Net::HttpMethod::Post;
        request.Headers["Content-Type"] = "application/json";
        if (bearer.Length > 0) request.Headers["Authorization"] = "Bearer " + bearer;
        request.Body = "{}";
        return request;
    }

    const uint64 RequestTimeoutMs = 15000;

    // Every HTTP operation uses this path, including retries and timeouts.
    // The audit receives a fixed route template, never the request URL.
    bool SendAndWait(Net::HttpRequest@ request, uint attempt, const string &in routeTemplate) {
        uint64 startedAt = Time::Now;
        try {
            if (attempt != generation) {
                HttpAudit::Record(routeTemplate, "cancelled before send", startedAt);
                return false;
            }
            request.Start();
            while (!request.Finished()) {
                if (attempt != generation) {
                    HttpAudit::Record(routeTemplate, "cancelled while awaiting response", startedAt);
                    return false;
                }
                if (Time::Now - startedAt > RequestTimeoutMs) {
                    HttpAudit::Record(routeTemplate, "timeout (no HTTP status received)", startedAt);
                    return false;
                }
                yield();
            }
            int responseCode = request.ResponseCode();
            string outcome = responseCode > 0 ? "HTTP " + tostring(responseCode) : "no HTTP response";
            if (attempt != generation) outcome += " (account context changed)";
            HttpAudit::Record(routeTemplate, outcome, startedAt);
            return attempt == generation;
        } catch {
            HttpAudit::Record(routeTemplate, "request start or transport error", startedAt);
            return false;
        }
    }

    void Pair() {
        if (busy || IsLinked() || deviceCredential.Length > 0 || storageBlocked) return;
        if (RecorderBuild::ApiBaseUrl.Length == 0 || !RecorderBuild::ApiBaseUrl.StartsWith("https://")) {
            status = "Recorder API is not commissioned";
            return;
        }
        ClearSession();
        uint attempt = generation;
        busy = true;
        status = "Requesting pairing code...";
        try {
            auto request = CreatePost("/v1/recorder/pairings");
            if (!SendAndWait(request, attempt, "POST /v1/recorder/pairings") || request.ResponseCode() != 200) throw("pairing request failed");
            auto data = ReadResponse(request);
            pairingId = SessionDiscovery::Text(data["pairingId"]);
            pairingSecret = SessionDiscovery::Text(data["secret"]);
            userCode = SessionDiscovery::Text(data["userCode"]);
            uint64 deadline = uint64(data["expiresAt"]);
            uint64 startedAt = Time::Now;
            if (!Hex(pairingId, 32) || !Hex(pairingSecret, 64) ||
                !Hex(userCode.ToLower(), 16) ||
                deadline <= Time::Stamp || uint(data["pollIntervalSeconds"]) != PairPollSeconds)
                throw("invalid pairing response");
            status = RecorderBuild::PairingInstructions();

            while (attempt == generation && Time::Stamp < deadline &&
                Time::Now - startedAt < PairLifetimeMs) {
                sleep(PairPollSeconds * 1000);
                if (attempt != generation) return;
                if (Time::Stamp >= deadline || Time::Now - startedAt >= PairLifetimeMs) break;
                @request = CreatePost("/v1/recorder/pairings/" + pairingId + "/redeem", pairingSecret);
                if (!SendAndWait(request, attempt, "POST /v1/recorder/pairings/{pairingId}/redeem")) {
                    if (attempt != generation) return;
                    continue;
                }
                if (request.ResponseCode() == 202 || request.ResponseCode() >= 500) continue;
                if (request.ResponseCode() != 200) throw("pairing unavailable");
                auto sessionResponse = ReadResponse(request);
                string issuedDevice = SessionDiscovery::Text(sessionResponse["deviceId"]);
                string issuedCredential = SessionDiscovery::Text(sessionResponse["deviceCredential"]);
                if (issuedDevice != pairingId || issuedCredential != pairingSecret ||
                    !ValidSession(sessionResponse, issuedDevice)) throw("invalid pairing session");
                deviceId = issuedDevice;
                deviceCredential = issuedCredential;
                bool saved = SaveDevice();
                AcceptSession(sessionResponse);
                ClearChallenge();
                busy = false;
                status = saved ? "Linked" : "Linked for this launch only - credential save failed";
                return;
            }
        } catch {
            // Do not log exception details: request data may contain secrets.
        }
        if (attempt != generation) return;
        ClearSession();
        status = "Pairing expired or failed. Please try again.";
    }

    bool Hex(const string &in value, uint length) {
        if (value.Length != length) return false;
        for (uint i = 0; i < length; i++) {
            uint ch = value[i];
            if (!((ch >= 48 && ch <= 57) || (ch >= 97 && ch <= 102))) return false;
        }
        return true;
    }

    string DevicePath() {
        // Release origin must be fixed, not user-supplied; file contents also bind origin.
        return IO::FromStorageFolder(RecorderBuild::DeviceFile);
    }

    string DeviceContents() {
        return RecorderBuild::ApiBaseUrl + "\n" + deviceId + "\n" + deviceCredential + "\n" + (revokePending ? "revoke" : "active") + "\n";
    }

    bool SaveDevice() {
        try {
            {
                IO::File file(DevicePath(), IO::FileMode::Write);
                file.Write(DeviceContents());
            }
            IO::File check(DevicePath(), IO::FileMode::Read);
            return check.ReadToEnd() == DeviceContents();
        } catch { return false; }
    }

    bool ForgetDevice() {
        // Overwrite with a non-secret tombstone, then verify. Never claim secure erasure.
        bool ok = false;
        try {
            {
                IO::File file(DevicePath(), IO::FileMode::Write);
                file.Write("revoked\n");
            }
            IO::File check(DevicePath(), IO::FileMode::Read);
            ok = check.ReadToEnd() == "revoked\n";
        } catch {
            ok = false;
        }
        deviceId = "";
        deviceCredential = "";
        revokePending = false;
        ClearSession();
        storageBlocked = !ok;
        status = ok ? "Not linked" : "Device revoked; local credential cleanup failed";
        return ok;
    }

    void LoadDevice() {
        if (initialized) return;
        initialized = true;
        if (RecorderBuild::ApiBaseUrl.Length == 0 || !RecorderBuild::ApiBaseUrl.StartsWith("https://")) {
            status = "Recorder API is not commissioned";
            return;
        }
        try {
            if (!IO::FileExists(DevicePath())) return;
            IO::File file(DevicePath(), IO::FileMode::Read);
            string contents = file.ReadToEnd();
            if (contents == "revoked\n") return;
            auto fields = contents.Split("\n");
            if (fields.Length < 4 || fields[0] != RecorderBuild::ApiBaseUrl || !Hex(fields[1], 32) || !Hex(fields[2], 64) ||
                (fields[3] != "active" && fields[3] != "revoke")) {
                storageBlocked = true;
                status = "Invalid credential file or different environment";
                return;
            }
            deviceId = fields[1];
            deviceCredential = fields[2];
            revokePending = fields[3] == "revoke";
            status = revokePending ? "Revocation pending" : "Restoring authorization...";
        } catch {
            storageBlocked = true;
            status = "Could not read saved authorization";
        }
    }

    void ScheduleRetry() {
        retryAt = Time::Stamp + retryDelay;
        retryDelay = Math::Min(retryDelay*2, RetryMaxSeconds);
        status = revokePending ? "Revocation pending - retrying" : "Connection unavailable - authorization retained";
    }

    void Renew() {
        if (busy || revokePending || deviceCredential.Length == 0) return;
        busy = true;
        uint attempt = generation;
        try {
            auto request = CreatePost("/v1/recorder/devices/" + deviceId + "/renew", deviceCredential);
            if (!SendAndWait(request, attempt, "POST /v1/recorder/devices/{deviceId}/renew")) throw("timeout");
            if (request.ResponseCode() == 401) {
                ForgetDevice();
                if (!storageBlocked) status = "Authorization expired or revoked - link again";
                return;
            }
            if (request.ResponseCode() != 200) throw("renewal failed");
            auto sessionResponse = ReadResponse(request);
            if (!ValidSession(sessionResponse, deviceId)) throw("invalid session");
            AcceptSession(sessionResponse);
            retryDelay = RetryStartSeconds;
            retryAt = 0;
            status = "Linked";
        } catch {
            if (attempt == generation) ScheduleRetry();
        }
        if (attempt == generation) busy = false;
    }

    void Revoke() {
        if (busy || deviceCredential.Length == 0) return;
        revokePending = true;
        capability = "";
        expiresAt = 0;
        bool saved = SaveDevice(); // Preserve the intent across restart before contacting backend.
        busy = true;
        uint attempt = generation;
        try {
            auto request = CreatePost("/v1/recorder/devices/" + deviceId + "/revoke", deviceCredential);
            if (!SendAndWait(request, attempt, "POST /v1/recorder/devices/{deviceId}/revoke")) throw("timeout");
            if (request.ResponseCode() != 200 && request.ResponseCode() != 401) throw("revocation failed");
            ForgetDevice();
            return;
        } catch {
            if (attempt == generation) {
                ScheduleRetry();
                if (!saved) status = "Revocation pending - could not persist disconnect intent";
            }
        }
        if (attempt == generation) busy = false;
    }

    void Tick() {
        if (!initialized) LoadDevice();
        if (busy || storageBlocked || deviceCredential.Length == 0 || Time::Stamp < retryAt) return;
        if (revokePending) {
            startnew(Revoke);
            return;
        }
        if (capability.Length == 0 || expiresAt <= Time::Stamp + RenewLeadSeconds) startnew(Renew);
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - Account", windowOpen)) {
            UI::Text(status);
            UI::Text("Environment: " + RecorderBuild::Environment);
            if (IsLinked()) {
                UI::Text("Zenith ID: " + playerTmid);
                UI::Text("Upload-only session");
                if (!busy && UI::Button("Disconnect")) startnew(Revoke);
            } else {
                if (deviceCredential.Length > 0) {
                    UI::TextWrapped("Authorization saved. Reconnect when the service is available.");
                    if (!busy && !revokePending && UI::Button("Reconnect")) startnew(Renew);
                    if (!busy && UI::Button("Disconnect / retry revocation")) startnew(Revoke);
                    UI::End();
                    return;
                }
                if (storageBlocked) {
                    UI::TextWrapped("Credential storage could not be read or cleared. Resolve the local storage issue before linking.");
                    UI::End();
                    return;
                }
                if (busy) {
                    if (userCode.Length > 0) {
                        string code = DisplayCode();
                        UI::InputText("Pairing code", code, UI::InputTextFlags::ReadOnly);
                        UI::SameLine();
                        if (UI::Button("Copy Code")) IO::SetClipboard(code);
                        UI::TextWrapped(RecorderBuild::PairingInstructions());
                    }
                    if (UI::Button("Cancel")) ClearSession();
                } else if (UI::Button("Link Recorder")) startnew(Pair);
            }
        }
        UI::End();
    }
}
