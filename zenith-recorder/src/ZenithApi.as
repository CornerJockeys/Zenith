// Transport and response decoding for the fixed Zenith Recorder backend.
namespace ZenithApi {
    string capability;
    uint64 expiresAt = 0;
    const uint64 RequestTimeoutMs = 15000;

    class Reply {
        bool completed = false;
        int code = 0;
        string body;
    }

    void SetCapability(const string &in token, uint64 expiration) {
        capability = token;
        expiresAt = expiration;
    }

    void ClearCapability() {
        SetCapability("", 0);
    }

    void InvalidateCapability(const string &in sentToken) {
        // A 401 from an older request must not discard a newer renewal.
        if (sentToken == capability) ClearCapability();
    }

    Net::HttpRequest@ Get(const string &in path, const string &in bearer) {
        auto request = Net::HttpRequest();
        request.Url = RecorderBuild::ApiBaseUrl + path;
        request.Method = Net::HttpMethod::Get;
        request.Headers["Authorization"] = "Bearer " + bearer;
        return request;
    }

    Net::HttpRequest@ Post(const string &in path, const string &in bearer, const string &in body) {
        auto request = Net::HttpRequest();
        request.Url = RecorderBuild::ApiBaseUrl + path;
        request.Method = Net::HttpMethod::Post;
        request.Headers["Content-Type"] = "application/json";
        if (bearer.Length > 0) request.Headers["Authorization"] = "Bearer " + bearer;
        request.Body = body;
        return request;
    }

    Reply@ Execute(Net::HttpRequest@ request, uint generation, const string &in routeTemplate, bool readBody = true) {
        auto reply = Reply();
        uint64 startedAt = Time::Now;
        try {
            if (generation != RecorderPairing::generation) {
                HttpAudit::Record(routeTemplate, "cancelled before send", startedAt);
                return reply;
            }
            request.Start();
            while (!request.Finished()) {
                if (generation != RecorderPairing::generation) {
                    HttpAudit::Record(routeTemplate, "cancelled while awaiting response", startedAt);
                    return reply;
                }
                if (Time::Now - startedAt > RequestTimeoutMs) {
                    HttpAudit::Record(routeTemplate, "timeout (no HTTP status received)", startedAt);
                    return reply;
                }
                yield();
            }
            reply.code = request.ResponseCode();
            string outcome = reply.code > 0 ? "HTTP " + tostring(reply.code) : "no HTTP response";
            if (generation != RecorderPairing::generation) outcome += " (account context changed)";
            HttpAudit::Record(routeTemplate, outcome, startedAt);
            reply.completed = generation == RecorderPairing::generation;
        } catch {
            HttpAudit::Record(routeTemplate, "request start or transport error", startedAt);
            return reply;
        }
        // Only successful operations consume JSON. Error responses require status alone.
        if (readBody && reply.completed && reply.code == 200) reply.body = request.String();
        return reply;
    }

    Json::Value@ Decode(Reply@ reply, uint maxBytes) {
        if (!reply.completed || reply.code != 200 || reply.body.Length == 0 || reply.body.Length > maxBytes)
            throw("invalid response");
        return Json::Parse(reply.body);
    }

    Reply@ CreatePairing(uint generation) {
        auto request = Post("/v1/recorder/pairings", "", "{}");
        return Execute(request, generation, "POST /v1/recorder/pairings");
    }

    Reply@ RedeemPairing(const string &in pairingId, const string &in secret, uint generation) {
        auto request = Post("/v1/recorder/pairings/" + pairingId + "/redeem", secret, "{}");
        return Execute(request, generation, "POST /v1/recorder/pairings/{pairingId}/redeem");
    }

    Reply@ RenewDevice(const string &in deviceId, const string &in credential, uint generation) {
        auto request = Post("/v1/recorder/devices/" + deviceId + "/renew", credential, "{}");
        return Execute(request, generation, "POST /v1/recorder/devices/{deviceId}/renew");
    }

