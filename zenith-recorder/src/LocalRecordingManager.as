// Local management is intentionally non-destructive until Openplanet acceptance.
// No deletion or automatic retention activation in this experimental build.
namespace LocalRecordingManager {
    const uint MaxStateRevisions=1024;
    string Path(RecordingDelivery::Item@ item,uint revision){
        return IO::FromStorageFolder("ZenithRecorder/"+item.id+"-local-"+tostring(revision)+".json");
    }
    bool RetentionValid(uint days){return days==0||days==7||days==14||days==30||days==90;}
    // Immutable local-only state journal. A failed or malformed state read
    // protects evidence and stops delivery rather than guessing.
    void Load(RecordingDelivery::Item@ item){
        item.localRevision=0;item.protectedLocal=false;item.deliveryPaused=false;
        try{
            // Read exact sequential revisions. No arbitrary path from a sidecar.
            for(uint i=1;i<=MaxStateRevisions;i++){
                string path=Path(item,i);
                if(!IO::FileExists(path))return;
                auto v=Json::FromFile(path);
                if(SessionDiscovery::Text(v["schema"])!="zenith.recorder-local-state.v1"||
                    SessionDiscovery::Text(v["recordingId"])!=item.id||uint(v["revision"])!=i||
                    (Json::Write(v["protected"])!="true"&&Json::Write(v["protected"])!="false")||
                    (Json::Write(v["paused"])!="true"&&Json::Write(v["paused"])!="false"))throw("invalid local state");
                item.protectedLocal=bool(v["protected"]);item.deliveryPaused=bool(v["paused"]);
                item.localRevision=i;
            }
            throw("local state limit");
        }catch{item.localStateInvalid=true;item.protectedLocal=true;item.deliveryPaused=true;}
    }
    bool Set(RecordingDelivery::Item@ item,bool protect,bool pause){
        if(item.localStateInvalid||item.localRevision>=MaxStateRevisions-1)return false;
        uint revision=item.localRevision+1;
        auto v=Json::Object();
        v["schema"]="zenith.recorder-local-state.v1";v["recordingId"]=item.id;v["revision"]=revision;
        v["protected"]=protect;v["paused"]=pause;
        if(!RecordingDelivery::SaveNew(Path(item,revision),v)){
            item.localStateInvalid=true;item.protectedLocal=true;item.deliveryPaused=true;
            RecordingDelivery::status="Local state could not be saved; evidence retained and delivery paused for this launch";
            return false;
        }
        item.localRevision=revision;item.protectedLocal=protect;item.deliveryPaused=pause;
        return true;
    }
    bool OwnsConsent(RecordingDelivery::Item@ item){
        return item.consent&&RecorderPairing::IsLinked()&&item.owner==RecorderPairing::playerTmid&&item.origin==RecorderPairing::baseUrl;
    }
    bool ExactBytes(RecordingDelivery::Item@ item){
        if(!item.consent||item.blocked||item.path.Length==0)return false;
        try{
            string bytes=RecordingDelivery::Read(item.path);
            return bytes.Length==item.bytes&&Crypto::Sha256(bytes).ToLower()==item.hash;
        }catch{return false;}
    }
    void Export(RecordingDelivery::Item@ item){
        if(RecordingDelivery::busy||CaptureJournal::sessionId.Length>0||item.path.Length==0||item.blocked)return;
        try{
            string bytes=RecordingDelivery::Read(item.path);
            if(bytes.Length==0||(item.consent&&(bytes.Length!=item.bytes||Crypto::Sha256(bytes).ToLower()!=item.hash)))
                throw("source bytes differ");
            string kind=item.consent?item.mode:(item.capturedContextConfirmed?item.capturedKind:"");
            string category=RecordingFolders::Category(kind);
            RecordingFolders::Ensure("ZenithRecorderExports",category);
            string digest=Crypto::Sha256(bytes).ToLower();
            string path=IO::FromStorageFolder("ZenithRecorderExports/"+category+"/"+item.id+"-"+digest+".json");
            if(!IO::FileExists(path)){
                {IO::File output(path,IO::FileMode::Write);output.Write(bytes);}
            }
            if(RecordingDelivery::Read(path)!=bytes)throw("export readback differs");
            item.exportPath=path;
            RecordingDelivery::status="Exact recording copy verified; originals retained";
        }catch{RecordingDelivery::status="Export not confirmed; original recording retained";}
    }
    string RetentionLabel(RecordingDelivery::Item@ item){
        if(item.localStateInvalid||item.blocked)return "Retained - local integrity/state needs review";
        if(item.protectedLocal)return "Retained - protected";
        if(!item.archived||!item.complete)return "Retained - unarchived or incomplete";
        if(!RetentionValid(ZR_RetentionDays)||ZR_RetentionDays==0)return "Retained indefinitely";
        if(item.acknowledgedAt==0||item.acknowledgedAt>Time::Stamp)return "Retained - acknowledgment age unknown";
        uint64 age=Time::Stamp-item.acknowledgedAt;
        uint64 interval=uint64(ZR_RetentionDays)*86400;
        if(age>=interval)return "Retention age reached - cleanup disabled pending acceptance";
        return "Retention: "+tostring((interval-age+86399)/86400)+" day(s) remaining";
    }
    void DrawSettings(){
        UI::TextWrapped("Local retention after archive acknowledgment (cleanup disabled in testing)");
        UI::TextWrapped(ZR_RetentionDays==0?"Indefinitely":tostring(ZR_RetentionDays)+" days");
        array<uint> choices={7,14,30,90,0};
        for(uint i=0;i<choices.Length;i++){
            if(i>0)UI::SameLine();
            string label=choices[i]==0?"Forever":tostring(choices[i])+"d";
            if(UI::Button(label))ZR_RetentionDays=choices[i];
        }
    }
    void Draw(RecordingDelivery::Item@ item){
        UI::TextWrapped(RetentionLabel(item));
        if(item.localStateInvalid)UI::TextWrapped("Local state invalid or unavailable; no automatic delivery. Inspect files before recovery.");
        if(item.deliveryPaused&&!item.archived)UI::TextWrapped("Delivery paused; consent and original bytes retained.");
        if(item.exportPath.Length>0&&UI::Button("Copy verified export path"))IO::SetClipboard(item.exportPath);
        if(RecordingDelivery::busy||CaptureJournal::sessionId.Length>0)return;
        if(!item.localStateInvalid&&UI::Button(item.protectedLocal?"Remove local protection":"Protect recording"))
            Set(item,!item.protectedLocal,item.deliveryPaused);
        if(!item.blocked&&item.path.Length>0&&UI::Button("Export exact JSON copy"))Export(item);
        if(item.blocked||item.localStateInvalid||!OwnsConsent(item))return;
        if(!item.archived){
            if(!item.deliveryPaused&&UI::Button("Pause delivery"))Set(item,item.protectedLocal,true);
            if(item.deliveryPaused&&UI::Button("Resume original submission")){
                if(ExactBytes(item)&&Set(item,item.protectedLocal,false)){item.retryAt=0;item.delay=5;}
            }else if(!item.deliveryPaused&&UI::Button("Retry original submission now")){
                if(ExactBytes(item)){item.retryAt=0;item.delay=5;}
            }
        }else if(UI::Button("Re-upload same recording (same UUID)")){
            if(ExactBytes(item)){item.manualReupload=true;item.retryAt=0;item.delay=5;}
        }
    }
}
