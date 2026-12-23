namespace Delivery {
    bool busy = false;
    string choiceId;
    string choiceTarget;
    string choiceScope;
    uint choiceEpoch = 0;
    uint64 choiceAt = 0;
    Json::Value@ choices = Json::Array();
    string choiceStatus = "Load available franchise choices";
    const uint64 choicesMs = 60000;
    const uint maxRetrySeconds = 300;

    void ClearChoices() {
        choiceId = "";
        choiceTarget = "";
        choiceScope = "";
        choiceAt = 0;
        @choices = Json::Array();
        choiceStatus = "Load available franchise choices";
    }

    bool FreshChoices(Recordings::Entry@ entry) {
        return choiceId == entry.id && choiceTarget == entry.target && entry.kind == "matches" &&
            Account::Current(choiceEpoch) && choiceAt > 0 && Time::Now - choiceAt <= choicesMs;
    }

    bool Offered(Recordings::Entry@ entry) {
        if (!FreshChoices(entry)) return false;
        for (uint i = 0; i < choices.Length; i++) if (JsonText(choices[i]["claim"]) == entry.claim) return true;
        return false;
    }

    bool ValidChoices(Json::Value@ response, const string &in target) {
        if (JsonText(response["schema"]) != "zenith.match-attribution-options.v1" ||
            JsonText(response["matchId"]) != target || !IsSeason(JsonText(response["seasonId"])) ||
            !IsTrue(response["selectionRequired"]) || !IsFalse(response["creditGuaranteed"]) ||
            !IsFalse(response["independentQuorumGuaranteed"])) return false;
        auto options = response["options"];
        if (!IsArray(options) || options.Length < 1 || options.Length > 3) return false;
        dictionary seen;
        uint uncreditedCount = 0;
        for (uint i = 0; i < options.Length; i++) {
            auto option = options[i];
            if (!IsObject(option)) return false;
            string claim = JsonText(option["claim"]);
            if (!IsClaim(claim) || JsonText(option["label"]).Length == 0 || seen.Exists(claim)) return false;
            seen.Set(claim, true);
            if (claim == Config::uncredited) {
                if (JsonText(option["kind"]) != "uncredited" || !IsNull(option["franchiseKey"])) return false;
                uncreditedCount++;
            } else if (JsonText(option["kind"]) != "franchise" || JsonText(option["franchiseKey"]) != claim) return false;
        }
        return uncreditedCount == 1 && IsNumber(response["scheduleVersion"]) &&
            uint64(response["scheduleVersion"]) > 0 &&
            (options.Length > 2 ? IsTrue(response["ambiguous"]) : IsFalse(response["ambiguous"]));
    }

    void FetchChoices() {
        auto entry = Recordings::Find(choiceId);
        if (entry is null) {
            busy = false;
            return;
        }
        string id = entry.id, target = entry.target;
        uint epoch = Account::epoch;
        ClearChoices();
        choiceId = id;
        entry.claim = "";
        auto reply = ZenithAPI::Attribution(target);
        busy = false;
        if (!reply.Ok() || !Account::Current(epoch) || Journal::Active() || entry.Consented() ||
            entry.kind != "matches" || entry.target != target || !ValidChoices(reply.json, target)) {
            choiceStatus = "Franchise choices unavailable; recording remains local";
            return;
        }
        @choices = reply.json["options"];
        choiceTarget = target;
        choiceScope = tostring(uint64(reply.json["scheduleVersion"]));
        choiceAt = Time::Now;
        choiceEpoch = epoch;
        choiceStatus = "Select one attribution";
    }

    bool CanConsent(Recordings::Entry@ entry) {
        return !busy && !Journal::Active() && !entry.Consented() && !entry.blocked && entry.hasMap &&
            !entry.stateInvalid && Account::Linked() && ValidId(entry.target) &&
            (entry.kind == "scrims" || Offered(entry));
    }

    void Confirm(Recordings::Entry@ entry) {
        if (!CanConsent(entry)) return;
        string bytes;
        try { bytes = Files::Read(entry.path); }
        catch {
            Recordings::status = "Could not read recording; no upload started";
            return;
        }
        if (bytes.Length == 0 || bytes.Length > Config::uploadLimit) {
            Recordings::status = "Recording empty or above upload limit; retained locally";
            return;
        }
        string hash = Files::Hash(bytes);
        if (hash != entry.scannedHash) {
            Recordings::status = "Recording changed; refresh before confirming";
            return;
        }
        try {
            auto journal = Json::Parse(bytes);
            if (!Files::ValidJournal(journal) || JsonText(journal["recordingId"]) != entry.id ||
                JsonText(journal["sessionId"]) != entry.session) {
                Recordings::status = "Invalid recording; no upload started";
                return;
            }
        } catch {
            Recordings::status = "Could not parse recording; no upload started";
            return;
        }
        auto consent = Json::Object();
        consent["target"] = entry.target;
        consent["mode"] = entry.kind;
        consent["team"] = entry.kind == "matches" ? entry.claim : "";
        consent["owner"] = Account::owner;
        consent["origin"] = Config::apiOrigin;
        consent["sha256"] = hash;
        consent["byteLength"] = bytes.Length;
        if (!Files::SaveNew(entry.Sidecar("consent"), consent)) {
            Recordings::status = "Consent write failed; no upload started";
            entry.issue = "Could not save upload confirmation";
            entry.blocked = true;
            return;
        }
        @entry.consent = consent;
        entry.declined = false;
        entry.retryAt = 0;
        entry.retrySeconds = 5;
        ClearChoices();
    }

    void Decline(Recordings::Entry@ entry) {
        if (entry.Consented() || entry.declined) return;
        auto decision = Json::Object();
        decision["declined"] = true;
        if (Files::SaveNew(entry.Sidecar("declined"), decision)) entry.declined = true;
        else Recordings::status = "Local decision could not be saved";
    }

    Recordings::Entry@ Next() {
        for (uint i = 0; i < Recordings::entries.Length; i++) {
            auto entry = Recordings::entries[i];
            if (entry.blocked || entry.stateInvalid || !entry.hasMap || !entry.Owned() || Time::Stamp < entry.retryAt) continue;
            if (entry.Archived() ? entry.reupload : !entry.paused) return entry;
        }
        return null;
    }

    bool ConfirmArchive(Recordings::Entry@ entry, Json::Value@ response, bool reupload) {
        if (JsonText(response["status"]) != "archived" || !Recordings::ValidReceipt(entry, response)) {
            Recordings::status = "Archive acknowledgment does not match recording";
            return false;
        }
        if (reupload) {
            if (JsonText(response["receiptId"]) != JsonText(entry.receipt["receiptId"]) ||
                JsonText(response["creditedFranchiseKey"]) != JsonText(entry.receipt["creditedFranchiseKey"])) {
                Recordings::status = "Re-upload receipt differs from original receipt";
                return false;
            }
            Recordings::status = "Original archive receipt confirmed again";
            return true;
        }
        auto receipt = Json::Object();
        receipt["receiptId"] = JsonText(response["receiptId"]);
        receipt["archived"] = true;
        receipt["sha256"] = JsonText(response["sha256"]);
        receipt["byteLength"] = uint(response["byteLength"]);
        receipt["acknowledgedAt"] = Time::Stamp;
        if (entry.kind == "matches") receipt["creditedFranchiseKey"] = response["creditedFranchiseKey"];
        if (!Files::SaveNew(entry.Sidecar("receipt"), receipt)) {
            entry.blocked = true;
            entry.issue = "Could not save archive receipt";
            Recordings::status = "Receipt write failed; refresh to inspect";
            return false;
        }
        @entry.receipt = receipt;
        Recordings::status = "Archive confirmed; original recording retained";
        return true;
    }

    void Retry(Recordings::Entry@ entry, const string &in reason) {
        entry.retryAt = Time::Stamp + entry.retrySeconds;
        entry.retrySeconds = Math::Min(entry.retrySeconds * 2, maxRetrySeconds);
        Recordings::status = reason;
    }

    void SendRecording() {
        auto entry = Next();
        if (entry is null || Journal::Active()) {
            busy = false;
            return;
        }
        bool reupload = entry.reupload;
        entry.reupload = false;
        uint epoch = Account::epoch;
        entry.retryAt = Time::Stamp + entry.retrySeconds;
        string token = Account::token;
        string bytes;
        try { bytes = Files::Read(entry.path); }
        catch {
            entry.blocked = true;
            entry.issue = "Could not read original recording";
            busy = false;
            Recordings::status = "Original recording could not be read";
            return;
        }
        if (!Recordings::ExactBytes(entry, bytes)) {
            entry.blocked = true;
            entry.issue = "Recording changed after upload confirmation";
            busy = false;
            Recordings::status = "Original recording differs from consent";
            return;
        }
        auto reply = ZenithAPI::Upload(entry.kind, entry.target, entry.id, entry.claim, bytes);
        busy = false;
        if (!Account::Current(epoch) || !entry.Owned()) {
            Retry(entry, "Upload context changed; receipt not confirmed");
            return;
        }
        if (reply.code == 401) {
            if (token == Account::token) Account::ClearToken();
            Retry(entry, "Authorization renewal required");
            return;
        }
        if (!reply.Ok()) {
            if (!reupload && reply.code >= 400 && reply.code < 500 && reply.code != 408 && reply.code != 429) {
                if (!LocalState::Save(entry, entry.protectedLocal, true)) return;
            }
            string failure = reply.error.Length > 0 ? reply.error : "HTTP " + tostring(reply.code);
            Retry(entry, (reupload ? "Re-upload not confirmed: " : "Upload not confirmed: ") + failure);
            return;
        }
        bool confirmed = false;
        try { confirmed = ConfirmArchive(entry, reply.json, reupload); }
        catch { Recordings::status = "Invalid archive response"; }
        if (!confirmed) {
            if (!entry.blocked) Retry(entry, Recordings::status);
            return;
        }
        entry.retryAt = 0;
        entry.retrySeconds = 5;
    }

    void Tick() {
        if (busy || Journal::Active()) return;
        if (Recordings::refreshNeeded) Recordings::Refresh();
        if (Next() is null) return;
        busy = true;
        startnew(SendRecording);
    }

    void DrawChoices(Recordings::Entry@ entry) {
        if (Account::Linked() && ValidId(entry.target) && UI::Button("Load franchise choices")) {
            busy = true;
            choiceId = entry.id;
            startnew(FetchChoices);
            return;
        }
        UI::TextWrapped(choiceId == entry.id ? choiceStatus : "Load available franchise choices");
        if (!FreshChoices(entry)) return;
        UI::Text("Schedule revision: " + choiceScope);
        if (entry.capturedScope.Length > 0 && entry.capturedKind == "matches" && entry.capturedScope != choiceScope)
            UI::TextWrapped("Capture revision differs; verify the destination before consenting.");
        for (uint i = 0; i < choices.Length; i++) {
            auto option = choices[i];
            string claim = JsonText(option["claim"]);
            UI::PushID(claim);
            if (UI::Button((entry.claim == claim ? "Selected: " : "Select: ") + JsonText(option["label"]))) entry.claim = claim;
            UI::Text(JsonText(option["basis"]));
            UI::PopID();
        }
        UI::TextWrapped("Credit is checked at submission. Uncredited evidence cannot satisfy either team's quorum.");
    }

    void DrawConsent(Recordings::Entry@ entry) {
        if (busy || Journal::Active() || entry.blocked || entry.stateInvalid || !entry.hasMap) return;
        if (UI::Button(entry.kind == "matches" ? "Type: Match" : "Type: Scrim")) {
            entry.kind = entry.kind == "matches" ? "scrims" : "matches";
            entry.claim = "";
            ClearChoices();
        }
        string target = UI::InputText("Destination ID", entry.target);
        if (target != entry.target) {
            entry.target = target;
            entry.claim = "";
            ClearChoices();
        }
        if (entry.target != entry.session || (entry.capturedKind.Length > 0 && entry.kind != entry.capturedKind))
            UI::TextWrapped("Destination differs from captured session. Verify before consenting.");
        if (entry.kind == "matches") DrawChoices(entry);
        if (CanConsent(entry)) {
            UI::TextWrapped("Upload original bytes as " + Account::owner + " to " + entry.kind + " / " + entry.target);
            if (UI::Button("Confirm submission")) Confirm(entry);
        }
        if (!busy && !entry.Consented() && !entry.declined && UI::Button("Do not upload")) Decline(entry);
    }

    void Draw(Recordings::Entry@ entry) {
        if (!entry.Consented()) {
            DrawConsent(entry);
            return;
        }
        UI::TextWrapped("Consent: " + entry.kind + " / " + entry.target);
        if (entry.kind == "matches") UI::TextWrapped("Claim: " + entry.claim);
        if (entry.Archived() && entry.kind == "matches") {
            string credit = JsonText(entry.receipt["creditedFranchiseKey"]);
            UI::TextWrapped("Receipt credit: " + (credit.Length > 0 ? credit : "Uncredited") + " (not verification)");
        }
        if (!entry.Owned()) {
            UI::TextWrapped("Consent belongs to a different or unlinked account.");
            return;
        }
        if (busy || Journal::Active() || entry.blocked || entry.stateInvalid || !entry.hasMap) return;
        if (entry.Archived()) {
            if (UI::Button("Re-upload same recording")) {
                entry.reupload = true;
                entry.retryAt = 0;
                entry.retrySeconds = 5;
            }
            return;
        }
        if (entry.paused) {
            if (UI::Button("Resume original submission") && LocalState::Save(entry, entry.protectedLocal, false)) {
                entry.retryAt = 0;
                entry.retrySeconds = 5;
            }
        } else {
            if (UI::Button("Pause delivery")) LocalState::Save(entry, entry.protectedLocal, true);
            if (UI::Button("Retry original submission now")) {
                entry.retryAt = 0;
                entry.retrySeconds = 5;
            }
        }
    }
}
