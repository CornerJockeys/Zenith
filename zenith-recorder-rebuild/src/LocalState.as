namespace LocalState {
    const uint maxRevisions = 1024;

    string Path(Recordings::Entry@ entry, uint revision) {
        return entry.Sidecar("local-" + tostring(revision));
    }

    void Block(Recordings::Entry@ entry) {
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
            Block(entry);
            return;
        }
        try {
            for (uint revision = 1; revision <= count; revision++) {
                string path = Path(entry, revision);
                if (!IO::FileExists(path)) {
                    Block(entry);
                    return;
                }
                auto state = Json::FromFile(path);
                if (Text(state["schema"]) != "zenith.recorder-local-state.v1" ||
                    Text(state["recordingId"]) != entry.id || uint(state["revision"]) != revision ||
                    (!IsTrue(state["protected"]) && !IsFalse(state["protected"])) ||
                    (!IsTrue(state["paused"]) && !IsFalse(state["paused"]))) {
                    Block(entry);
                    return;
                }
                entry.stateRevision = revision;
                entry.protectedLocal = IsTrue(state["protected"]);
                entry.paused = IsTrue(state["paused"]);
            }
        } catch {
            Block(entry);
        }
    }

    bool Save(Recordings::Entry@ entry, bool protect, bool pause) {
        if (entry.stateInvalid || entry.stateRevision >= maxRevisions) return false;
        uint revision = entry.stateRevision + 1;
        auto state = Json::Object();
        state["schema"] = "zenith.recorder-local-state.v1";
        state["recordingId"] = entry.id;
        state["revision"] = revision;
        state["protected"] = protect;
        state["paused"] = pause;
        if (!Files::SaveNew(Path(entry, revision), state)) {
            Block(entry);
            Recordings::status = "Local state write failed; delivery blocked";
            return false;
        }
        entry.stateRevision = revision;
        entry.protectedLocal = protect;
        entry.paused = pause;
        return true;
    }
}
