import {readScrimParticipantContext} from "./scrim-participant-context.js";
export async function readActivityScrimContext(db,a){
 const c=await readScrimParticipantContext(db,a);
 const room=c.roomContextState==="reported_room_only"&&c.expectedRoom?{name:c.expectedRoom.roomName,status:c.expectedRoom.status}:null;
 return {schema:"zenith.activity-scrim-context.v1",sessionId:c.sessionId,status:c.status,activationState:c.activationState,side:c.side,maps:c.maps.map(m=>({order:m.order,key:m.key})),roomContextState:c.roomContextState,reportedRoom:room,joinAuthorized:false,competitiveCreditConfirmed:false};
}
export async function readActivityScrimReceipts(db,a){
 const first=await readScrimParticipantContext(db,a);
 const read=async()=> (await db.prepare(`SELECT r.receipt_id,r.received_at FROM scrim_recording_receipts r JOIN player_records p ON p.league_id=r.league_id AND p.tmid_number=r.tmid_number WHERE r.league_id=? AND r.scrim_id=? AND r.tmid_number=? AND p.discord_user_id=? ORDER BY r.received_at DESC,r.receipt_id DESC LIMIT 11`).bind(a.leagueId,a.scrimId,a.tmidNumber,a.discordUserId).all()).results??[];
 const rows=await read();
 if(JSON.stringify(first)!==JSON.stringify(await readScrimParticipantContext(db,a))||JSON.stringify(rows)!==JSON.stringify(await read()))throw Error("scrim_context_changed");
 if(rows.some(r=>!/^[a-f0-9]{64}$/.test(r.receipt_id)||!Number.isSafeInteger(r.received_at)||r.received_at<1))throw Error("scrim_context_changed");
 return {schema:"zenith.activity-scrim-receipts.v1",sessionId:a.scrimId,truncated:rows.length>10,receipts:rows.slice(0,10).map(r=>({receiptId:r.receipt_id,receivedAt:r.received_at}))};
}
