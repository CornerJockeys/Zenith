// Experimental Openplanet UI. Credentials are never settings or journal fields.
namespace RecorderPairing {
    bool windowOpen = false;
    bool busy = false;
    uint generation = 0;
    string status = "Not linked";
    string pairingId, pairingSecret, userCode, capability, playerTmid, accountId;
    const string baseUrl = "https://zenith-api-test.zenithtrackmania.workers.dev"; // Development build only.
    uint64 expiresAt = 0;
    string deviceId, deviceCredential;
    uint64 retryAt = 0;
    uint retryDelay = 5;
    bool storageBlocked = false;
    bool revokePending = false;
    bool initialized = false;

    bool IsLinked() {
        return !revokePending && capability.Length > 0 && Time::Stamp < expiresAt;
    }

    void ClearSession() {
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
        if (busy || IsLinked() || deviceCredential.Length > 0 || storageBlocked) return;
        if (baseUrl.Length == 0 || !baseUrl.StartsWith("https://")) {
            status = "Recorder API is not commissioned";
            return;
        }
        ClearSession();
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
            status = "Ask the sandbox operator to approve this code";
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
                deviceId = string(result["deviceId"]);
                deviceCredential = string(result["deviceCredential"]);
                if (!Hex(deviceId,32) || !Hex(deviceCredential,64)) { deviceId=""; deviceCredential=""; throw("invalid device"); }
                bool saved = SaveDevice();
                playerTmid = string(actor["tmid"]);
                accountId = string(actor["tmAccountId"]);
                capability = token;
                expiresAt = expiry;
                pairingId = ""; pairingSecret = ""; userCode = "";
                busy = false; status = saved ? "Linked" : "Linked for this launch only - credential save failed";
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
        for (uint i=0; i<length; i++) {
            uint ch=value[i];
            if (!((ch>=48 && ch<=57)||(ch>=97 && ch<=102))) return false;
        }
        return true;
    }

    string DevicePath() {
        // Release origin must be fixed, not user-supplied; file contents also bind origin.
        return IO::FromStorageFolder("recorder-device-testing-v1.txt");
    }

    string DeviceContents() {
        return baseUrl + "\n" + deviceId + "\n" + deviceCredential + "\n" + (revokePending ? "revoke" : "active") + "\n";
    }

    bool SaveDevice() {
        try {
            { IO::File file(DevicePath(), IO::FileMode::Write); file.Write(DeviceContents()); }
            IO::File check(DevicePath(), IO::FileMode::Read);
            return check.ReadToEnd() == DeviceContents();
        } catch { return false; }
    }

    bool ForgetDevice() {
        // Overwrite with a non-secret tombstone, then verify. Never claim secure erasure.
        bool ok=false;
        try {
            { IO::File file(DevicePath(), IO::FileMode::Write); file.Write("revoked\n"); }
            IO::File check(DevicePath(), IO::FileMode::Read);
            ok=check.ReadToEnd()=="revoked\n";
        } catch {}
        deviceId=""; deviceCredential=""; revokePending=false;
        ClearSession();
        storageBlocked=!ok;
        status=ok ? "Not linked" : "Device revoked; local credential cleanup failed";
        return ok;
    }

    void LoadDevice() {
        if (initialized) return;
        initialized=true;
        if (baseUrl.Length==0 || !baseUrl.StartsWith("https://")) {
            status="Recorder API is not commissioned"; return;
        }
        try {
            if (!IO::FileExists(DevicePath())) return;
            IO::File file(DevicePath(),IO::FileMode::Read);
            string contents=file.ReadToEnd();
            if (contents=="revoked\n") return;
            auto fields=contents.Split("\n");
            if (fields.Length<4 || fields[0]!=baseUrl || !Hex(fields[1],32) || !Hex(fields[2],64) || (fields[3]!="active" && fields[3]!="revoke")) {
                storageBlocked=true; status="Invalid credential file or different environment"; return;
            }
            deviceId=fields[1]; deviceCredential=fields[2]; revokePending=fields[3]=="revoke";
            status=revokePending ? "Revocation pending" : "Restoring authorization...";
        } catch {
            storageBlocked=true; status="Could not read saved authorization";
        }
    }

