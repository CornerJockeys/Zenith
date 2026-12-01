import {expect,it} from 'vitest';
import {createStatusBridge} from '../src/integrations/status-bridge.js';
const token='a'.repeat(64),discordId='123456789012345678';
it('requires dedicated auth and current actor binding on the actual loopback transport',async()=>{
 let reads=0,resolveCalls=0,revokeAfterRead=false;
 const bridge=createStatusBridge({token,port:0,leagueId:'Zenith',queuesEnabled:false,
  resolve:async(id)=>{resolveCalls++;return id===discordId&&!(revokeAfterRead&&reads>1)?{playerId:'TM1',leagueName:'Player',discordId,division:null}:null;},
  read:async(l,p,d)=>{expect([l,p,d]).toEqual(['Zenith','TM1',discordId]);reads++;return {queues:[{queueKey:'ML',joinedAt:new Date(100000)}],sessions:[{id:'session-1',queueKey:'ML',status:'checkin',checkedIn:true,readyCount:2,participantCount:4}],truncated:false};}
 });
 const port=await bridge.start();
 const body={leagueId:'Zenith',playerId:'TM1',discordUserId:discordId,requestId:'12345678-1234-1234-1234-123456789012'};
 const call=(payload:object=body,auth:string|null=token,method='POST')=>fetch('http://127.0.0.1:'+port+'/internal/v1/player-status',{method,headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer '+auth}:{})},...(method==='POST'?{body:JSON.stringify(payload)}:{})});
 try{
  expect((await call(body,null)).status).toBe(401);expect((await call(body,'b'.repeat(64))).status).toBe(401);
  expect((await call(body,token,'GET')).status).toBe(405);expect((await call({...body,leagueId:'other'})).status).toBe(400);
  expect((await call({...body,playerId:'TM2'})).status).toBe(403);expect(reads).toBe(0);
  const response=await call();expect(response.status).toBe(200);expect(response.headers.get('cache-control')).toBe('no-store');
  const v=await response.json();expect(v.schema).toBe('zenith.coordinator-player-status.v1');expect(v.requestId).toBe(body.requestId);expect(v.sessions[0].readyCount).toBe(2);expect(v.queues[0].joinedAt).toBe(100);expect(JSON.stringify(v)).not.toContain(discordId);expect(reads).toBe(1);
  revokeAfterRead=true;expect((await call()).status).toBe(403);expect(reads).toBe(2);expect(resolveCalls).toBeGreaterThanOrEqual(5);
 }finally{await bridge.stop();}
});
