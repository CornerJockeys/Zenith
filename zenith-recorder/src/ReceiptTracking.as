// Live owner-scoped status is separate from durable archive acknowledgment.
// Only one explicitly selected local receipt is polled. No status data on disk.
namespace ReceiptTracking {
    string selectedId="", owner="", device="", account="", receiptId="";
    uint generation=0, selection=0;
    uint64 nextAt=0, fetchedAt=0;
    uint delay=5;
    bool busy=false, paused=false;
    string status="Select an archived recording to track";
    Json::Value@ view=Json::Value();

    string Text(Json::Value@ v){return SessionDiscovery::Text(v);}
    bool Eligible(RecordingDelivery::Item@ item){
        return item !is null && item.consent && item.archived && !item.blocked &&
            RecordingDelivery::Key(item.target) && RecordingDelivery::Key(item.receipt) &&
            (item.mode=="matches"||item.mode=="scrims") &&
            item.owner==RecorderPairing::playerTmid && item.origin==RecorderBuild::ApiBaseUrl &&
            RecorderPairing::IsLinked();
    }
    bool SameOwner(){
        return RecorderPairing::IsLinked() && owner==RecorderPairing::playerTmid &&
            device==RecorderPairing::deviceId && account==RecorderPairing::accountId &&
            generation==RecorderPairing::generation;
    }
    void ClearView(){@view=Json::Value();fetchedAt=0;}
    void Stop(){
        selection++;
        selectedId="";owner="";device="";account="";receiptId="";
        ClearView();nextAt=0;delay=5;paused=false;
        status="Select an archived recording to track";
        // An in-flight coroutine still owns the delivery lock until it returns.
    }
    bool Current(RecordingDelivery::Item@ item,uint attempt){
        return attempt==selection && RecordingDelivery::windowOpen && SameOwner() &&
            Eligible(item) && item.id==selectedId && item.receipt==receiptId &&
            CaptureJournal::sessionId.Length==0;
    }
    void Select(RecordingDelivery::Item@ item){
        if(busy||RecordingDelivery::busy||!Eligible(item)||CaptureJournal::sessionId.Length>0)return;
        Stop();selectedId=item.id;receiptId=item.receipt;
        owner=RecorderPairing::playerTmid;device=RecorderPairing::deviceId;
        account=RecorderPairing::accountId;generation=RecorderPairing::generation;
        status="Waiting to check backend receipt";nextAt=Time::Stamp;
    }
    bool OneOf(const string &in value,const string &in choices){
        auto list=choices.Split("|");
        for(uint i=0;i<list.Length;i++)if(value==list[i])return true;
        return false;
    }
    // Validate the exact receipt scope and immutable ack identity before using
    // live metadata. An archive anomaly never clears a durable ack or retries POST.
    void Validate(RecordingDelivery::Item@ item,Json::Value@ v){
        if(Text(v["schema"])!="zenith.owned-receipt-status.v1" ||
           Text(v["sessionType"])!=item.mode || Text(v["sessionId"])!=item.target ||
           !SessionDiscovery::SeasonAllowed(Text(v["seasonId"])) || uint64(v["asOf"])==0 ||
           Text(v["sessionStatus"]).Length==0)throw("invalid receipt scope");
        auto r=v["receipt"];auto p=v["progress"];
        if(Text(r["receiptId"])!=item.receipt || Text(r["source"])!="recorder" ||
           Json::Write(r["bodyReverified"])!="false" || Text(r["processingState"]).Length==0)
            throw("invalid receipt");
        string archive=Text(r["archiveState"]);
        if(!OneOf(archive,"archive_recorded|archive_unconfirmed|awaiting_archive"))throw("unknown archive state");
        if(archive=="archive_recorded"&&(Text(r["sha256"])!=item.hash||uint(r["byteLength"])!=item.bytes))
            throw("receipt archive identity differs from acknowledgment");
        if(item.mode=="matches"){
            if(Text(r["claimedFranchiseKey"])!=item.team)throw("receipt claim differs");
            string credit=Text(r["creditedFranchiseKey"]);
            if(Json::Write(r["creditedFranchiseKey"])!="null"&&(!RecordingDelivery::Key(credit)||credit!=item.team||item.team==RecordingDelivery::UncreditedClaim))
                throw("invalid receipt credit");
            if(item.creditKnown&&credit!=item.creditedTeam)throw("receipt credit differs from acknowledgment");
            if(Text(p["scopeToken"])!=tostring(uint64(p["scheduleVersion"])) ||
                !OneOf(Text(p["receiptScope"]),"current|prior_revision|unknown") ||
                !OneOf(Text(p["verificationState"]),"under_review|stale|not_evaluated|passed|awaiting_opposing_evidence|review_required|blocked"))throw("invalid verification progress");
            auto teams=p["submissionProgress"]["teams"];
            if(!Json::Write(teams).StartsWith("[")||teams.Length!=2)throw("invalid team progress");
            for(uint i=0;i<teams.Length;i++){
                if(!RecordingDelivery::Key(Text(teams[i]["teamKey"]))||
                    !OneOf(Text(teams[i]["state"]),"parsed_pending_verification|needs_review|archived_pending_processing|received_archive_unconfirmed|missing"))throw("invalid team state");
            }
            if(Text(teams[0]["teamKey"])==Text(teams[1]["teamKey"]))throw("duplicate teams");
            auto official=p["officialResult"];
            if(Json::Write(official)!="null"){
                string state=Text(official["status"]),kind=Text(official["sourceKind"]);
                if(!OneOf(state,"resolved|unconfirmed|under_review|withdrawn_unresolved")||
                    !OneOf(kind,"publication|ncp"))throw("invalid official result");
                if(state=="resolved"&&!OneOf(Text(official["matchOutcome"]),"home|away|draw"))throw("invalid official outcome");
            }
        }else{
            if(Json::Write(p["competitiveCreditConfirmed"])!="false"||
                !OneOf(Text(p["reviewState"]),"under_review|not_reviewed|stale_evidence|review_recorded"))throw("invalid scrim progress");
            auto official=p["officialResult"];
            if(Json::Write(official)!="null"&&(Text(official["status"])!="unconfirmed"||Text(official["sourceKind"])!="legacy_accepted_record"))
                throw("unexpected scrim credit");
        }
    }
    void Fetch(){
        auto item=RecordingDelivery::Find(selectedId);
        uint attempt=selection;
        ClearView();
        if(!Current(item,attempt)){busy=false;RecordingDelivery::busy=false;return;}
        status="Checking receipt...";
        string token=RecorderPairing::capability;
        try{
            auto req=Net::HttpRequest();
            req.Url=RecorderBuild::ApiBaseUrl+"/v1/recorder/"+item.mode+"/"+item.target+"/receipts/"+item.receipt;
            req.Method=Net::HttpMethod::Get;
            req.Headers["Authorization"]="Bearer "+token;
            if(!RecorderPairing::SendAndWait(req, generation, item.mode == "matches" ? "GET /v1/recorder/matches/{sessionId}/receipts/{receiptId}" : "GET /v1/recorder/scrims/{sessionId}/receipts/{receiptId}")||!Current(item,attempt))throw("status context changed");
            int code=req.ResponseCode();
            if(code==401){
                if(token==RecorderPairing::capability){RecorderPairing::capability="";RecorderPairing::expiresAt=0;}
                status="Authorization expired or revoked; reconnect and select receipt again";paused=true;
            }else if(code==403||code==404||code==400||code==405){
                status=code==404?"Receipt not available to this identity; inspect local acknowledgment":code==403?"Receipt access denied":"Receipt status contract rejected; check version";
                paused=true;
            }else if(code!=200){
                status=code==409?"Receipt context changed; retrying status only":"Receipt status unavailable; retrying status only";
                nextAt=Time::Stamp+delay;delay=Math::Min(delay*2,uint(300));
            }else{
                string body=req.String();
                if(body.Length>SessionDiscovery::MaxResponse)throw("status response too large");
                auto data=Json::Parse(body);Validate(item,data);
                if(!Current(item,attempt))throw("status context changed");
                @view=data;fetchedAt=Time::Now;delay=5;
                status="Backend receipt status";
                auto official=data["progress"]["officialResult"];
                bool resolved=item.mode=="matches"&&Json::Write(official)!="null"&&Text(official["status"])=="resolved";
                nextAt=Time::Stamp+(resolved?120:30);
            }
        }catch{
            if(attempt==selection){
                ClearView();status="Receipt status not confirmed; original acknowledgment retained";
                nextAt=Time::Stamp+delay;delay=Math::Min(delay*2,uint(300));
            }
        }
        busy=false;RecordingDelivery::busy=false;
    }
    void Tick(){
        if(selectedId.Length==0)return;
        auto item=RecordingDelivery::Find(selectedId);
        if(!RecordingDelivery::windowOpen||!SameOwner()||!Eligible(item)||item.receipt!=receiptId){Stop();return;}
        if(CaptureJournal::sessionId.Length>0){ClearView();return;}
        if(busy||RecordingDelivery::busy||RecordingDelivery::refreshPending||paused||Time::Stamp<nextAt)return;
        // Existing consented uploads take precedence; never compete with a delivery.
        if(RecordingDelivery::Next() !is null)return;
        busy=true;RecordingDelivery::busy=true;startnew(Fetch);
    }
    string ProcessingLabel(const string &in state){
        if(state=="received"||state=="pending")return "Awaiting processing";
        if(state=="parsed")return "Parsed - not verified";
        if(state=="review")return "Evidence requires review";
        if(state=="failed")return "Processing failed";
        return "Unknown processing state";
    }
    string TeamLabel(const string &in state){
        if(state=="missing")return "No credited receipt";
        if(state=="received_archive_unconfirmed")return "Received; archive unconfirmed";
        if(state=="archived_pending_processing")return "Archived; awaiting processing";
        if(state=="parsed_pending_verification")return "Parsed; awaiting verification";
        return "Needs review";
    }
    void Draw(RecordingDelivery::Item@ item){
        if(!item.archived||!item.consent)return;
        if(!Eligible(item))return;
        if(item.id!=selectedId){
            if(!RecordingDelivery::busy&&CaptureJournal::sessionId.Length==0&&UI::Button("Track receipt status"))Select(item);
            return;
        }
        if(!SameOwner()||item.receipt!=receiptId){Stop();return;}
        UI::TextWrapped(status);
        if(UI::Button("Stop tracking")){Stop();return;}
        if(!busy&&!RecordingDelivery::busy&&CaptureJournal::sessionId.Length==0&&UI::Button("Refresh receipt status")){
            paused=false;nextAt=Time::Stamp;delay=5;ClearView();
        }
        if(fetchedAt==0||Time::Now-fetchedAt>150000||CaptureJournal::sessionId.Length>0){
            UI::TextWrapped("No fresh backend status. Saved archive acknowledgment is unchanged.");
            return;
        }
        try{
            auto r=view["receipt"];auto p=view["progress"];
            UI::TextWrapped("Session: "+Text(view["sessionStatus"]));
            UI::TextWrapped("Archive: "+(Text(r["archiveState"])=="archive_recorded"?"Recorded metadata agrees with saved acknowledgment":"Backend archive metadata unconfirmed - needs review"));
            UI::TextWrapped("Processing: "+ProcessingLabel(Text(r["processingState"])));
            if(item.mode=="matches"){
                string credit=Text(r["creditedFranchiseKey"]);
                UI::TextWrapped("Receipt credit: "+(credit.Length==0?"Uncredited":credit)+" (not verification)");
                UI::TextWrapped("Receipt scope: "+Text(p["receiptScope"])+" | current schedule revision: "+Text(p["scopeToken"]));
                UI::TextWrapped("Verification: "+Text(p["verificationState"]));
                auto teams=p["submissionProgress"]["teams"];
                for(uint i=0;i<teams.Length;i++)UI::TextWrapped(Text(teams[i]["teamKey"])+": "+TeamLabel(Text(teams[i]["state"])));
                UI::TextWrapped("Team receipt counts do not establish independent quorum.");
                auto official=p["officialResult"];
                if(Json::Write(official)=="null")UI::TextWrapped("Official result: not published");
                else{
                    string state=Text(official["status"]),kind=Text(official["sourceKind"]);
                    UI::TextWrapped("Official result: "+state+" | "+(kind=="ncp"?"NCP":"publication")+" | revision "+tostring(uint64(official["resultRevision"])));
                    if(state=="resolved"){
                        UI::TextWrapped("Outcome: "+Text(official["matchOutcome"])+" (home/away/draw)");
                        if(Json::Write(official["adjudicated"])=="true")UI::TextWrapped("Administratively adjudicated");
                    }else UI::TextWrapped("No confirmed current outcome; do not rely on previous result.");
                }
            }else{
                UI::TextWrapped("Scrim review: "+Text(p["reviewState"]));
                UI::TextWrapped("Competitive credit not confirmed");
            }
            UI::TextWrapped("Live status is read-only; original recording and consent are unchanged.");
        }catch{ClearView();status="Receipt status could not be displayed; refresh";}
    }
}
