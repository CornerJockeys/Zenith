namespace Game {
    bool accountReadFailed = false;
    bool rosterReadFailed = false;
    CSmArenaClient@ Playground() {
        return cast<CSmArenaClient>(GetApp().CurrentPlayground);
    }

    bool Ready() {
        auto playground = Playground();
        return playground !is null && playground.Map !is null && playground.GameTerminals.Length > 0;
    }

    CTrackManiaNetworkServerInfo@ Server() {
        auto app = cast<CTrackMania>(GetApp());
        if (app is null) return null;
        auto network = cast<CTrackManiaNetwork>(app.Network);
        if (network is null) return null;
        return cast<CTrackManiaNetworkServerInfo>(network.ServerInfo);
    }

    string RoomLogin() {
        auto server = Server();
        return server is null ? "" : server.ServerLogin;
    }

    string RoomName() {
        auto server = Server();
        return server is null ? "" : server.ServerName;
    }

    string MapUid() {
        auto playground = Playground();
        if (playground is null || playground.Map is null) return "";
        auto app = cast<CTrackMania>(GetApp());
        if (app !is null && app.RootMap !is null && app.RootMap.MapInfo !is null) {
            string uid = app.RootMap.MapInfo.MapUid;
            if (uid.Length > 0) return uid;
        }
        return playground.Map.IdName;
    }

    string LocalAccount() {
        bool previouslyFailed = accountReadFailed;
        accountReadFailed = false;
        try {
            auto app = cast<CTrackMania>(GetApp());
            string nativeAccount;
            if (app !is null && app.LocalPlayerInfo !is null) nativeAccount = app.LocalPlayerInfo.WebServicesUserId;
            if (!ValidId(nativeAccount, false)) nativeAccount = "";
            auto feed = MLFeed::GetRaceData_V4();
            string mapUid = MapUid();
            if (mapUid.Length == 0 || feed is null || feed.Map != mapUid || feed.SortedPlayers_Race_Respawns is null) return nativeAccount;
            if (feed.SortedPlayers_Race_Respawns.Length > Config::maxPlayers) return "";
            string feedAccount;
            uint locals = 0;
            auto players = feed.SortedPlayers_Race_Respawns;
            for (uint i = 0; i < players.Length; i++) {
                auto player = cast<MLFeed::PlayerCpInfo_V4>(players[i]);
                if (player is null || !player.IsLocalPlayer) continue;
                locals++;
                feedAccount = player.WebServicesUserId;
            }
            if (locals > 1) return "";
            if (!ValidId(feedAccount, false)) feedAccount = "";
            if (nativeAccount.Length > 0 && feedAccount.Length > 0 && nativeAccount != feedAccount) return "";
            return nativeAccount.Length > 0 ? nativeAccount : feedAccount;
        } catch {
            if (!previouslyFailed) warn("Zenith Recorder: game account read failed");
            accountReadFailed = true;
            return "";
        }
    }

    Json::Value@ RacingAccounts(const string &in map) {
        bool previouslyFailed = rosterReadFailed;
        rosterReadFailed = false;
        try {
            auto feed = MLFeed::GetRaceData_V4();
            if (map.Length == 0 || feed is null || feed.Map != map || feed.SortedPlayers_Race_Respawns is null) return Json::Value();
            auto players = feed.SortedPlayers_Race_Respawns;
            if (players.Length > Config::maxPlayers) return Json::Value();
            dictionary seen;
            for (uint i = 0; i < players.Length; i++) {
                auto player = cast<MLFeed::PlayerCpInfo_V4>(players[i]);
                if (player is null || !(player.PlayerIsRacing || player.IsFinished || player.CpCount > 0)) continue;
                string account = player.WebServicesUserId;
                if (ValidId(account, false)) seen.Set(account, true);
            }
            auto accounts = seen.GetKeys();
            accounts.SortAsc();
            auto list = Json::Array();
            for (uint i = 0; i < accounts.Length; i++) list.Add(accounts[i]);
            return list;
        } catch {
            if (!previouslyFailed) warn("Zenith Recorder: roster read failed");
            rosterReadFailed = true;
            return Json::Value();
        }
    }
}
