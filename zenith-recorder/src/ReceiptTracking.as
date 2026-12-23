// Live owner-scoped status is separate from durable archive acknowledgment.
// Only one explicitly selected local receipt is polled. No status data on disk.
namespace ReceiptTracking {
    string selectedId = "", owner = "", device = "", account = "", receiptId = "";
    uint generation = 0, selection = 0;
    uint64 nextAt = 0, fetchedAt = 0;
    const uint RetryStartSeconds = 5;
    const uint RetryMaxSeconds = 300;
    const uint ResolvedPollSeconds = 120;
    const uint PendingPollSeconds = 30;
    const uint64 FreshViewMs = 150000;
    uint delay = RetryStartSeconds;
    bool busy = false, paused = false;
    string status = "Select an archived recording to track";
    Json::Value@ view = Json::Value();

    string Text(Json::Value@ value) {
        return SessionDiscovery::Text(value);
    }
    bool Eligible(RecordingDelivery::Item@ item) {
        return item !is null && item.consent && item.archived && !item.blocked &&
            RecordingDelivery::Key(item.target) && RecordingDelivery::Key(item.receipt) &&
            (item.mode == "matches" || item.mode == "scrims") &&
            item.owner == RecorderPairing::playerTmid && item.origin == RecorderBuild::ApiBaseUrl &&
            RecorderPairing::IsLinked();
    }
    bool SameOwner() {
        return RecorderPairing::IsLinked() && owner == RecorderPairing::playerTmid &&
            device == RecorderPairing::deviceId && account == RecorderPairing::accountId &&
            generation == RecorderPairing::generation;
    }
    void ClearView() {
        @view = Json::Value();
        fetchedAt = 0;
    }
    void Stop() {
        selection++;
        selectedId = "";
        owner = "";
        device = "";
        account = "";
        receiptId = "";
        ClearView();
        nextAt = 0;
        delay = RetryStartSeconds;
        paused = false;
        status = "Select an archived recording to track";
        // An in-flight coroutine still owns the delivery lock until it returns.
    }
    bool Current(RecordingDelivery::Item@ item, uint attempt) {
        return attempt == selection && RecordingDelivery::windowOpen && SameOwner() &&
            Eligible(item) && item.id == selectedId && item.receipt == receiptId &&
            CaptureJournal::sessionId.Length == 0;
    }
    void Select(RecordingDelivery::Item@ item) {
        if (busy || RecordingDelivery::busy || !Eligible(item) || CaptureJournal::sessionId.Length > 0) return;
        Stop();
        selectedId = item.id;
        receiptId = item.receipt;
        owner = RecorderPairing::playerTmid;
        device = RecorderPairing::deviceId;
        account = RecorderPairing::accountId;
        generation = RecorderPairing::generation;
        status = "Waiting to check backend receipt";
        nextAt = Time::Stamp;
    }
    bool OneOf(const string &in value, const string &in choices) {
        auto list = choices.Split("|");
        for (uint i = 0; i < list.Length; i++) {
            if (value == list[i]) return true;
        }
        return false;
    }
    // Validate the exact receipt scope and immutable ack identity before using
    // live metadata. An archive anomaly never clears a durable ack or retries POST.
    void ValidateReceipt(RecordingDelivery::Item@ item, Json::Value@ receipt) {
        if (Text(receipt["receiptId"]) != item.receipt || Text(receipt["source"]) != "recorder" ||
           Json::Write(receipt["bodyReverified"]) != "false" || Text(receipt["processingState"]).Length == 0)
            throw("invalid receipt");
        string archive = Text(receipt["archiveState"]);
        if (!OneOf(archive, "archive_recorded|archive_unconfirmed|awaiting_archive")) throw("unknown archive state");
        if (archive == "archive_recorded" && (Text(receipt["sha256"]) != item.hash || uint(receipt["byteLength"]) != item.bytes))
            throw("receipt archive identity differs from acknowledgment");
    }

    void ValidateMatchProgress(RecordingDelivery::Item@ item, Json::Value@ receipt, Json::Value@ progress) {
        if (Text(receipt["claimedFranchiseKey"]) != item.team) throw("receipt claim differs");
        string credit = Text(receipt["creditedFranchiseKey"]);
        if (Json::Write(receipt["creditedFranchiseKey"]) != "null" && (!RecordingDelivery::Key(credit) || credit != item.team ||
            item.team == RecordingDelivery::UncreditedClaim))
            throw("invalid receipt credit");
        if (item.creditKnown && credit != item.creditedTeam) throw("receipt credit differs from acknowledgment");
        if (Text(progress["scopeToken"]) != tostring(uint64(progress["scheduleVersion"])) ||
            !OneOf(Text(progress["receiptScope"]), "current|prior_revision|unknown") ||
            !OneOf(Text(progress["verificationState"]), "under_review|stale|not_evaluated|passed|awaiting_opposing_evidence|review_required|blocked")) throw("invalid verification progress");
        auto teams = progress["submissionProgress"]["teams"];
        if (!Json::Write(teams).StartsWith("[") || teams.Length != 2) throw("invalid team progress");
        for (uint i = 0; i < teams.Length; i++) {
            if (!RecordingDelivery::Key(Text(teams[i]["teamKey"])) ||
                !OneOf(Text(teams[i]["state"]), "parsed_pending_verification|needs_review|archived_pending_processing|received_archive_unconfirmed|missing")) throw("invalid team state");
        }
        if (Text(teams[0]["teamKey"]) == Text(teams[1]["teamKey"])) throw("duplicate teams");
        auto official = progress["officialResult"];
        if (Json::Write(official) != "null") {
            string state = Text(official["status"]), kind = Text(official["sourceKind"]);
            if (!OneOf(state, "resolved|unconfirmed|under_review|withdrawn_unresolved") ||
                !OneOf(kind, "publication|ncp")) throw("invalid official result");
            if (state == "resolved" && !OneOf(Text(official["matchOutcome"]), "home|away|draw")) throw("invalid official outcome");
        }
    }

