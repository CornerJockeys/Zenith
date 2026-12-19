const key=x=>typeof x==="string"&&/^[A-Za-z0-9._:-]{1,120}$/.test(x);
export async function cancelFrozenScrimPlan(db,{leagueId,scrimId,seasonId,queueKey,policy},{now=Math.floor(Date.now()/1000)}={}){
 if(![leagueId,scrimId,seasonId,queueKey].every(key)||policy!=="development")throw Error("invalid_scrim_plan_cancellation");
 const lookup=()=>db.prepare("SELECT season_id,queue_key,policy FROM scrim_plan_cancellations WHERE league_id=? AND scrim_id=?").bind(leagueId,scrimId).first();
 const compare=row=>{if(!row||row.season_id!==seasonId||row.queue_key!==queueKey||row.policy!==policy)throw Error("scrim_plan_cancellation_conflict");return {scrimId,status:"cancelled"};};
 const old=await lookup();if(old)return compare(old);
 try{await db.prepare("INSERT INTO scrim_plan_cancellations(league_id,scrim_id,season_id,queue_key,policy,cancelled_at) VALUES(?,?,?,?,?,?)").bind(leagueId,scrimId,seasonId,queueKey,policy,now).run();}
 catch(e){const concurrent=await lookup();if(concurrent)return compare(concurrent);if(String(e?.message??"").includes("scrim_plan_cancellation_conflict"))throw Error("scrim_plan_cancellation_conflict");throw e;}
 return compare(await lookup());
}
