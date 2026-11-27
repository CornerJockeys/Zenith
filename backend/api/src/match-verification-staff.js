const fail=code=>{throw Error(code)};
const actions=new Set(["claim","release","waiting","escalate","resolve","reopen"]);
export async function readVerificationStaffCase(db,leagueId,matchId){
 const row=await db.prepare("SELECT c.case_id,c.revision,c.input_revision,c.status AS verdict,c.staff_inbox_item_id,i.status AS inbox_status,i.claimed_by_tmid_number,i.resolution_note,i.waiting_reason,m.verification_input_revision AS current_input_revision,p.publication_id,r.replacement_id AS active_replacement_id,r.revision AS result_revision,EXISTS(SELECT 1 FROM current_competition_correction_holds h WHERE h.league_id=m.league_id AND h.target_kind='match' AND h.target_id=m.match_id) AS correction_held FROM match_verification_cases c JOIN matches m ON m.league_id=c.league_id AND m.match_id=c.match_id LEFT JOIN staff_inbox_items i ON i.item_id=c.staff_inbox_item_id LEFT JOIN match_publications p ON p.league_id=c.league_id AND p.match_id=c.match_id LEFT JOIN current_match_result_replacements r ON r.league_id=c.league_id AND r.match_id=c.match_id WHERE c.league_id=? AND c.match_id=?").bind(leagueId,matchId).first();
 if(!row)return null;
 const history=await db.prepare("SELECT action_id,case_revision,input_revision,action,actor_tmid_number,note,recorded_at,before_status,after_status FROM match_verification_staff_actions WHERE league_id=? AND match_id=? ORDER BY action_id DESC LIMIT 100").bind(leagueId,matchId).all();
 return {...row,latestActionId:Number(history.results?.[0]?.action_id??0),history:history.results??[]};
}
export async function actOnVerificationCase(db,{leagueId,matchId,actorTmidNumber,input}){
 const action=input?.action,note=typeof input?.note==="string"?input.note.trim():"";
 if(input?.confirm!==true||!actions.has(action)||!note||note.length>500||
 !Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<1||!Number.isSafeInteger(input.expectedInputRevision)||input.expectedInputRevision<0||
 !Number.isSafeInteger(input.expectedActionId)||input.expectedActionId<0)fail("invalid_staff_case_action");
 if(!Number.isSafeInteger(actorTmidNumber)||actorTmidNumber<1||!await db.prepare("SELECT 1 AS allowed FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active'").bind(leagueId,actorTmidNumber).first())fail("league_admin_required");
 const c=await readVerificationStaffCase(db,leagueId,matchId);
 if(!c?.staff_inbox_item_id||!c.inbox_status)fail("verification_staff_case_missing");
 if(c.revision!==input.expectedRevision||c.input_revision!==input.expectedInputRevision||c.current_input_revision!==c.input_revision||c.latestActionId!==input.expectedActionId)fail("verification_staff_case_changed");
 const before=c.inbox_status;
 if((before==="resolved")!==(action==="reopen"))fail("invalid_staff_case_transition");
 if(action==="claim"&&c.claimed_by_tmid_number!=null&&c.claimed_by_tmid_number!==actorTmidNumber)fail("verification_case_already_claimed");
 if(action==="release"&&c.claimed_by_tmid_number!==actorTmidNumber)fail("verification_case_not_owned");
 if(["waiting","resolve","escalate"].includes(action)&&c.claimed_by_tmid_number!==actorTmidNumber)fail("verification_case_not_owned");
 const after={claim:"claimed",release:"open",waiting:"waiting",escalate:"escalated",resolve:"resolved",reopen:"open"}[action],now=Math.floor(Date.now()/1000);
 const owner=["release","reopen"].includes(action)?null:actorTmidNumber;
 const guard="EXISTS(SELECT 1 FROM match_verification_cases c JOIN matches m ON m.league_id=c.league_id AND m.match_id=c.match_id JOIN staff_inbox_items i ON i.item_id=c.staff_inbox_item_id WHERE c.case_id=? AND c.league_id=? AND c.match_id=? AND c.revision=? AND c.input_revision=? AND m.verification_input_revision=c.input_revision AND i.status=? AND i.claimed_by_tmid_number IS ?) AND COALESCE((SELECT MAX(action_id) FROM match_verification_staff_actions WHERE league_id=? AND match_id=?),0)=? AND EXISTS(SELECT 1 FROM league_admins WHERE league_id=? AND tmid_number=? AND status='active')";
 const written=await db.batch([
 db.prepare("INSERT INTO match_verification_staff_actions(league_id,match_id,case_id,case_revision,input_revision,action,actor_tmid_number,note,recorded_at,before_status,after_status) SELECT ?,?,?,?,?,?,?,?,?,?,? WHERE "+guard)
 .bind(leagueId,matchId,c.case_id,c.revision,c.input_revision,action,actorTmidNumber,note,now,before,after,c.case_id,leagueId,matchId,c.revision,c.input_revision,before,c.claimed_by_tmid_number,leagueId,matchId,c.latestActionId,leagueId,actorTmidNumber),
 db.prepare("UPDATE staff_inbox_items SET status=?,claimed_by_tmid_number=?,claimed_at=?,waiting_reason=?,resolution_note=?,resolved_by_tmid_number=?,resolved_at=?,updated_at=? WHERE league_id=? AND item_id=? AND changes()=1")
 .bind(after,owner,owner==null?null:now,["waiting","escalate"].includes(action)?note:null,action==="resolve"?note:null,action==="resolve"?actorTmidNumber:null,action==="resolve"?now:null,now,leagueId,c.staff_inbox_item_id)
 ]);
 if(Number(written[0]?.meta?.changes??0)!==1||Number(written[1]?.meta?.changes??0)!==1)fail("verification_staff_case_changed");
 return readVerificationStaffCase(db,leagueId,matchId);
}
export async function hasCurrentStaffResolution(db,leagueId,matchId,revision,inputRevision){
 const row=await db.prepare("SELECT 1 AS allowed FROM match_verification_cases c JOIN staff_inbox_items i ON i.item_id=c.staff_inbox_item_id JOIN match_verification_staff_actions a ON a.action_id=(SELECT MAX(x.action_id) FROM match_verification_staff_actions x WHERE x.league_id=c.league_id AND x.match_id=c.match_id) WHERE c.league_id=? AND c.match_id=? AND c.revision=? AND c.input_revision=? AND i.status='resolved' AND a.action='resolve' AND a.case_revision=c.revision AND a.input_revision=c.input_revision").bind(leagueId,matchId,revision,inputRevision).first();
 return !!row;
}
