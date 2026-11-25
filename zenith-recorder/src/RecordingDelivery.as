// Storage/delivery only. No gameplay hooks or scoring decisions.
namespace RecordingDelivery {
    bool windowOpen=false, initialized=false, busy=false;
    string status="Local recordings";
    class Item {
        string id, path, key, target, team, owner, origin, hash, receipt;
        uint count=0, bytes=0;
        uint64 retryAt=0;
        uint delay=5;
        bool complete=false, consent=false, declined=false, archived=false, blocked=false;
        string mode="matches";
    }
    array<Item@> items;
    string NewId(const string &in seed) {
        // UUIDv8, derived from local capture identity plus installation identity.
        // Not a credential. Collision checks remain local and backend retries are immutable.
        string h=Crypto::Sha256(seed+"|"+RecorderPairing::deviceId+"|"+tostring(Time::Now)+"|"+tostring(Time::Stamp)).ToLower();
        return h.SubStr(0,8)+"-"+h.SubStr(8,4)+"-8"+h.SubStr(13,3)+"-8"+h.SubStr(17,3)+"-"+h.SubStr(20,12);
    }
    string Read(const string &in path) {
        IO::File file(path,IO::FileMode::Read);
        return file.ReadToEnd();
    }
    string Sidecar(Item@ item,const string &in suffix) {
        return IO::FromStorageFolder("ZenithRecorder/"+item.id+"-"+suffix+".json");
    }
    bool SaveNew(const string &in path,Json::Value@ value) {
        if(IO::FileExists(path))return false;
        try {
            Json::ToFile(path,value);
            auto check=Json::FromFile(path);
            return Json::Write(check)==Json::Write(value);
        } catch {return false;}
    }
    bool ValidId(const string &in s) {
        if(s.Length!=36)return false;
        for(uint i=0;i<s.Length;i++){
            if(i==8||i==13||i==18||i==23){if(s[i]!=45)return false;}
            else if(!RecorderPairing::Hex(s.SubStr(i,1),1))return false;
        }
        return true;
    }
    bool Key(const string &in s) {
        if(s.Length==0||s.Length>120||s=="."||s=="..")return false;
        for(uint i=0;i<s.Length;i++){
            uint c=s[i];
            if(!((c>=48&&c<=57)||(c>=65&&c<=90)||(c>=97&&c<=122)||c==45||c==46||c==95||c==58))return false;
        }
        return true;
    }
    Item@ Find(const string &in id) {
        for(uint i=0;i<items.Length;i++)if(items[i].id==id)return items[i];
        return null;
    }
    void LoadState(Item@ item) {
        try {
            string path=Sidecar(item,"consent");
            if(IO::FileExists(path)){
                auto v=Json::FromFile(path);
                item.target=string(v["target"]);item.team=string(v["team"]);item.mode=string(v["mode"]);
                item.owner=string(v["owner"]);item.origin=string(v["origin"]);item.hash=string(v["sha256"]);
                item.bytes=uint(v["byteLength"]);
                string body=Read(item.path);
                if(item.origin.Length==0||item.owner.Length==0||!Key(item.target)||(item.mode!="matches"&&item.mode!="scrims")||(item.mode=="matches"&&!Key(item.team))||item.hash!=Crypto::Sha256(body).ToLower()||item.bytes!=body.Length)throw("invalid consent");
                item.consent=true;
            }
            path=Sidecar(item,"declined");
            item.declined=IO::FileExists(path)&&!item.consent;
            path=Sidecar(item,"receipt");
            if(IO::FileExists(path)){
                auto v=Json::FromFile(path);
                if(!item.consent||string(v["sha256"])!=item.hash||uint(v["byteLength"])!=item.bytes||string(v["receiptId"]).Length==0||!bool(v["archived"]))throw("invalid receipt");
                item.receipt=string(v["receiptId"]);item.archived=true;
            }
        }catch{item.blocked=true;}
    }
    void Refresh() {
        if(busy)return;
        items.Resize(0);
        try {
            const array<string>@ paths=IO::IndexFolder(IO::FromStorageFolder("ZenithRecorder"),false);
            for(uint i=0;i<paths.Length;i++){
                string path=paths[i];
                if(!path.EndsWith(".json"))continue;
                try {
                    auto v=Json::FromFile(path);
                    if(string(v["source"])!="zenith-recorder"||uint(v["schemaVersion"])!=1)continue;
                    string id=string(v["recordingId"]),key=string(v["captureKey"]);
                    if(key.Length==0)continue;
                    // Legacy snapshots without an ID use a deterministic capture-key identity.
                    if(!ValidId(id)){
                        string h=Crypto::Sha256("legacy:"+key).ToLower();
                        id=h.SubStr(0,8)+"-"+h.SubStr(8,4)+"-8"+h.SubStr(13,3)+"-8"+h.SubStr(17,3)+"-"+h.SubStr(20,12);
                    }
                    auto events=v["events"];
                    uint count=uint(v["eventCount"]);
                    if(events.Length!=count)continue;
                    bool valid=true;
                    for(uint j=0;j<count;j++)if(uint(events[j]["sequence"])!=j){valid=false;break;}
                    if(!valid)continue;
                    bool complete=bool(v["complete"]);
                    Item@ item=Find(id);
                    if(item is null){@item=Item();item.id=id;item.key=key;items.InsertLast(item);}
                    if(item.key!=key){item.blocked=true;continue;}
                    if(item.path.Length==0||(!item.complete&&(complete||count>item.count))){
                        item.path=path;item.count=count;item.complete=complete;
                    }
                }catch{}
            }
            for(uint i=0;i<items.Length;i++)LoadState(items[i]);
        }catch{status="Could not scan local recordings";}
    }
    void Confirm(Item@ item) {
        if(item.blocked||item.consent||!RecorderPairing::IsLinked()||!Key(item.target)||(item.mode=="matches"&&!Key(item.team)))return;
        if(CaptureJournal::sessionId.Length>0&&item.key==CaptureJournal::captureKey)return;
        try{
            string body=Read(item.path);
            if(body.Length==0||body.Length>5*1024*1024){status="Recording exceeds upload limit or is empty; retained locally";return;}
            auto v=Json::Object();
            v["target"]=item.target;v["team"]=item.team;v["mode"]=item.mode;
            v["owner"]=RecorderPairing::playerTmid;v["origin"]=RecorderPairing::baseUrl;
            v["sha256"]=Crypto::Sha256(body).ToLower();v["byteLength"]=body.Length;
            if(!SaveNew(Sidecar(item,"consent"),v)){status="Could not persist consent; no upload started";return;}
            LoadState(item);item.retryAt=0;item.delay=5;
        }catch{status="Consent could not be saved; recording retained";}
    }
    void Decline(Item@ item){
        if(item.consent||item.blocked)return;
        auto v=Json::Object();v["declined"]=true;
        if(SaveNew(Sidecar(item,"declined"),v))item.declined=true;
    }
    Item@ Next(){
        for(uint i=0;i<items.Length;i++){
            auto item=items[i];
            if(item.consent&&!item.archived&&!item.blocked&&Time::Stamp>=item.retryAt&&item.owner==RecorderPairing::playerTmid&&item.origin==RecorderPairing::baseUrl)return item;
        }
        return null;
    }
    void Upload(){
        if(busy||!RecorderPairing::IsLinked())return;
        auto item=Next();if(item is null)return;
        busy=true;status="Uploading recording...";
        try{
            string body=Read(item.path);
            if(body.Length!=item.bytes||Crypto::Sha256(body).ToLower()!=item.hash){item.blocked=true;throw("local evidence changed");}
            auto req=Net::HttpRequest();
            req.Url=RecorderPairing::baseUrl+"/v1/recorder/"+item.mode+"/"+item.target+"/recordings";
            req.Method=Net::HttpMethod::Post;
            req.Headers["Content-Type"]="application/json";
            req.Headers["Authorization"]="Bearer "+RecorderPairing::capability;
            req.Headers["X-Recording-Id"]=item.id;
            req.Headers["X-Recording-Filename"]=item.id+".json";
            req.Headers["X-Franchise-Key"]=item.team;
            req.Body=body;req.Start();
            if(!RecorderPairing::Wait(req,RecorderPairing::generation))throw("upload timed out");
            int code=req.ResponseCode();
            if(code==401){RecorderPairing::capability="";RecorderPairing::expiresAt=0;throw("renewal required");}
            if(code!=200){
                if(code>=400&&code<500&&code!=408&&code!=429)item.blocked=true;
                throw("upload not confirmed");
            }
            auto ack=Json::Parse(req.String());
            if(string(ack["status"])!="archived"||!bool(ack["archived"])||string(ack["sha256"])!=item.hash||uint(ack["byteLength"])!=item.bytes||string(ack["receiptId"]).Length==0)throw("invalid acknowledgment");
            auto receipt=Json::Object();
            receipt["archived"]=true;receipt["sha256"]=item.hash;receipt["byteLength"]=item.bytes;receipt["receiptId"]=string(ack["receiptId"]);
            if(!SaveNew(Sidecar(item,"receipt"),receipt))throw("could not persist receipt");
            LoadState(item);
            item.delay=5;item.retryAt=0;status="Archive confirmed; original recording retained";
        }catch{
            item.retryAt=Time::Stamp+item.delay;
            item.delay=Math::Min(item.delay*2,uint(300));
            status=item.blocked?"Recording needs review; local evidence retained":"Delivery not confirmed; retry scheduled";
        }
        busy=false;
    }
    void Tick(){
        if(!initialized){initialized=true;Refresh();}
        if(!busy&&RecorderPairing::IsLinked()&&Next() !is null)startnew(Upload);
    }
    void Draw(){
        if(!windowOpen)return;
        if(UI::Begin("Zenith Recorder - Recordings",windowOpen)){
            UI::TextWrapped(status);
            if(!busy&&UI::Button("Refresh recordings"))Refresh();
            for(uint i=0;i<items.Length;i++){
                auto item=items[i];
                UI::PushID(item.id);
                UI::Separator();
                UI::Text(item.id+" - "+(item.complete?"Finalized":"Recovered checkpoint"));
                UI::Text(item.blocked?"Needs review":item.archived?"Archive confirmed":item.consent?"Queued":item.declined?"Kept locally":"Awaiting consent");
                if(UI::Button("Copy local file path"))IO::SetClipboard(item.path);
                if(!item.consent&&!item.blocked&&!busy){
                    if(UI::Button(item.mode=="matches"?"Type: Match":"Type: Scrim"))item.mode=item.mode=="matches"?"scrims":"matches";
                    item.target=UI::InputText(item.mode=="matches"?"Match ID":"Scrim ID",item.target);
                    if(item.mode=="matches")item.team=UI::InputText("Claimed franchise",item.team);
                    if(UI::Button("Submit Yes"))Confirm(item);
                    UI::SameLine();
                    if(UI::Button("Submit No"))Decline(item);
                }
                UI::PopID();
            }
        }
        UI::End();
    }
}
