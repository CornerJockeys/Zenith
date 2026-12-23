[Setting category = "Zenith Recorder" name = "Enable recording"]
bool recordEnabled = false;

[Setting category = "Zenith Recorder" name = "Automatically record eligible sessions"]
bool autoRecord = false;

[Setting category = "Zenith Recorder" name = "Report approved-room presence"]
bool sharePresence = false;

void Main() {
    Files::MakeFolder(Config::root);
    for (uint i = 0; i < Files::categories.Length; i++)
        Files::MakeFolder(Config::root + "/" + Files::categories[i]);
    Account::Load();
    while (true) {
        yield();
        Capture::Tick();
        Journal::Tick();
        Account::Tick();
        Rooms::Tick();
        AutoRecord::Tick();
        Delivery::Tick();
        Receipts::Tick();
    }
}

void RenderMenu() {
    if (UI::MenuItem("Zenith Recorder - Capture", "", Capture::windowOpen)) Capture::windowOpen = !Capture::windowOpen;
    if (UI::MenuItem("Zenith Recorder - Recordings", "", Recordings::windowOpen)) Recordings::windowOpen = !Recordings::windowOpen;
    if (UI::MenuItem("Zenith Recorder - Account", "", Account::windowOpen)) Account::windowOpen = !Account::windowOpen;
    if (UI::MenuItem("Zenith Recorder - HTTP log", "", ZenithAPI::windowOpen)) ZenithAPI::windowOpen = !ZenithAPI::windowOpen;
}

void RenderInterface() {
    Capture::Draw();
    Recordings::Draw();
    Account::Draw();
    ZenithAPI::Draw();
}

void OnDestroyed() {
    if (Journal::Active()) Capture::Stop("plugin_unload");
}