    void ValidateScrimProgress(Json::Value@ progress) {
        if (Json::Write(progress["competitiveCreditConfirmed"]) != "false" ||
            !OneOf(Text(progress["reviewState"]), "under_review|not_reviewed|stale_evidence|review_recorded")) throw("invalid scrim progress");
        auto official = progress["officialResult"];
        if (Json::Write(official) != "null" && (Text(official["status"]) != "unconfirmed" || Text(official["sourceKind"]) != "legacy_accepted_record"))
            throw("unexpected scrim credit");
    }

    void Validate(RecordingDelivery::Item@ item, Json::Value@ response) {
        if (Text(response["schema"]) != "zenith.owned-receipt-status.v1" ||
           Text(response["sessionType"]) != item.mode || Text(response["sessionId"]) != item.target ||
           !SessionDiscovery::SeasonAllowed(Text(response["seasonId"])) || uint64(response["asOf"]) == 0 ||
           Text(response["sessionStatus"]).Length == 0) throw("invalid receipt scope");
        auto receipt = response["receipt"];
        auto progress = response["progress"];
        ValidateReceipt(item, receipt);
        if (item.mode == "matches") ValidateMatchProgress(item, receipt, progress);
        else ValidateScrimProgress(progress);
    }

    void ScheduleStatusRetry() {
        nextAt = Time::Stamp + delay;
        delay = Math::Min(delay * 2, RetryMaxSeconds);
    }
    void Fetch() {
        auto item = RecordingDelivery::Find(selectedId);
        uint attempt = selection;
        ClearView();
        if (!Current(item, attempt)) {
            busy = false;
            RecordingDelivery::busy = false;
            return;
        }
        status = "Checking receipt...";
        string token = RecorderPairing::capability;
        try {
            auto request = Net::HttpRequest();
            request.Url = RecorderBuild::ApiBaseUrl + "/v1/recorder/" + item.mode + "/" + item.target + "/receipts/" + item.receipt;
            request.Method = Net::HttpMethod::Get;
            request.Headers["Authorization"] = "Bearer " + token;
            if (!RecorderPairing::SendAndWait(request, generation, item.mode == "matches" ? "GET /v1/recorder/matches/{sessionId}/receipts/{receiptId}" : "GET /v1/recorder/scrims/{sessionId}/receipts/{receiptId}") || !Current(item, attempt)) throw("status context changed");
            int code = request.ResponseCode();
            if (code == 401) {
                if (token == RecorderPairing::capability) {
                    RecorderPairing::capability = "";
                    RecorderPairing::expiresAt = 0;
                }
                status = "Authorization expired or revoked; reconnect and select receipt again";
                paused = true;
            } else if (code == 403 || code == 404 || code == 400 || code == 405) {
                if (code == 404) status = "Receipt not available to this identity; inspect local acknowledgment";
                else if (code == 403) status = "Receipt access denied";
                else status = "Receipt status contract rejected; check version";
                paused = true;
            } else if (code != 200) {
                status = code == 409 ? "Receipt context changed; retrying status only" : "Receipt status unavailable; retrying status only";
                ScheduleStatusRetry();
            } else {
                string body = request.String();
                if (body.Length > SessionDiscovery::MaxResponse) throw("status response too large");
                auto data = Json::Parse(body);
                Validate(item, data);
                if (!Current(item, attempt)) throw("status context changed");
                @view = data;
                fetchedAt = Time::Now;
                delay = RetryStartSeconds;
                status = "Backend receipt status";
                auto official = data["progress"]["officialResult"];
                bool resolved = item.mode == "matches" && Json::Write(official) != "null" && Text(official["status"]) == "resolved";
                nextAt = Time::Stamp + (resolved ? ResolvedPollSeconds : PendingPollSeconds);
            }
        } catch {
            if (attempt == selection) {
                ClearView();
                status = "Receipt status not confirmed; original acknowledgment retained";
                ScheduleStatusRetry();
            }
        }
        busy = false;
        RecordingDelivery::busy = false;
    }
    void Tick() {
        if (selectedId.Length == 0) return;
        auto item = RecordingDelivery::Find(selectedId);
        if (!RecordingDelivery::windowOpen || !SameOwner() || !Eligible(item) || item.receipt != receiptId) {
            Stop();
            return;
        }
        if (CaptureJournal::sessionId.Length > 0) {
            ClearView();
            return;
        }
        if (busy || RecordingDelivery::busy || RecordingDelivery::refreshPending || paused || Time::Stamp < nextAt) return;
        // Existing consented uploads take precedence; never compete with a delivery.
        if (RecordingDelivery::Next() !is null) return;
        busy = true;
        RecordingDelivery::busy = true;
        startnew(Fetch);
    }
    string ProcessingLabel(const string &in state) {
        if (state == "received" || state == "pending") return "Awaiting processing";
        if (state == "parsed") return "Parsed - not verified";
        if (state == "review") return "Evidence requires review";
        if (state == "failed") return "Processing failed";
        return "Unknown processing state";
    }
    string TeamLabel(const string &in state) {
        if (state == "missing") return "No credited receipt";
        if (state == "received_archive_unconfirmed") return "Received; archive unconfirmed";
        if (state == "archived_pending_processing") return "Archived; awaiting processing";
        if (state == "parsed_pending_verification") return "Parsed; awaiting verification";
        return "Needs review";
    }
    void Draw(RecordingDelivery::Item@ item) {
        if (!item.archived || !item.consent) return;
        if (!Eligible(item)) return;
        if (item.id != selectedId) {
            if (!RecordingDelivery::busy && CaptureJournal::sessionId.Length == 0 && UI::Button("Track receipt status")) Select(item);
            return;
        }
        if (!SameOwner() || item.receipt != receiptId) {
            Stop();
            return;
        }
        UI::TextWrapped(status);
        if (UI::Button("Stop tracking")) {
            Stop();
            return;
        }
        if (!busy && !RecordingDelivery::busy && CaptureJournal::sessionId.Length == 0 && UI::Button("Refresh receipt status")) {
            paused = false;
            nextAt = Time::Stamp;
            delay = RetryStartSeconds;
            ClearView();
        }
        if (fetchedAt == 0 || Time::Now - fetchedAt > FreshViewMs || CaptureJournal::sessionId.Length > 0) {
            UI::TextWrapped("No fresh backend status. Saved archive acknowledgment is unchanged.");
            return;
        }
        try {
            auto receipt = view["receipt"];
            auto progress = view["progress"];
            UI::TextWrapped("Session: " + Text(view["sessionStatus"]));
            string archiveLabel = Text(receipt["archiveState"]) == "archive_recorded"
                ? "Recorded metadata agrees with saved acknowledgment"
                : "Backend archive metadata unconfirmed - needs review";
            UI::TextWrapped("Archive: " + archiveLabel);
            UI::TextWrapped("Processing: " + ProcessingLabel(Text(receipt["processingState"])));
            if (item.mode == "matches") DrawMatchProgress(receipt, progress);
            else {
                UI::TextWrapped("Scrim review: " + Text(progress["reviewState"]));
                UI::TextWrapped("Competitive credit not confirmed");
            }
            UI::TextWrapped("Live status is read-only; original recording and consent are unchanged.");
        } catch {
            ClearView();
            status = "Receipt status could not be displayed; refresh";
        }
    }