    void ScheduleRetry() {
        retryAt=Time::Stamp+retryDelay;
        retryDelay=Math::Min(retryDelay*2, uint(300));
        status=revokePending ? "Revocation pending - retrying" : "Connection unavailable - authorization retained";
    }

    void Renew() {
        if (busy || revokePending || deviceCredential.Length==0) return;
        busy=true;
        uint attempt=generation;
        try {
            auto req=Post("/v1/recorder/devices/"+deviceId+"/renew",deviceCredential);
            if (!Wait(req,attempt)) throw("timeout");
            if (req.ResponseCode()==401) {
                ForgetDevice(); if (!storageBlocked) status="Authorization expired or revoked - link again"; return;
            }
            if (req.ResponseCode()!=200) throw("renewal failed");
            auto result=Json::Parse(req.String());
            auto session=result["session"];
            auto actor=session["actor"];
            string token=string(result["capability"]);
            uint64 expiry=uint64(session["expiresAt"]);
            if (string(session["deviceId"])!=deviceId || token.Length==0 || expiry<=Time::Stamp) throw("invalid session");
            capability=token; expiresAt=expiry; playerTmid=string(actor["tmid"]); accountId=string(actor["tmAccountId"]);
            retryDelay=5; retryAt=0; status="Linked";
        } catch { if(attempt==generation) ScheduleRetry(); }
        if(attempt==generation) busy=false;
    }

    void Revoke() {
        if (busy || deviceCredential.Length==0) return;
        revokePending=true;
        capability=""; expiresAt=0;
        bool saved=SaveDevice(); // Preserve the intent across restart before contacting backend.
        busy=true; uint attempt=generation;
        try {
            auto req=Post("/v1/recorder/devices/"+deviceId+"/revoke",deviceCredential);
            if (!Wait(req,attempt)) throw("timeout");
            if (req.ResponseCode()!=200 && req.ResponseCode()!=401) throw("revocation failed");
            ForgetDevice(); return;
        } catch {
            if(attempt==generation) {
                ScheduleRetry();
                if(!saved) status="Revocation pending - could not persist disconnect intent";
            }
        }
        if(attempt==generation) busy=false;
    }

    void Tick() {
        if(!initialized) LoadDevice();
        if(busy || storageBlocked || deviceCredential.Length==0 || Time::Stamp<retryAt) return;
        if(revokePending) { startnew(Revoke); return; }
        if(capability.Length==0 || expiresAt<=Time::Stamp+120) startnew(Renew);
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - Account", windowOpen)) {
            UI::Text(status);
            if (IsLinked()) {
                UI::Text("Zenith ID: " + playerTmid);
                UI::Text("Upload-only session");
                if (!busy && UI::Button("Disconnect")) startnew(Revoke);
            } else {
                if (deviceCredential.Length > 0) {
                    UI::TextWrapped("Authorization saved. Reconnect when the service is available.");
                    if (!busy && !revokePending && UI::Button("Reconnect")) startnew(Renew);
                    if (!busy && UI::Button("Disconnect / retry revocation")) startnew(Revoke);
                    UI::End(); return;
                }
                if (storageBlocked) { UI::TextWrapped("Credential storage could not be read or cleared. Resolve the local storage issue before linking."); UI::End(); return; }
                if (busy) {
                    if (userCode.Length > 0) {
                        string code = DisplayCode();
                        UI::InputText("Pairing code", code, UI::InputTextFlags::ReadOnly);
                        UI::SameLine();
                        if (UI::Button("Copy Code")) IO::SetClipboard(code);
                        UI::TextWrapped("Testing environment only. Ask the sandbox operator to approve this code.");
                    }
                    if (UI::Button("Cancel")) ClearSession();
                } else if (UI::Button("Link Recorder")) startnew(Pair);
            }
        }
        UI::End();
    }
}
