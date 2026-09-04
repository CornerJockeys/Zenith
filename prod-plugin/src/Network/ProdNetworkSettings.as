[Setting category="PROD Network" name="TM League API Base URL" description="Base URL for PROD identity/access and league record lookups."]
string S_ProdApiBaseUrl = "https://mle-tm-temp-api.mschifanoiii.workers.dev";

[Setting category="PROD Records" name="Use live record data" description="OFF by default until validated. Overall WR comes from Nadeo Live Services; division WR comes from the TM League backend."]
bool S_UseLiveRecords = false;

[Setting category="PROD Hotkeys" name="Toggle live WR data"]
VirtualKey S_HotkeyLiveRecords = VirtualKey::None;

[Setting category="PROD Hotkeys" name="Refresh live WR data"]
VirtualKey S_HotkeyRefreshRecords = VirtualKey::None;
