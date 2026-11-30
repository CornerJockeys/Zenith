// Directory placement is not identity or authorization. Only fixed categories.
namespace RecordingFolders {
    const array<string> Categories={"Matches","Scrims","Unassigned"};
    string Category(const string &in kind){return kind=="matches"?"Matches":kind=="scrims"?"Scrims":"Unassigned";}
    void Ensure(const string &in root,const string &in category){
        try{IO::CreateFolder(IO::FromStorageFolder(root));}catch{}
        try{IO::CreateFolder(IO::FromStorageFolder(root+"/"+category));}catch{}
    }
    // Logical capture keys retain their historic format independent of location.
    string CapturePath(const string &in logical,const string &in category){
        return "ZenithRecorder/"+category+"/"+logical.SubStr(15);
    }
    bool CheckpointExists(const string &in logical){
        if(IO::FileExists(IO::FromStorageFolder(logical)))return true;
        for(uint i=0;i<Categories.Length;i++)if(IO::FileExists(IO::FromStorageFolder(CapturePath(logical,Categories[i]))))return true;
        return false;
    }
    // Sidecars intentionally remain in the stable root. Detect misplaced sidecars
    // in known categories and fail closed for their UUID instead of losing a pause/pin.
    string MisplacedId(const string &in path){
        string suffix=path.EndsWith("-consent.json")?"-consent.json":path.EndsWith("-receipt.json")?"-receipt.json":path.EndsWith("-declined.json")?"-declined.json":"";
        if(suffix.Length>0&&path.Length>=36+suffix.Length){
            string id=path.SubStr(path.Length-suffix.Length-36,36);
            if(RecordingDelivery::ValidId(id))return id;
        }
        if(path.EndsWith(".json")){
            // Local-state revisions are bounded by the existing 1..1024 journal.
            for(uint i=1;i<=1024;i++){
                string stateSuffix="-local-"+tostring(i)+".json";
                if(path.EndsWith(stateSuffix)&&path.Length>=36+stateSuffix.Length){
                    string id=path.SubStr(path.Length-stateSuffix.Length-36,36);
                    if(RecordingDelivery::ValidId(id))return id;
                }
            }
        }
        return "";
    }
    void Scan(array<string> &out paths,array<string> &out misplacedIds){
        paths.Resize(0);misplacedIds.Resize(0);
        try{IO::CreateFolder(IO::FromStorageFolder("ZenithRecorder"));}catch{}
        const array<string>@ legacy=IO::IndexFolder(IO::FromStorageFolder("ZenithRecorder"),false);
        for(uint i=0;i<legacy.Length;i++)paths.InsertLast(legacy[i]);
        for(uint c=0;c<Categories.Length;c++){
            Ensure("ZenithRecorder",Categories[c]);
            const array<string>@ categoryPaths=IO::IndexFolder(IO::FromStorageFolder("ZenithRecorder/"+Categories[c]),false);
            for(uint i=0;i<categoryPaths.Length;i++){
                string path=categoryPaths[i];
                string misplaced=MisplacedId(path);
                if(misplaced.Length>0)misplacedIds.InsertLast(misplaced);
                paths.InsertLast(path);
            }
        }
    }
}
