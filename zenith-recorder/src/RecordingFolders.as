// Directory placement is not identity or authorization. Only fixed categories.
namespace RecordingFolders {
    const array<string> Categories = {"Matches", "Scrims", "Unassigned"};
    const string LogicalRoot = "ZenithRecorder/";

    string Category(const string &in kind) {
        if (kind == "matches") return "Matches";
        if (kind == "scrims") return "Scrims";
        return "Unassigned";
    }

    // Creation is best-effort when a folder may already exist. The caller's
    // file write/readback or directory enumeration is the success check.
    void Ensure(const string &in root, const string &in category) {
        try { IO::CreateFolder(IO::FromStorageFolder(root)); } catch {}
        try { IO::CreateFolder(IO::FromStorageFolder(root + "/" + category)); } catch {}
    }

    // Logical capture keys retain their historic format independent of location.
    string CapturePath(const string &in logical, const string &in category) {
        return RecorderBuild::RecordingsRoot + "/" + category + "/" +
            logical.SubStr(LogicalRoot.Length);
    }

    bool CheckpointExists(const string &in logical) {
        string legacy = RecorderBuild::RecordingsRoot + "/" + logical.SubStr(LogicalRoot.Length);
        if (IO::FileExists(IO::FromStorageFolder(legacy))) return true;
        for (uint i = 0; i < Categories.Length; i++) {
            string path = CapturePath(logical, Categories[i]);
            if (IO::FileExists(IO::FromStorageFolder(path))) return true;
        }
        return false;
    }

    // Sidecars belong to the stable root. A misplaced journal entry must not
    // silently erase a user's pause, protection or upload consent.
    string SidecarId(const string &in path, const string &in suffix) {
        if (!path.EndsWith(suffix) || path.Length < 36 + suffix.Length) return "";
        string id = path.SubStr(path.Length - suffix.Length - 36, 36);
        return RecordingDelivery::ValidId(id) ? id : "";
    }

    string MisplacedId(const string &in path) {
        string id = SidecarId(path, "-consent.json");
        if (id.Length > 0) return id;
        id = SidecarId(path, "-receipt.json");
        if (id.Length > 0) return id;
        id = SidecarId(path, "-declined.json");
        if (id.Length > 0) return id;

        if (!path.EndsWith(".json") || !path.Contains("-local-")) return "";
        // Local-state revisions use the bounded journal, not arbitrary names.
        for (uint revision = 1; revision <= LocalRecordingManager::MaxStateRevisions; revision++) {
            id = SidecarId(path, "-local-" + tostring(revision) + ".json");
            if (id.Length > 0) return id;
        }
        return "";
    }

    void Scan(array<string> &out paths, array<string> &out misplacedIds) {
        paths.Resize(0);
        misplacedIds.Resize(0);
        string root = RecorderBuild::RecordingsRoot;
        // A failed enumeration propagates to Refresh, which blocks delivery.
        try { IO::CreateFolder(IO::FromStorageFolder(root)); } catch {}
        const array<string>@ legacy = IO::IndexFolder(IO::FromStorageFolder(root), false);
        for (uint i = 0; i < legacy.Length; i++) {
            paths.InsertLast(legacy[i]);
        }
        for (uint c = 0; c < Categories.Length; c++) {
            string category = Categories[c];
            Ensure(root, category);
            const array<string>@ categoryPaths = IO::IndexFolder(
                IO::FromStorageFolder(root + "/" + category), false);
            for (uint i = 0; i < categoryPaths.Length; i++) {
                string path = categoryPaths[i];
                string misplaced = MisplacedId(path);
                if (misplaced.Length > 0) misplacedIds.InsertLast(misplaced);
                paths.InsertLast(path);
            }
        }
    }
}
