// Trusted coordinator operator; preview by default. No Nadeo client or room writes.
const [scrimId,serverLogin,roomName,confirmation,...extra]=process.argv.slice(2);
if(!scrimId||!serverLogin||!roomName||extra.length||confirmation!==undefined&&confirmation!=='--confirm'||! /^[A-Za-z0-9._:-]{1,120}$/.test(scrimId)||scrimId==='.'||scrimId==='..')throw Error('Usage: scrim:room SCRIM_ID SERVER_LOGIN "ROOM NAME" [--confirm]');
const base=new URL(process.env.TM_LEAGUE_API_BASE_URL??''),token=process.env.SCRIM_COORDINATOR_TOKEN?.trim()??'';
if(base.protocol!=='https:'||base.username||base.password||token.length<32)throw Error('Invalid coordinator configuration');
try{
 const response=await fetch(new URL('/v1/internal/scrim-intake/'+encodeURIComponent(scrimId)+'/manual-room',base),{method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({serverLogin,roomName,confirm:confirmation==='--confirm'})});
 if(!response.ok)throw Error('Room association unavailable');
 const r=await response.json();
 if(r.scrimId!==scrimId||r.serverLogin!==serverLogin||r.roomName!==roomName||!['preview','associated'].includes(r.status)||confirmation==='--confirm'&&r.status!=='associated'||r.authority!=='reported_only'||r.competitiveCreditConfirmed!==false||r.joinAuthorized!==false||r.automaticBindingAllowed!==false)throw Error('Unexpected acknowledgment');
 console.log(JSON.stringify(r,null,2));
}catch{console.error('Manual room association refused or unavailable; inspect current state before retry.');process.exitCode=1;}
