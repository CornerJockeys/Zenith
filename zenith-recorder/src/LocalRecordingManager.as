// Local management is intentionally non-destructive until Openplanet acceptance.
// No deletion or automatic retention activation in this experimental build.
namespace LocalRecordingManager {
    const uint MaxStateRevisions = 1024;
    const uint64 SecondsPerDay = 86400;

    string Path(RecordingDelivery::Item@ item, uint revision) {
        return IO::FromStorageFolder(RecorderBuild::RecordingsRoot + "/" +
            item.id + "-local-" + tostring(revision) + ".json");
    }

    bool RetentionValid(uint days) {
        return days == 0 || days == 7 || days == 14 || days == 30 || days == 90;
    }

    bool IsBoolean(Json::Value@ value) {
        string encoded = Json::Write(value);
        return encoded == "true" || encoded == "false";
    }

    void ProtectInvalidState(RecordingDelivery::Item@ item) {
        item.localStateInvalid = true;
        item.protectedLocal = true;
        item.deliveryPaused = true;
    }

    bool ValidRevision(RecordingDelivery::Item@ item, Json::Value@ value, uint revision) {
        return SessionDiscovery::Text(value["schema"]) == "zenith.recorder-local-state.v1" &&
            SessionDiscovery::Text(value["recordingId"]) == item.id &&
            uint(value["revision"]) == revision &&
            IsBoolean(value["protected"]) && IsBoolean(value["paused"]);
    }

    // Immutable local-only state journal. Invalid state protects evidence and
    // stops delivery rather than guessing what the user's choice was.
    void Load(RecordingDelivery::Item@ item, const array<string> &in scannedPaths) {
        item.localRevision = 0;
        item.protectedLocal = false;
        item.deliveryPaused = false;
        // The existing folder scan lets us detect gaps or malformed names,
        // rather than treating a missing revision as proof that the journal ended.
        uint stateFileCount = 0;
        for (uint i = 0; i < scannedPaths.Length; i++) {
            if (scannedPaths[i].Contains(item.id + "-local-") &&
                scannedPaths[i].EndsWith(".json")) stateFileCount++;
        }
        try {
            for (uint revision = 1; revision <= MaxStateRevisions; revision++) {
                string path = Path(item, revision);
                if (!IO::FileExists(path)) {
                    if (item.localRevision != stateFileCount) throw("local state revision gap");
                    return;
                }
                auto value = Json::FromFile(path);
                if (!ValidRevision(item, value, revision)) throw("invalid local state");
                item.protectedLocal = bool(value["protected"]);
                item.deliveryPaused = bool(value["paused"]);
                item.localRevision = revision;
            }
            throw("local state limit");
        } catch {
            ProtectInvalidState(item);
        }
    }

    bool Set(RecordingDelivery::Item@ item, bool protect, bool pause) {
        if (item.localStateInvalid || item.localRevision >= MaxStateRevisions - 1) return false;
        uint revision = item.localRevision + 1;
        auto value = Json::Object();
        value["schema"] = "zenith.recorder-local-state.v1";
        value["recordingId"] = item.id;
        value["revision"] = revision;
        value["protected"] = protect;
        value["paused"] = pause;
        if (!RecordingDelivery::SaveNew(Path(item, revision), value)) {
            ProtectInvalidState(item);
            RecordingDelivery::status = "Local state could not be saved; evidence retained and delivery paused for this launch";
            return false;
        }
        item.localRevision = revision;
        item.protectedLocal = protect;
        item.deliveryPaused = pause;
        return true;
    }

    bool OwnsConsent(RecordingDelivery::Item@ item) {
        return item.consent && RecorderPairing::IsLinked() &&
            item.owner == RecorderPairing::playerTmid && item.origin == RecorderBuild::ApiBaseUrl;
    }

    bool ExactBytes(RecordingDelivery::Item@ item) {
        if (!item.consent || item.blocked || item.path.Length == 0) return false;
        try {
            string bytes = RecordingDelivery::Read(item.path);
            if (bytes.Length == item.bytes && Crypto::Sha256(bytes).ToLower() == item.hash)
                return true;
        } catch {
            RecordingDelivery::status = "Could not read original recording; no retry started";
            return false;
        }
        RecordingDelivery::status = "Original recording differs from consent; no retry started";
        return false;
    }

