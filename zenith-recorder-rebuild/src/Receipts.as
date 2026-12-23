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
            IsKey(entry.target) && IsKey(Text(entry.receipt["receiptId"]));
    }

    bool Current(Recordings::Entry@ entry) {
        return Eligible(entry) && Recordings::windowOpen && Account::Current(selectedEpoch) &&
            entry.id == selectedId && Text(entry.receipt["receiptId"]) == selectedReceipt && !Journal::Active();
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
        selectedReceipt = Text(entry.receipt["receiptId"]);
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
        if (Text(receipt["claimedFranchiseKey"]) != entry.claim || !Recordings::ValidCredit(entry, receipt) ||
            Text(receipt["creditedFranchiseKey"]) != Text(entry.receipt["creditedFranchiseKey"])) return false;
        if (Text(progress["scopeToken"]) != tostring(uint64(progress["scheduleVersion"])) ||
            !OneOf(Text(progress["receiptScope"]), "current|prior_revision|unknown") ||
            !OneOf(Text(progress["verificationState"]), "under_review|stale|not_evaluated|passed|awaiting_opposing_evidence|review_required|blocked")) return false;
        auto submission = progress["submissionProgress"];
        if (!IsObject(submission)) return false;
        auto teams = submission["teams"];
        if (!IsArray(teams) || teams.Length != 2 || Text(teams[0]["teamKey"]) == Text(teams[1]["teamKey"])) return false;
        for (uint i = 0; i < teams.Length; i++) {
            if (!IsKey(Text(teams[i]["teamKey"])) ||
                !OneOf(Text(teams[i]["state"]), "parsed_pending_verification|needs_review|archived_pending_processing|received_archive_unconfirmed|missing")) return false;
        }
        auto official = progress["officialResult"];
        if (IsNull(official)) return true;
        string result = Text(official["status"]);
        if (!OneOf(result, "resolved|unconfirmed|under_review|withdrawn_unresolved") ||
            !OneOf(Text(official["sourceKind"]), "publication|ncp")) return false;
        return result != "resolved" || OneOf(Text(official["matchOutcome"]), "home|away|draw");
    }

    bool ValidScrim(Json::Value@ progress) {
        if (!IsFalse(progress["competitiveCreditConfirmed"]) ||
            !OneOf(Text(progress["reviewState"]), "under_review|not_reviewed|stale_evidence|review_recorded")) return false;
        auto official = progress["officialResult"];
        return IsNull(official) || (Text(official["status"]) == "unconfirmed" &&
            Text(official["sourceKind"]) == "legacy_accepted_record");
    }

    bool Valid(Recordings::Entry@ entry, Json::Value@ response) {
        if (Text(response["schema"]) != "zenith.owned-receipt-status.v1" ||
            Text(response["sessionType"]) != entry.kind || Text(response["sessionId"]) != entry.target ||
            !IsSeason(Text(response["seasonId"])) || uint64(response["asOf"]) == 0 ||
            Text(response["sessionStatus"]).Length == 0) return false;
        auto receipt = response["receipt"];
        if (!IsObject(receipt) || Text(receipt["receiptId"]) != selectedReceipt || Text(receipt["source"]) != "recorder" ||
            !IsFalse(receipt["bodyReverified"]) || Text(receipt["processingState"]).Length == 0) return false;
        string archive = Text(receipt["archiveState"]);
        if (!OneOf(archive, "archive_recorded|archive_unconfirmed|awaiting_archive")) return false;
        if (archive == "archive_recorded" &&
            (Text(receipt["sha256"]) != Text(entry.consent["sha256"]) ||
             uint(receipt["byteLength"]) != uint(entry.consent["byteLength"]))) return false;
        auto progress = response["progress"];
        if (!IsObject(progress)) return false;
        return entry.kind == "matches" ? ValidMatch(entry, receipt, progress) : ValidScrim(progress);
    }

    void Retry() {
        nextAt = Time::Stamp + retrySeconds;
        retrySeconds = Math::Min(retrySeconds * 2, uint(300));
        status = "Receipt status unavailable; original acknowledgment retained";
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
        bool valid = false;
        if (reply.Ok()) {
            try { valid = Valid(entry, reply.json); }
            catch { status = "Invalid receipt response"; }
        }
        if (!valid) {
            Retry();
            return;
        }
        @view = reply.json;
        fetchedAt = Time::Now;
        retrySeconds = 5;
        status = "Backend receipt status";
        auto official = view["progress"]["officialResult"];
        bool resolved = entry.kind == "matches" && !IsNull(official) && Text(official["status"]) == "resolved";
        nextAt = Time::Stamp + (resolved ? 120 : 30);
    }

    void Tick() {
        if (selectedId.Length == 0) return;
        auto entry = Recordings::Find(selectedId);
        if (!Eligible(entry) || !Recordings::windowOpen || !Account::Current(selectedEpoch) ||
            Text(entry.receipt["receiptId"]) != selectedReceipt) {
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
        string credit = Text(receipt["creditedFranchiseKey"]);
        UI::TextWrapped("Receipt credit: " + (credit.Length > 0 ? credit : "Uncredited"));
        UI::TextWrapped("Receipt scope: " + Text(progress["receiptScope"]) + " | revision: " + Text(progress["scopeToken"]));
        UI::TextWrapped("Verification: " + Text(progress["verificationState"]));
        auto teams = progress["submissionProgress"]["teams"];
        for (uint i = 0; i < teams.Length; i++)
            UI::TextWrapped(Text(teams[i]["teamKey"]) + ": " + Text(teams[i]["state"]));
        UI::TextWrapped("Receipt counts do not establish independent quorum.");
        auto official = progress["officialResult"];
        if (IsNull(official)) {
            UI::Text("Official result: not published");
            return;
        }
        string state = Text(official["status"]);
        UI::TextWrapped("Official result: " + state + " | " + Text(official["sourceKind"]) +
            " | revision " + tostring(uint64(official["resultRevision"])));
        if (state == "resolved") {
            UI::Text("Outcome: " + Text(official["matchOutcome"]));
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
        UI::TextWrapped("Session: " + Text(view["sessionStatus"]));
        UI::TextWrapped("Archive: " + Text(receipt["archiveState"]) + " | processing: " + Text(receipt["processingState"]));
        if (entry.kind == "matches") DrawMatch(receipt, progress);
        else {
            UI::TextWrapped("Scrim review: " + Text(progress["reviewState"]));
            UI::Text("Competitive credit not confirmed");
        }
    }
}