    Reply@ RevokeDevice(const string &in deviceId, const string &in credential, uint generation) {
        auto request = Post("/v1/recorder/devices/" + deviceId + "/revoke", credential, "{}");
        return Execute(request, generation, "POST /v1/recorder/devices/{deviceId}/revoke", false);
    }

    Reply@ Instance(const string &in instanceId, const string &in version, const string &in login,
                    const string &in account, uint generation) {
        auto request = Get("/v1/recorder/instance", capability);
        request.Headers["X-Zenith-Recorder-Instance"] = instanceId;
        request.Headers["X-Zenith-Recorder-Version"] = version;
        if (login.Length > 0) request.Headers["X-Zenith-Observed-Room"] = login;
        if (account.Length > 0) request.Headers["X-Zenith-Observed-Account"] = account;
        return Execute(request, generation, "GET /v1/recorder/instance");
    }

    Reply@ Whitelist(uint generation) {
        auto request = Get("/v1/recorder/whitelist", capability);
        return Execute(request, generation, "GET /v1/recorder/whitelist");
    }

    Reply@ ReportPresence(Json::Value@ payload, uint generation) {
        auto request = Post("/v1/recorder/presence", capability, Json::Write(payload));
        return Execute(request, generation, "POST /v1/recorder/presence");
    }

    Reply@ DiscoverSessions(const string &in cursor, uint generation) {
        string path = "/v1/recorder/sessions";
        if (cursor.Length > 0) path += "?cursor=" + cursor;
        auto request = Get(path, capability);
        return Execute(request, generation, "GET /v1/recorder/sessions");
    }

    Reply@ MatchContext(const string &in sessionId, uint generation) {
        auto request = Get("/v1/recorder/matches/" + sessionId + "/context", capability);
        return Execute(request, generation, "GET /v1/recorder/matches/{sessionId}/context");
    }

    Reply@ ScrimContext(const string &in sessionId, uint generation) {
        auto request = Get("/v1/recorder/scrims/" + sessionId + "/context", capability);
        return Execute(request, generation, "GET /v1/recorder/scrims/{sessionId}/context");
    }

    Reply@ MatchAttribution(const string &in matchId, uint generation) {
        auto request = Get("/v1/recorder/matches/" + matchId + "/attribution", capability);
        return Execute(request, generation, "GET /v1/recorder/matches/{matchId}/attribution");
    }

    Reply@ MatchReceipt(const string &in sessionId, const string &in receiptId, const string &in token, uint generation) {
        auto request = Get("/v1/recorder/matches/" + sessionId + "/receipts/" + receiptId, token);
        return Execute(request, generation, "GET /v1/recorder/matches/{sessionId}/receipts/{receiptId}");
    }

    Reply@ ScrimReceipt(const string &in sessionId, const string &in receiptId, const string &in token, uint generation) {
        auto request = Get("/v1/recorder/scrims/" + sessionId + "/receipts/" + receiptId, token);
        return Execute(request, generation, "GET /v1/recorder/scrims/{sessionId}/receipts/{receiptId}");
    }

    Reply@ UploadMatch(const string &in sessionId, const string &in recordingId, const string &in franchise,
                       const string &in recordingBytes, const string &in token, uint generation) {
        auto request = Post("/v1/recorder/matches/" + sessionId + "/recordings", token, recordingBytes);
        request.Headers["X-Recording-Id"] = recordingId;
        request.Headers["X-Recording-Filename"] = recordingId + ".json";
        request.Headers["X-Franchise-Key"] = franchise;
        return Execute(request, generation, "POST /v1/recorder/matches/{sessionId}/recordings");
    }

    Reply@ UploadScrim(const string &in sessionId, const string &in recordingId,
                       const string &in recordingBytes, const string &in token, uint generation) {
        auto request = Post("/v1/recorder/scrims/" + sessionId + "/recordings", token, recordingBytes);
        request.Headers["X-Recording-Id"] = recordingId;
        request.Headers["X-Recording-Filename"] = recordingId + ".json";
        return Execute(request, generation, "POST /v1/recorder/scrims/{sessionId}/recordings");
    }
}
