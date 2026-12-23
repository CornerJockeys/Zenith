namespace LocalState {
    const uint maxRevisions = 1024;

    void Block(Recordings::Entry@ entry, const string &in reason) {
        entry.issue = reason;
        entry.stateInvalid = true;
        entry.protectedLocal = true;
        entry.paused = true;
    }

    void Load(Recordings::Entry@ entry, const array<string> &in paths) {
        uint count = 0;
        for (uint i = 0; i < paths.Length; i++) {
            if (paths[i].Contains(entry.id + "-local-") && paths[i].EndsWith(".json")) count++;
        }
        if (count > maxRevisions) {
            Block(entry, "Too many local state revisions");
            return;
        }
        for (uint revision = 1; revision <= count; revision++) {
            string path = entry.Sidecar("local-" + tostring(revision));
            if (!IO::FileExists(path)) {
                Block(entry, "Missing local state revision " + tostring(revision));
                return;
            }
            Json::Value@ state;
            try { @state = Json::FromFile(path); }
            catch {
                Block(entry, "Could not read local state revision " + tostring(revision));
                return;
            }
            if (!IsObject(state) || JsonText(state["schema"]) != "zenith.recorder-local-state.v1" ||
                JsonText(state["recordingId"]) != entry.id || !IsNumber(state["revision"]) ||
                uint(state["revision"]) != revision || (!IsTrue(state["protected"]) && !IsFalse(state["protected"])) ||
                (!IsTrue(state["paused"]) && !IsFalse(state["paused"]))) {
                Block(entry, "Invalid local state revision " + tostring(revision));
                return;
            }
            entry.stateRevision = revision;
            entry.protectedLocal = bool(state["protected"]);
            entry.paused = bool(state["paused"]);
        }
    }

    bool Save(Recordings::Entry@ entry, bool protect, bool pause) {
        if (entry.stateInvalid) return false;
        if (entry.stateRevision >= maxRevisions) {
            Block(entry, "Local preference revision limit reached");
            return false;
        }
        uint revision = entry.stateRevision + 1;
        auto state = Json::Object();
        state["schema"] = "zenith.recorder-local-state.v1";
        state["recordingId"] = entry.id;
        state["revision"] = revision;
        state["protected"] = protect;
        state["paused"] = pause;
        if (!Files::SaveNew(entry.Sidecar("local-" + tostring(revision)), state)) {
            Block(entry, "Could not save local preferences");
            Recordings::status = "Local state write failed; delivery blocked";
            return false;
        }
        entry.stateRevision = revision;
        entry.protectedLocal = protect;
        entry.paused = pause;
        return true;
    }
}
