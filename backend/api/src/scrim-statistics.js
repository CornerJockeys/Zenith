const key=x=>typeof x==="string"&&/^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(x);
const fail=x=>{throw Error(x)};
export async function readScrimStatistics(db,{leagueId,seasonId,policy="competitive",window="season",queueKey=null,tmidNumber=null},{now=Math.floor(Date.now()/1000)}={}){
 if(!key(leagueId)||!key(seasonId)||!["competitive","casual"].includes(policy)||!["7d","30d","season"].includes(window)||queueKey!==null&&!key(queueKey)||tmidNumber!==null&&(!Number.isSafeInteger(tmidNumber)||tmidNumber<1))fail("invalid_statistics_scope");
 if(!await db.prepare("SELECT 1 AS ok FROM seasons WHERE league_id=? AND season_id=? AND status IN('registration','active','closed','archived')").bind(leagueId,seasonId).first())fail("statistics_scope_unavailable");
 const since=window==="season"?0:Math.max(0,now-(window==="7d"?7:30)*86400);
 // Coverage, summary and history share a SQL snapshot. No evidence access on viewer requests.
 const rows=(await db.prepare(`WITH scoped AS (
 SELECT s.*,c.players_json FROM current_scrim_statistics_sources s LEFT JOIN scrim_statistics_cache c
 ON c.league_id=s.league_id AND c.scrim_id=s.scrim_id AND c.result_sha256=s.result_sha256 AND c.evidence_revision=s.evidence_revision AND c.review_revision=s.review_revision
 WHERE s.league_id=? AND s.season_id=? AND s.policy=? AND s.closed_at>=? AND s.closed_at<=? AND (? IS NULL OR s.queue_key=?)
 ), coverage AS (SELECT count(*) AS reviewed,count(players_json) AS cached FROM scoped),
 entries AS (
 SELECT s.scrim_id,s.queue_key,s.closed_at,json_extract(p.value,'$.tmidNumber') AS tmidNumber,
 json_extract(p.value,'$.displayName') AS displayName,json_extract(p.value,'$.points') AS points,
 json_extract(p.value,'$.finishes') AS finishes,json_extract(p.value,'$.dnfs') AS dnfs,
 json_extract(p.value,'$.maps') AS maps,json_extract(p.value,'$.outcome') AS outcome
 FROM scoped s JOIN json_each(s.players_json) p WHERE (? IS NULL OR json_extract(p.value,'$.tmidNumber')=?)
 ), totals AS (
 SELECT tmidNumber,count(*) AS scrims,sum(points) AS points,sum(finishes) AS finishes,sum(dnfs) AS dnfs,sum(maps) AS maps,
 sum(outcome='win') AS wins,sum(outcome='loss') AS losses,sum(outcome='draw') AS draws
 FROM entries GROUP BY tmidNumber ORDER BY tmidNumber LIMIT 501
 )
 SELECT coverage.*,totals.*,
 CASE WHEN ? IS NULL THEN '[]' ELSE (SELECT json_group_array(json_object('queueKey',queue_key,'closedAt',closed_at,'points',points,'finishes',finishes,'dnfs',dnfs,'maps',maps,'outcome',outcome))
 FROM (SELECT * FROM entries WHERE tmidNumber=totals.tmidNumber ORDER BY closed_at DESC,scrim_id DESC LIMIT 51)) END AS history_json,
 (SELECT displayName FROM entries e WHERE e.tmidNumber=totals.tmidNumber ORDER BY closed_at DESC,scrim_id DESC LIMIT 1) AS displayName
 FROM coverage LEFT JOIN totals ON 1=1`).bind(leagueId,seasonId,policy,since,now,queueKey,queueKey,tmidNumber,tmidNumber,tmidNumber).all()).results??[];
 const reviewed=Number(rows[0]?.reviewed??0),cached=Number(rows[0]?.cached??0);
 const base={schema:"zenith.scrim-statistics.v1",seasonId,policy,window,queueKey,asOf:now,reviewed,cached,divisionClassification:"not_recorded",scoringVerified:false,competitiveCreditAllowed:false};
 if(cached!==reviewed)return {...base,status:"awaiting_refresh",players:[],history:[]};
 const players=rows.filter(r=>r.tmidNumber!==null).map(({reviewed:_,cached:__,history_json:___,...r})=>({...r,pointsPerRound:r.finishes+r.dnfs?r.points/(r.finishes+r.dnfs):null,finishFraction:r.finishes+r.dnfs?r.finishes/(r.finishes+r.dnfs):null,winFraction:r.scrims?r.wins/r.scrims:null}));
 if(players.length>500)return {...base,status:"scope_too_large",players:[],history:[]};
 const recent=tmidNumber===null?[]:JSON.parse(rows[0]?.history_json??"[]");
 return {...base,status:"ready",players,history:recent.slice(0,50),historyTruncated:recent.length>50};
}
