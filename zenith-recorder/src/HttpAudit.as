// Opt-in, launch-local HTTP diagnostics. Only fixed route templates and
// transport outcomes are accepted; never inspect request headers or bodies.
namespace HttpAudit {
    const uint MaxEntries = 200;
    bool windowOpen = false;
    bool enabled = false;
    array<string> entries;

    void Record(const string &in routeTemplate, const string &in outcome, uint64 startedAt) {
        if (!enabled) return;
        string entry = tostring(Time::Stamp) + " | " + RecorderBuild::Environment +
            " | " + routeTemplate + " | " + outcome + " | " +
            tostring(Time::Now - startedAt) + " ms";
        entries.InsertLast(entry);
        if (entries.Length > MaxEntries) entries.RemoveAt(0);
    }

    void Copy() {
        string output = "Zenith Recorder HTTP audit (UTC epoch seconds)\n";
        for (uint i = 0; i < entries.Length; i++) output += entries[i] + "\n";
        IO::SetClipboard(output);
    }

    void Draw() {
        if (!windowOpen) return;
        if (UI::Begin("Zenith Recorder - HTTP audit", windowOpen)) {
            UI::Text("Environment: " + RecorderBuild::Environment);
            UI::TextWrapped("Logs route templates and HTTP outcomes only. A response code does not verify the response schema or game API.");
            if (UI::Button(enabled ? "Stop HTTP audit" : "Start HTTP audit")) enabled = !enabled;
            UI::SameLine();
            if (UI::Button("Clear log")) entries.Resize(0);
            UI::SameLine();
            if (UI::Button("Copy log")) Copy();
            UI::TextWrapped("Latest " + tostring(entries.Length) + " of up to " + tostring(MaxEntries) +
                " entries; not saved to disk.");
            for (uint i = entries.Length; i > 0; i--) UI::TextWrapped(entries[i - 1]);
        }
        UI::End();
    }
}
