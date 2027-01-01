import type { ScrimParticipantContext } from '../integrations/scrim-coordinator-client.js';
const safe=(v:unknown)=>typeof v==='string'?v.replace(/[^a-zA-Z0-9 ._:-]/g,'?').slice(0,120):'Unknown';
export function formatScrimContext(v:ScrimParticipantContext):string{
 const lines=['**Your scrim context**', 'Session: '+safe(v.sessionId),'Backend: '+safe(v.status)];
 lines.push(v.activationState==='activation_confirmed'?'Coordinator activation recorded (not in-game start).':'Activation not confirmed.');
 if(v.side)lines.push(v.sidePolicyVersion==='ffa-slot-order-v1'?'Frozen player slot: '+v.side+' (not a team).':'Frozen side: '+v.side+' (not native team color).');
 if(v.maps.length)lines.push('Frozen map order: '+v.maps.map(m=>safe(m.key)).join(' → '));
 if(v.roomContextState==='manual_room_unreported')lines.push('No room assignment reported yet. Check again or contact staff before starting.');
 else if(v.roomContextState==='reported_room_stale')lines.push('Room assignment is stale or uncertain.');
 else {
  lines.push('Assigned room: '+safe(v.expectedRoom?.roomName)+' · '+safe(v.expectedRoom?.status)+' (operator-managed).');
  if(v.expectedRoom?.serverLogin)lines.push('Server login: '+safe(v.expectedRoom.serverLogin));
 }
 if(v.participants?.length){
  for(const side of ['A','B','C','D']){
   const players=v.participants.filter(p=>p.side===side);
   if(players.length)lines.push((v.sidePolicyVersion==='ffa-slot-order-v1'?'Slot ':'Side ')+side+': '+players.map(p=>safe(p.name)+' (TM'+p.tmidNumber+')').join(', '));
  }
 }
 lines.push('No join authorization or competitive credit is granted by this view.');
 const text=lines.join('\n');return text.length<=1900?text:text.slice(0,1850)+'\n… Context display truncated.';
}

