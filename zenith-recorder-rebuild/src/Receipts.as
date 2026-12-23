namespace Receipts {
    string selectedId;
    string selectedReceipt;
    uint selectedEpoch = 0;
    uint selection = 0;
    uint64 nextAt = 0;
    uint64 fetchedAt = 0;
    uint retrySeconds = 5;
    bool paused = false;
    string status = "Select a receipt to track";
    Json::Value@ view = Json::Value();
    const uint64 freshMs = 150000;

    bool Eligible(Recordings::Entry@ entry) {
        return entry !is null && entry.Owned() && entry.Archived() && !entry.blocked &&
            ValidId(entry.target) && ValidId(JsonText(entry.receipt["receiptId"]));
    }

    bool Current(Recordings::Entry@ entry) {
        return Eligible(entry) && Recordings::windowOpen && Account::Current(selectedEpoch) &&
            entry.id == selectedId && JsonText(entry.receipt["receiptId"]) == selectedReceipt && !Journal::Active();
    }

    void ClearView() {
        @view = Json::Value();
        fetchedAt = 0;
    }

    void Stop() {
        selection++;
        selectedId = "";
        selectedReceipt = "";
        ClearView();
        paused = false;
        nextAt = 0;
        retrySeconds = 5;
        status = "Select a receipt to track";
    }

    void Select(Recordings::Entry@ entry) {
        if (Delivery::busy || !Eligible(entry) || Journal::Active()) return;
        Stop();
        selectedId = entry.id;
        selectedReceipt = JsonText(entry.receipt["receiptId"]);
        selectedEpoch = Account::epoch;
        nextAt = Time::Stamp;
        status = "Waiting to check receipt";
    }

    bool OneOf(const string &in value, const string &in options) {
        auto list = options.Split("|");
        for (uint i = 0; i < list.Length; i++) if (list[i] == value) return true;
        return false;
    }

    bool ValidMatch(Recordings::Entry@ entry, Json::Value@ receipt, Json::Value@ progress) {
        if (JsonText(receipt["claimedFranchiseKey"]) != entry.claim || !Recordings::ValidCredit(entry, receipt) ||
            JsonText(receipt["creditedFranchiseKey"]) != JsonText(entry.receipt["creditedFranchiseKey"])) return false;
        if (!IsNumber(progress["scheduleVersion"]) ||
            JsonText(progress["scopeToken"]) != tostring(uint64(progress["scheduleVersion"])) ||
            !OneOf(JsonText(progress["receiptScope"]), "current|prior_revision|unknown") ||
            !OneOf(JsonText(progress["verificationState"]), "under_review|stale|not_evaluated|passed|awaiting_opposing_evidence|review_required|blocked")) return false;
        auto submission = progress["submissionProgress"];
        if (!IsObject(submission)) return false;
        auto teams = submission["teams"];
        if (!IsArray(teams) || teams.Length != 2) return false;
        if (!IsObject(teams[0]) || !IsObject(teams[1])) return false;
        if (JsonText(teams[0]["teamKey"]) == JsonText(teams[1]["teamKey"])) return false;
        for (uint i = 0; i < teams.Length; i++) {
            if (!ValidId(JsonText(teams[i]["teamKey"])) ||
                !OneOf(JsonText(teams[i]["state"]), "parsed_pending_verification|needs_review|archived_pending_processing|received_archive_unconfirmed|missing")) return false;
        }
        auto official = progress["officialResult"];
        if (IsNull(official)) return true;
        if (!IsObject(official)) return false;
        string result = JsonText(official["status"]);
        if (!OneOf(result, "resolved|unconfirmed|under_review|withdrawn_unresolved") ||
            !OneOf(JsonText(official["sourceKind"]), "publication|ncp")) return false;
        return result != "resolved" || OneOf(JsonText(official["matchOutcome"]), "home|away|draw");
    }

    bool ValidScrim(Json::Value@ progress) {
        if (!IsFalse(progress["competitiveCreditConfirmed"]) ||
            !OneOf(JsonText(progress["reviewState"]), "under_review|not_reviewed|stale_evidence|review_recorded")) return false;
        auto official = progress["officialResult"];
        return IsNull(official) || (IsObject(official) && JsonText(official["status"]) == "unconfirmed" &&
            JsonText(official["sourceKind"]) == "legacy_accepted_record");
    }

    bool Valid(Recordings::Entry@ entry, Json::Value@ response) {
        if (JsonText(response["schema"]) != "zenith.owned-receipt-status.v1" ||
            JsonText(response["sessionType"]) != entry.kind || JsonText(response["sessionId"]) != entry.target ||
            !IsSeason(JsonText(response["seasonId"])) || !IsNumber(response["asOf"]) || uint64(response["asOf"]) == 0 ||
            JsonText(response["sessionStatus"]).Length == 0) return false;
        auto receipt = response["receipt"];
        if (!IsObject(receipt) || JsonText(receipt["receiptId"]) != selectedReceipt || JsonText(receipt["source"]) != "recorder" ||
            !IsFalse(receipt["bodyReverified"]) || JsonText(receipt["processingState"]).Length == 0) return false;
        string archive = JsonText(receipt["archiveState"]);
        if (!OneOf(archive, "archive_recorded|archive_unconfirmed|awaiting_archive")) return false;
        if (archive == "archive_recorded" &&
            (!IsNumber(receipt["byteLength"]) || JsonText(receipt["sha256"]) != JsonText(entry.consent["sha256"]) ||
             uint(receipt["byteLength"]) != uint(entry.consent["byteLength"]))) return false;
        auto progress = response["progress"];
        if (!IsObject(progress)) return false;
        return entry.kind == "matches" ? ValidMatch(entry, receipt, progress) : ValidScrim(progress);
    }

    void Retry(const string &in reason) {
        nextAt = Time::Stamp + retrySeconds;
        retrySeconds = Math::Min(retrySeconds * 2, uint(300));
        status = reason;
    }

    void Fetch() {
        auto entry = Recordings::Find(selectedId);
        uint requestSelection = selection;
        ClearView();
        if (!Current(entry)) {
            Delivery::busy = false;
            return;
        }
        string token = Account::token;
        nextAt = Time::Stamp + retrySeconds;
        auto reply = ZenithAPI::Receipt(entry.kind, entry.target, selectedReceipt);
        Delivery::busy = false;
        if (requestSelection != selection || !Current(entry)) return;
        if (reply.code == 401) {
            if (token == Account::token) Account::ClearToken();
            paused = true;
            status = "Authorization expired; reconnect and select receipt again";
            return;
        }
        if (reply.code == 400 || reply.code == 403 || reply.code == 404 || reply.code == 405) {
            paused = true;
            status = "Receipt status not authorized or not available; inspect local acknowledgment";
            return;
        }
        if (!reply.Ok()) {
            string failure = reply.error.Length > 0 ? reply.error : "HTTP " + tostring(reply.code);
            Retry("Receipt status unavailable: " + failure);
            return;
        }
        try {
            if (!Valid(entry, reply.json)) {
                Retry("Receipt response does not match saved submission");
                return;
            }
        } catch {
            Retry("Invalid receipt response");
            return;
        }
        @view = reply.json;
        fetchedAt = Time::Now;
        retrySeconds = 5;
        status = "Backend receipt status";
        auto official = view["progress"]["officialResult"];
        bool resolved = entry.kind == "matches" && !IsNull(official) && JsonText(official["status"]) == "resolved";
        nextAt = Time::Stamp + (resolved ? 120 : 30);
    }

    void Tick() {
        if (selectedId.Length == 0) return;
        auto entry = Recordings::Find(selectedId);
        if (!Eligible(entry) || !Recordings::windowOpen || !Account::Current(selectedEpoch) ||
            JsonText(entry.receipt["receiptId"]) != selectedReceipt) {
            Stop();
            return;
        }
        if (Journal::Active()) {
            ClearView();
            return;
        }
        if (paused || Delivery::busy || Recordings::refreshNeeded || Delivery::Next() !is null || Time::Stamp < nextAt) return;
        Delivery::busy = true;
        startnew(Fetch);
    }

    void DrawMatch(Json::Value@ receipt, Json::Value@ progress) {
        string credit = JsonText(receipt["creditedFranchiseKey"]);
        UI::TextWrapped("Receipt credit: " + (credit.Length > 0 ? credit : "Uncredited"));
        UI::TextWrapped("Receipt scope: " + JsonText(progress["receiptScope"]) + " | revision: " + JsonText(progress["scopeToken"]));
        UI::TextWrapped("Verification: " + JsonText(progress["verificationState"]));
        auto teams = progress["submissionProgress"]["teams"];
        for (uint i = 0; i < teams.Length; i++)
            UI::TextWrapped(JsonText(teams[i]["teamKey"]) + ": " + JsonText(teams[i]["state"]));
        UI::TextWrapped("Receipt counts do not establish independent quorum.");
        auto official = progress["officialResult"];
        if (IsNull(official)) {
            UI::Text("Official result: not published");
            return;
        }
        string state = JsonText(official["status"]);
        UI::TextWrapped("Official result: " + state + " | " + JsonText(official["sourceKind"]) +
            " | revision " + tostring(uint64(official["resultRevision"])));
        if (state == "resolved") {
            UI::Text("Outcome: " + JsonText(official["matchOutcome"]));
            if (IsTrue(official["adjudicated"])) UI::Text("Administratively adjudicated");
        } else UI::TextWrapped("No confirmed current outcome.");
    }

    void Draw(Recordings::Entry@ entry) {
        if (!Eligible(entry)) return;
        if (entry.id != selectedId) {
            if (!Delivery::busy && !Journal::Active() && UI::Button("Track receipt status")) Select(entry);
            return;
        }
        UI::TextWrapped(status);
        if (UI::Button("Stop tracking")) {
            Stop();
            return;
        }
        if (!Delivery::busy && !Journal::Active() && UI::Button("Refresh receipt status")) {
            paused = false;
            nextAt = Time::Stamp;
            retrySeconds = 5;
            ClearView();
        }
        if (!Current(entry) || fetchedAt == 0 || Time::Now - fetchedAt > freshMs) {
            UI::Text("No fresh backend status; saved acknowledgment unchanged.");
            return;
        }
        auto receipt = view["receipt"];
        auto progress = view["progress"];
        UI::TextWrapped("Session: " + JsonText(view["sessionStatus"]));
        UI::TextWrapped("Archive: " + JsonText(receipt["archiveState"]) + " | processing: " + JsonText(receipt["processingState"]));
        if (entry.kind == "matches") DrawMatch(receipt, progress);
        else {
            UI::TextWrapped("Scrim review: " + JsonText(progress["reviewState"]));
            UI::Text("Competitive credit not confirmed");
        }
    }
}