    void Export(RecordingDelivery::Item@ item) {
        if (RecordingDelivery::busy || CaptureJournal::sessionId.Length > 0 ||
            item.path.Length == 0 || item.blocked) return;
        try {
            string bytes = RecordingDelivery::Read(item.path);
            string digest = Crypto::Sha256(bytes).ToLower();
            if (bytes.Length == 0 || (item.consent && (bytes.Length != item.bytes || digest != item.hash)))
                throw("source bytes differ");

            string kind = "";
            if (item.consent) kind = item.mode;
            else if (item.capturedContextConfirmed) kind = item.capturedKind;
            string category = RecordingFolders::Category(kind);
            RecordingFolders::Ensure(RecorderBuild::ExportsRoot, category);
            string path = IO::FromStorageFolder(RecorderBuild::ExportsRoot + "/" +
                category + "/" + item.id + "-" + digest + ".json");

            if (!IO::FileExists(path)) {
                IO::File output(path, IO::FileMode::Write);
                output.Write(bytes);
            }
            if (RecordingDelivery::Read(path) != bytes) throw("export readback differs");
            item.exportPath = path;
            RecordingDelivery::status = "Exact recording copy verified; originals retained";
        } catch {
            RecordingDelivery::status = "Export not confirmed; original recording retained";
        }
    }

    string RetentionLabel(RecordingDelivery::Item@ item) {
        if (item.localStateInvalid || item.blocked) return "Retained - local integrity/state needs review";
        if (item.protectedLocal) return "Retained - protected";
        if (!item.archived || !item.complete) return "Retained - unarchived or incomplete";
        if (!RetentionValid(ZR_RetentionDays) || ZR_RetentionDays == 0) return "Retained indefinitely";
        if (item.acknowledgedAt == 0 || item.acknowledgedAt > Time::Stamp)
            return "Retained - acknowledgment age unknown";

        uint64 age = Time::Stamp - item.acknowledgedAt;
        uint64 interval = uint64(ZR_RetentionDays) * SecondsPerDay;
        if (age >= interval) return "Retention age reached - cleanup disabled pending acceptance";
        uint64 remainingDays = (interval - age + SecondsPerDay - 1) / SecondsPerDay;
        return "Retention: " + tostring(remainingDays) + " day(s) remaining";
    }

    void DrawSettings() {
        UI::TextWrapped("Local retention after archive acknowledgment (cleanup disabled pending filesystem acceptance)");
        UI::TextWrapped(ZR_RetentionDays == 0 ? "Indefinitely" : tostring(ZR_RetentionDays) + " days");
        array<uint> choices = {7, 14, 30, 90, 0};
        for (uint i = 0; i < choices.Length; i++) {
            if (i > 0) UI::SameLine();
            string label = choices[i] == 0 ? "Forever" : tostring(choices[i]) + "d";
            if (UI::Button(label)) ZR_RetentionDays = choices[i];
        }
    }

    void ResetRetry(RecordingDelivery::Item@ item) {
        item.retryAt = 0;
        item.delay = RecordingDelivery::InitialRetrySeconds;
    }

    void DrawDeliveryActions(RecordingDelivery::Item@ item) {
        if (item.blocked || !item.hasMapObservation || item.localStateInvalid || !OwnsConsent(item)) return;
        if (item.archived) {
            if (UI::Button("Re-upload same recording (same UUID)") && ExactBytes(item)) {
                item.manualReupload = true;
                ResetRetry(item);
            }
            return;
        }

        if (!item.deliveryPaused && UI::Button("Pause delivery")) Set(item, item.protectedLocal, true);
        if (item.deliveryPaused) {
            if (UI::Button("Resume original submission") && ExactBytes(item) &&
                Set(item, item.protectedLocal, false)) ResetRetry(item);
            return;
        }
        if (UI::Button("Retry original submission now") && ExactBytes(item)) ResetRetry(item);
    }

    void Draw(RecordingDelivery::Item@ item) {
        UI::TextWrapped(RetentionLabel(item));
        if (item.localStateInvalid)
            UI::TextWrapped("Local state invalid or unavailable; no automatic delivery. Inspect files before recovery.");
        if (item.deliveryPaused && !item.archived)
            UI::TextWrapped("Delivery paused; consent and original bytes retained.");
        if (item.exportPath.Length > 0 && UI::Button("Copy verified export path"))
            IO::SetClipboard(item.exportPath);

        if (RecordingDelivery::busy || CaptureJournal::sessionId.Length > 0) return;
        if (!item.localStateInvalid &&
            UI::Button(item.protectedLocal ? "Remove local protection" : "Protect recording"))
            Set(item, !item.protectedLocal, item.deliveryPaused);
        if (!item.blocked && item.path.Length > 0 && UI::Button("Export exact JSON copy")) Export(item);

        DrawDeliveryActions(item);
    }
}
