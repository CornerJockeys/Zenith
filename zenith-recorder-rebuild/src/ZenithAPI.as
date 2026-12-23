namespace ZenithAPI {
    const uint timeoutMs = 15000;
    const uint maxResponse = 128 * 1024;
    const uint logPageSize = 200;
    array<string> log;
    string logName;
    string logPath;
    uint logPage = 0;
    bool logSaved = true;
    bool windowOpen = false;

    class Reply {
        int code = 0;
        string error;
        Json::Value@ json = Json::Value();
        bool Ok() { return code == 200 && error.Length == 0; }
    }

    void Record(const string &in route, const string &in outcome, uint64 started) {
        if (logName.Length == 0) logName = "http-" + tostring(Time::Stamp) + "-" + tostring(Time::Now);
        if (log.Length >= logPageSize) {
            log.Resize(0);
            logPage++;
        }
        log.InsertLast(tostring(Time::Stamp) + " | " + route + " | " + outcome + " | " +
            tostring(Time::Now - started) + " ms");
        logPath = Files::Path(logName + "-" + tostring(logPage) + ".log");
        string contents;
        for (uint i = 0; i < log.Length; i++) contents += log[i] + "\n";
        logSaved = Files::Write(logPath, contents);
    }

    Reply@ Send(Net::HttpRequest@ request, const string &in route, uint epoch) {
        auto reply = Reply();
        uint64 started = Time::Now;
        try {
            if (epoch != Account::epoch) reply.error = "Cancelled";
            else {
                request.Start();
                while (!request.Finished()) {
                    if (epoch != Account::epoch) {
                        reply.error = "Account changed";
                        break;
                    }
                    if (Time::Now - started >= timeoutMs) {
                        reply.error = "Timeout";
                        break;
                    }
                    yield();
                }
                if (reply.error.Length == 0) {
                    reply.code = request.ResponseCode();
                    if (epoch != Account::epoch) reply.error = "Account changed";
                    else if (reply.code <= 0) reply.error = "No HTTP response";
                    else if (reply.code == 200) {
                        string body = request.String();
                        if (body.Length == 0 || body.Length > maxResponse) reply.error = "Invalid response size";
                        else {
                            try {
                                @reply.json = Json::Parse(body);
                                if (!IsObject(reply.json)) reply.error = "Expected JSON object";
                            }
                            catch { reply.error = "Invalid JSON"; }
                        }
                    }
                }
            }
        } catch {
            reply.error = "Transport error";
        }
        string outcome = reply.code > 0 ? "HTTP " + tostring(reply.code) : "No HTTP status";
        if (reply.error.Length > 0) outcome += " - " + reply.error;
        Record(route, outcome, started);
        return reply;
    }

    Net::HttpRequest@ Request(const string &in path, Net::HttpMethod method, const string &in bearer = "") {
        auto request = Net::HttpRequest();
        request.Url = Config::apiOrigin + path;
        request.Method = method;
        if (bearer.Length > 0) request.Headers["Authorization"] = "Bearer " + bearer;
        if (method == Net::HttpMethod::Post) {
            request.Headers["Content-Type"] = "application/json";
            request.Body = "{}";
        }
        return request;
    }

    Reply@ OpenPairing() {
        return Send(Request("/v1/recorder/pairings", Net::HttpMethod::Post), "POST /v1/recorder/pairings", Account::epoch);
    }

    Reply@ Redeem(const string &in pairingId, const string &in secret) {
        auto request = Request("/v1/recorder/pairings/" + pairingId + "/redeem", Net::HttpMethod::Post, secret);
        return Send(request, "POST /v1/recorder/pairings/{pairingId}/redeem", Account::epoch);
    }

    Reply@ Renew(const string &in device, const string &in credential) {
        auto request = Request("/v1/recorder/devices/" + device + "/renew", Net::HttpMethod::Post, credential);
        return Send(request, "POST /v1/recorder/devices/{deviceId}/renew", Account::epoch);
    }

    Reply@ Revoke(const string &in device, const string &in credential) {
        auto request = Request("/v1/recorder/devices/" + device + "/revoke", Net::HttpMethod::Post, credential);
        return Send(request, "POST /v1/recorder/devices/{deviceId}/revoke", Account::epoch);
    }

    Reply@ Instance(const string &in instanceId, const string &in login, const string &in account) {
        auto request = Request("/v1/recorder/instance", Net::HttpMethod::Get, Account::token);
        request.Headers["X-Zenith-Recorder-Instance"] = instanceId;
        request.Headers["X-Zenith-Recorder-Version"] = Config::version;
        if (login.Length > 0) request.Headers["X-Zenith-Observed-Room"] = login;
        if (account.Length > 0) request.Headers["X-Zenith-Observed-Account"] = account;
        return Send(request, "GET /v1/recorder/instance", Account::epoch);
    }

    Reply@ Whitelist() {
        return Send(Request("/v1/recorder/whitelist", Net::HttpMethod::Get, Account::token),
            "GET /v1/recorder/whitelist", Account::epoch);
    }

    Reply@ Presence(Json::Value@ presence) {
        auto request = Request("/v1/recorder/presence", Net::HttpMethod::Post, Account::token);
        request.Body = Json::Write(presence);
        return Send(request, "POST /v1/recorder/presence", Account::epoch);
    }

    Reply@ Sessions(const string &in cursor) {
        string path = "/v1/recorder/sessions";
        if (cursor.Length > 0) path += "?cursor=" + cursor;
        return Send(Request(path, Net::HttpMethod::Get, Account::token), "GET /v1/recorder/sessions", Account::epoch);
    }

    Reply@ Context(const string &in kind, const string &in sessionId) {
        auto request = Request("/v1/recorder/" + kind + "/" + sessionId + "/context", Net::HttpMethod::Get, Account::token);
        return Send(request, "GET /v1/recorder/" + kind + "/{sessionId}/context", Account::epoch);
    }

    Reply@ Attribution(const string &in matchId) {
        auto request = Request("/v1/recorder/matches/" + matchId + "/attribution", Net::HttpMethod::Get, Account::token);
        return Send(request, "GET /v1/recorder/matches/{matchId}/attribution", Account::epoch);
    }

    Reply@ Receipt(const string &in kind, const string &in sessionId, const string &in receiptId) {
        auto request = Request("/v1/recorder/" + kind + "/" + sessionId + "/receipts/" + receiptId, Net::HttpMethod::Get, Account::token);
        return Send(request, "GET /v1/recorder/" + kind + "/{sessionId}/receipts/{receiptId}", Account::epoch);
    }

    Reply@ Upload(const string &in kind, const string &in sessionId, const string &in recordingId,
        const string &in claim, const string &in recordingBytes) {
        auto request = Request("/v1/recorder/" + kind + "/" + sessionId + "/recordings", Net::HttpMethod::Post, Account::token);
        request.Headers["X-Recording-Id"] = recordingId;
        request.Headers["X-Recording-Filename"] = recordingId + ".json";
        if (kind == "matches") request.Headers["X-Franchise-Key"] = claim;
        request.Body = recordingBytes;
        return Send(request, "POST /v1/recorder/" + kind + "/{sessionId}/recordings", Account::epoch);
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - HTTP log", windowOpen)) {
            UI::TextWrapped(logSaved ? "Saved: " + logPath : "Log write failed; entries available below");
            if (logPath.Length > 0 && UI::Button("Copy log file path")) IO::SetClipboard(logPath);
            string contents;
            for (uint i = 0; i < log.Length; i++) contents += log[i] + "\n";
            if (UI::Button("Copy current log")) IO::SetClipboard(contents);
            for (uint i = log.Length; i > 0; i--) UI::TextWrapped(log[i - 1]);
        }
        UI::End();
    }
}
