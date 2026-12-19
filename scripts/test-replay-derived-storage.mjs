import test from "node:test";
import assert from "node:assert/strict";
import {storeDerivedMatchJson,readDerivedJson} from "../backend/api/src/replay-derived-storage.js";
function fixture(){
 const objects=new Map();let writes=0;
 const bucket={async head(k){return objects.get(k)??null},async put(k,b,o){writes++;if(objects.has(k))return null;const bytes=b.slice();const v={size:bytes.length,customMetadata:o.customMetadata,arrayBuffer:async()=>bytes.buffer};objects.set(k,v);return v},async get(k){return objects.get(k)??null}};
 return {bucket,objects,writes:()=>writes};
}
const args={leagueId:"Zenith",seasonId:"s1",matchId:"m1",kind:"parsed",id:"r1",value:{maps:[{uid:"a"}]}};
test("immutable content-addressed data and identical retry",async()=>{
 const f=fixture();const a=await storeDerivedMatchJson(f.bucket,args);
 assert.deepEqual(await storeDerivedMatchJson(f.bucket,args),a);
 assert.equal(f.writes(),1);
 assert.deepEqual(await readDerivedJson(f.bucket,a),args.value);
 const b=await storeDerivedMatchJson(f.bucket,{...args,value:{maps:[]}});
 assert.notEqual(a.key,b.key);assert.equal(f.objects.size,2);
});
test("legacy rows remain readable but missing R2 object never falls back",async()=>{
 const f=fixture();assert.deepEqual(await readDerivedJson(null,{legacyJson:'{"maps":[]}'}),{maps:[]});
 const a=await storeDerivedMatchJson(f.bucket,args);f.objects.delete(a.key);
 await assert.rejects(readDerivedJson(f.bucket,{...a,legacyJson:'{"maps":[]}'}),/derived_object_missing/);
});
test("corruption and incomplete pointers fail closed",async()=>{
 const f=fixture();const a=await storeDerivedMatchJson(f.bucket,args);
 f.objects.get(a.key).arrayBuffer=async()=>new TextEncoder().encode("{}").buffer;
 await assert.rejects(readDerivedJson(f.bucket,a),/derived_object_corrupt/);
 await assert.rejects(readDerivedJson(f.bucket,{key:a.key}),/derived_storage_unavailable/);
});
