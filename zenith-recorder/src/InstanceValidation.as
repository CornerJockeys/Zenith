// Opt-in automatic local capture. No automatic upload or room admission.
namespace InstanceValidation {
    const string Version = "0.0.13";
    string instanceId = "", status = "Instance not checked", accountState = "unknown";
    string visit = "", checkedRoom = "", checkedAccount = "";
    uint64 visitSince = 0, absentSince = 0, nextCheck = 0, validatedAt = 0, nextTick = 0;
    uint checkedGeneration = 0;
    string checkedDevice = "", checkedOwner = "";
    bool busy = false, suppressed = false, compatible = false, previousOptIn = false;
    Json::Value@ context = Json::Value();
    bool ValidIdentifier(const string &in value) {
        if (value.Length == 0 || value.Length > 120) return false;
        for (uint i = 0; i < value.Length; i++) {
            uint c = value[i];
            if (!((c>=48&&c<=57)||(c>=65&&c<=90)||(c>=97&&c<=122)||c==45||c==95)) return false;
        }
        return true;
    }
    string LocalAccount() {
        try {
            auto pg = cast<CSmArenaClient>(GetApp().CurrentPlayground);
            auto app = cast<CTrackMania>(GetApp());
            if (pg is null || pg.Map is null) return "";
            string uid = "";
            if (app !is null && app.RootMap !is null && app.RootMap.MapInfo !is null) uid = app.RootMap.MapInfo.MapUid;
            if (uid.Length == 0) uid = pg.Map.IdName;
            auto feed = MLFeed::GetRaceData_V4();
            if (uid.Length == 0 || feed is null || feed.Map != uid || feed.SortedPlayers_Race_Respawns is null) return "";
            auto players = feed.SortedPlayers_Race_Respawns;
            if (players.Length > 128) return "";
            string result = "";
            uint count = 0;
            for (uint i=0; i<players.Length; i++) {
                auto p = cast<const MLFeed::PlayerCpInfo_V4>(players[i]);
                if (p is null || !p.IsLocalPlayer) continue;
                count++; result = p.WebServicesUserId;
            }
            return count == 1 && ValidIdentifier(result) ? result : "";
        } catch { return ""; }
    }
    // The legacy local approval setting remains stored for old clients but
    // never grants automatic capture authority in the centrally managed client.
    bool LocalApproved(const string &in login) {
        return RoomPresence::Approved(login);
    }
    void ClearValidation() {
        validatedAt=0; compatible=false; accountState="unknown";
        @context=Json::Value();
    }
    bool Fresh(const string &in login, const string &in account) {
        return validatedAt>0 && Time::Now-validatedAt<=30000 && RecorderPairing::IsLinked() &&
            checkedGeneration==RecorderPairing::generation && checkedDevice==RecorderPairing::deviceId &&
            checkedOwner==RecorderPairing::playerTmid && checkedRoom==login && checkedAccount==account;
    }
    string EvidenceState(const string &in login) {
        if (!ZR_AutoArm || !Fresh(login,LocalAccount())) return "not_currently_validated";
        if (!compatible) return "incompatible_version";
        return accountState;
    }
    void SuppressVisit() { suppressed=true; }
    void Validate() {
        if (busy || !RecorderPairing::IsLinked()) return;
        busy=true;
        bool optIn=ZR_Enabled&&ZR_AutoArm;
        // Discord self-check does not require local automatic capture opt-in.
        string login=optIn?GameplayCapture::ObservedServerLogin():"", account=LocalAccount();
        if (!ValidIdentifier(login)||!RoomPresence::Approved(login)) login="";
        uint generation=RecorderPairing::generation;
        string device=RecorderPairing::deviceId, owner=RecorderPairing::playerTmid;
        if (instanceId.Length==0) instanceId=Crypto::Sha256("launch:"+tostring(Time::Stamp)+":"+tostring(Time::Now)+":"+device).ToLower();
        status="Checking recorder instance...";
        string failureStage="request setup";
        try {
            auto req=Net::HttpRequest();
            req.Url=RecorderPairing::baseUrl+"/v1/recorder/instance";
            req.Method=Net::HttpMethod::Get;
            req.Headers["Authorization"]="Bearer "+RecorderPairing::capability;
            req.Headers["X-Zenith-Recorder-Instance"]=instanceId;
            req.Headers["X-Zenith-Recorder-Version"]=Version;
            if (login.Length>0) req.Headers["X-Zenith-Observed-Room"]=login;
            if (account.Length>0) req.Headers["X-Zenith-Observed-Account"]=account;
            failureStage="request start";
            req.Start();
            failureStage="request interrupted or timed out";
            if (!RecorderPairing::Wait(req,generation)) throw("instance unavailable");
            failureStage="HTTP "+tostring(req.ResponseCode());
            if (req.ResponseCode()!=200) throw("instance unavailable");
            failureStage="response size";
            if (req.String().Length>SessionDiscovery::MaxResponse) throw("instance unavailable");
            failureStage="response JSON";
            auto v=Json::Parse(req.String());
            string state=SessionDiscovery::Text(v["accountMatch"]);
            failureStage="response or local context changed";
            if (!RecorderPairing::IsLinked()||generation!=RecorderPairing::generation||device!=RecorderPairing::deviceId||owner!=RecorderPairing::playerTmid||
                optIn!=(ZR_Enabled&&ZR_AutoArm)||account!=LocalAccount()||(optIn&&login!=(RoomPresence::Approved(GameplayCapture::ObservedServerLogin())?GameplayCapture::ObservedServerLogin():""))||
                SessionDiscovery::Text(v["schema"])!="zenith.recorder-instance.v1"||SessionDiscovery::Text(v["instanceId"])!=instanceId||
                SessionDiscovery::Text(v["version"])!=Version||SessionDiscovery::Text(v["observedRoom"])!=login||Json::Write(v["deviceAuthorized"])!="true"||
                Json::Write(v["joinAuthorized"])!="false"||Json::Write(v["competitiveCreditConfirmed"])!="false"||
                (state!="matches"&&state!="mismatch"&&state!="unknown")||uint(v["validForSeconds"])!=30) throw("instance context changed");
            compatible=Json::Write(v["compatible"])=="true"; accountState=state;
            @context=Json::Value();
            if (optIn&&compatible&&state=="matches"&&Json::Write(v["autoCaptureAllowed"])=="true") {
                failureStage="automatic assignment context";
                auto c=v["context"], room=c["expectedRoom"];
                string kind=SessionDiscovery::Text(c["sessionType"]), id=SessionDiscovery::Text(c["sessionId"]), scope=SessionDiscovery::Text(c["scopeToken"]);
                if ((kind!="matches"&&kind!="scrims")||!RecordingDelivery::Key(id)||SessionDiscovery::Text(c["seasonId"])!="sandbox-weekend"||
                    scope.Length==0||SessionDiscovery::Text(room["serverLogin"])!=login||SessionDiscovery::Text(room["status"])!="ready"||
                    Json::Write(room["stale"])!="false"||uint(room["assignmentRevision"])==0||
                    (kind=="matches"&&(SessionDiscovery::Text(c["status"])!="scheduled"||scope!=tostring(uint64(c["scheduleVersion"]))))||
                    (kind=="scrims"&&(SessionDiscovery::Text(c["status"])!="collecting"||SessionDiscovery::Text(c["activationState"])!="activation_confirmed"||!RecorderPairing::Hex(scope,64)))) throw("invalid automatic context");
                @context=c;
            }
            checkedGeneration=generation;checkedDevice=device;checkedOwner=owner;checkedRoom=login;checkedAccount=account;
            validatedAt=Time::Now;
            status=compatible?"Device validated; game account: "+accountState:"Recorder version not accepted for automatic association";
        } catch { ClearValidation();status="Instance check unavailable ("+failureStage+"); manual/local capture remains available"; }
        nextCheck=Time::Now+15000;busy=false;
    }
    void Tick() {
        if (Time::Now<nextTick) return;
        nextTick=Time::Now+500;
        bool optIn=ZR_Enabled&&ZR_AutoArm;
        if (optIn!=previousOptIn) {previousOptIn=optIn;nextCheck=0;ClearValidation();}
        string login=GameplayCapture::ObservedServerLogin();
        if (!ValidIdentifier(login)) {
            if (absentSince==0) absentSince=Time::Now;
            if (Time::Now-absentSince>=60000&&visit.Length>0) {visit="";suppressed=false;ClearValidation();}
            login="";
        } else {
            absentSince=0;
            if (login!=visit) {visit=login;visitSince=Time::Now;suppressed=false;nextCheck=0;ClearValidation();}
        }
        if (!RecorderPairing::IsLinked()) {ClearValidation();status="Link recorder to validate instance";}
        else if (!busy&&Time::Now>=nextCheck) startnew(Validate); // Also check while recording.
        if (!optIn||login.Length==0||suppressed||GameplayCapture::armed||CaptureJournal::sessionId.Length>0||
            RoomContext::busy||SessionDiscovery::busy||Time::Now-visitSince<2000) return;
        auto pg=cast<CSmArenaClient>(GetApp().CurrentPlayground);
        if (pg is null||pg.Map is null||pg.GameTerminals.Length==0) return;
        bool bound=Fresh(login,LocalAccount())&&compatible&&accountState=="matches"&&Json::Write(context)!="null";
        // Every new-client automatic session requires current central approval
        // and an independently validated local account. Manual capture remains.
        if (!LocalApproved(login) || !Fresh(login,LocalAccount()) || !compatible || accountState!="matches") return;
        // Wait briefly for online association before using an explicitly approved local fallback.
        if (!bound&&RecorderPairing::IsLinked()&&busy&&Time::Now-visitSince<18000) return;
        RoomContext::Clear();
        GameplayCapture::expectedServerLogin="";GameplayCapture::operatorObservedRoomName="";
        if (bound) {
            GameplayCapture::sessionMode=SessionDiscovery::Text(context["sessionType"]);
            GameplayCapture::sessionLabel=SessionDiscovery::Text(context["sessionId"]);
            RoomContext::AdoptAutomatic(context,GameplayCapture::sessionMode,GameplayCapture::sessionLabel);
        } else {
            GameplayCapture::sessionMode="scrims";GameplayCapture::sessionLabel="auto-room";
            GameplayCapture::expectedServerLogin=login;
        }
        if (GameplayCapture::Arm(bound?"automatic_reported_room":"automatic_central_whitelist")) suppressed=true;
    }
    void Draw() {
        UI::TextWrapped("Instance: "+status);
        RoomPresence::Draw();
        UI::TextWrapped(ZR_AutoArm?"Auto-record approved rooms enabled (local save only)":"Auto-record approved rooms disabled in settings");
        string login=GameplayCapture::ObservedServerLogin();
        if (!GameplayCapture::armed&&CaptureJournal::sessionId.Length==0&&ValidIdentifier(login)) {
            if (LocalApproved(login)) UI::TextWrapped("Current room centrally approved; unbound captures remain Unassigned.");
            else UI::TextWrapped("Current room is not centrally approved for automatic capture.");
            if (suppressed&&UI::Button("Allow auto-recording again this visit")) suppressed=false;
        }
    }
}
