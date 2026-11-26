import {resolveMatchVerificationSnapshot} from "./match-verification-config.js";
import {getLatestMatchVerificationSnapshot} from "./match-verification-snapshots.js";
const fail=code=>{throw Error(code)};
const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(value)))),x=>x.toString(16).padStart(2,"0")).join("");
async function requireAdmin(db,leagueId,actor){
 if(!Number.isSafeInteger(actor)||actor<1||!await db.prepare("SELECT 1 AS allowed FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actor).first())fail("league_admin_required");
}
async function state(db,leagueId,matchId){
 const row=await db.prepare(`SELECT m.status,m.verification_input_revision,m.scheduled_start_at,
 COALESCE((SELECT generation FROM verification_config_generations g WHERE g.league_id=m.league_id),0) AS generation,
 COALESCE((SELECT MAX(version) FROM match_verification_snapshots s WHERE s.league_id=m.league_id AND s.match_id=m.match_id),0) AS version,
 EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id) AS published
 FROM matches m WHERE m.league_id=? AND m.match_id=?`).bind(leagueId,matchId).first();
 if(!row)fail("match_not_found");return row;
}
export async function previewVerificationSnapshot(db,{leagueId,matchId,actorTmidNumber}){
 await requireAdmin(db,leagueId,actorTmidNumber);
 const before=await state(db,leagueId,matchId);
 const snapshot=await resolveMatchVerificationSnapshot(db,leagueId,matchId);
 const after=await state(db,leagueId,matchId);
 if(JSON.stringify(before)!==JSON.stringify(after))fail("verification_inputs_changed");
 const blockers=[...(snapshot.resolution.unresolved??[])];
 if(before.published||!["scheduled","played"].includes(before.status))blockers.push("match_not_snapshot_lockable");
 const historical=before.scheduled_start_at!=null&&Number(before.scheduled_start_at)<=Math.floor(Date.now()/1000);
 // Current database settings do not prove historical rules; require explicit attestation.
 const candidate={...snapshot,resolution:{...snapshot.resolution,source:"staff_reviewed_current_d1",historicalSnapshot:false}};
 const preview={candidate,expectedVersion:Number(before.version),sourceGeneration:Number(before.generation),inputRevision:Number(before.verification_input_revision),blockers};
 return {...preview,requiresHistoricalAttestation:historical,ready:blockers.length===0,previewHash:await hash(preview),lockedSnapshot:await getLatestMatchVerificationSnapshot(db,leagueId,matchId)};
}
export async function confirmVerificationSnapshot(db,{leagueId,matchId,actorTmidNumber,input}){
 if(input?.confirm!==true||typeof input.reason!=="string"||!input.reason.trim()||input.reason.trim().length>500||typeof input.previewHash!=="string"||!Number.isSafeInteger(input.expectedVersion))fail("invalid_snapshot_confirmation");
 const p=await previewVerificationSnapshot(db,{leagueId,matchId,actorTmidNumber});
 if(!p.ready)fail("snapshot_requirements_unresolved");
 if(p.previewHash!==input.previewHash||p.expectedVersion!==input.expectedVersion)fail("verification_inputs_changed");
 if(p.requiresHistoricalAttestation&&input.attestHistorical!==true)fail("historical_attestation_required");
 const snapshot={...p.candidate,resolution:{...p.candidate.resolution,staffAttestedHistorical:p.requiresHistoricalAttestation}};
 delete snapshot.version;
 const id=crypto.randomUUID(),version=p.expectedVersion+1,now=Math.floor(Date.now()/1000);
 const writes=await db.batch([
 db.prepare(`INSERT INTO match_verification_snapshots(snapshot_id,league_id,match_id,version,snapshot_json,created_at,created_by_tmid_number)
 SELECT ?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM matches m WHERE m.league_id=? AND m.match_id=? AND m.verification_input_revision=? AND m.status IN('scheduled','played') AND NOT EXISTS(SELECT 1 FROM match_publications p WHERE p.league_id=m.league_id AND p.match_id=m.match_id))
 AND COALESCE((SELECT generation FROM verification_config_generations WHERE league_id=?),0)=?
 AND COALESCE((SELECT MAX(version) FROM match_verification_snapshots WHERE league_id=? AND match_id=?),0)=?
 AND EXISTS(SELECT 1 FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active')`)
 .bind(id,leagueId,matchId,version,JSON.stringify(snapshot),now,actorTmidNumber,leagueId,matchId,p.inputRevision,leagueId,p.sourceGeneration,leagueId,matchId,p.expectedVersion,leagueId,actorTmidNumber),
 db.prepare(`INSERT INTO verification_snapshot_actions(snapshot_id,league_id,match_id,actor_tmid_number,reason,source_generation,input_revision,preview_hash,created_at)
 SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM match_verification_snapshots WHERE snapshot_id=?)`).bind(id,leagueId,matchId,actorTmidNumber,input.reason.trim(),p.sourceGeneration,p.inputRevision,p.previewHash,now,id)
 ]);
 if(Number(writes[0]?.meta?.changes??0)!==1)fail("verification_inputs_changed");
 return {snapshotId:id,version:String(version),status:"locked"};
}