    void DrawMatchProgress(Json::Value@ receipt, Json::Value@ progress) {
        string credit = Text(receipt["creditedFranchiseKey"]);
        UI::TextWrapped("Receipt credit: " + (credit.Length == 0 ? "Uncredited" : credit) + " (not verification)");
        UI::TextWrapped("Receipt scope: " + Text(progress["receiptScope"]) +
            " | current schedule revision: " + Text(progress["scopeToken"]));
        UI::TextWrapped("Verification: " + Text(progress["verificationState"]));
        auto teams = progress["submissionProgress"]["teams"];
        for (uint i = 0; i < teams.Length; i++)
            UI::TextWrapped(Text(teams[i]["teamKey"]) + ": " + TeamLabel(Text(teams[i]["state"])));
        UI::TextWrapped("Team receipt counts do not establish independent quorum.");

        auto official = progress["officialResult"];
        if (Json::Write(official) == "null") {
            UI::TextWrapped("Official result: not published");
            return;
        }
        string state = Text(official["status"]);
        string source = Text(official["sourceKind"]) == "ncp" ? "NCP" : "publication";
        UI::TextWrapped("Official result: " + state + " | " + source +
            " | revision " + tostring(uint64(official["resultRevision"])));
        if (state != "resolved") {
            UI::TextWrapped("No confirmed current outcome; do not rely on previous result.");
            return;
        }
        UI::TextWrapped("Outcome: " + Text(official["matchOutcome"]) + " (home/away/draw)");
        if (Json::Write(official["adjudicated"]) == "true")
            UI::TextWrapped("Administratively adjudicated");
    }
}
