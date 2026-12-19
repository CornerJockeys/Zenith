// Private R2 evidence storage. Only authenticated intake adapters call this.
export const MAX_REPLAY_BYTES = 5 * 1024 * 1024;
const segment = value => {
  const s = String(value ?? "");
  if (!s || s.length > 200 || s === "." || s === "..") throw new TypeError("invalid_archive_identity");
  return encodeURIComponent(s);
};

export function rawReplayKey({leagueId, seasonId, sessionType, sessionId, receiptId}) {
  if (!["MATCH", "SCRIM"].includes(sessionType)) throw new TypeError("invalid_session_type");
  return ["leagues",segment(leagueId),"seasons",segment(seasonId),
    sessionType === "MATCH" ? "matches" : "scrims",segment(sessionId),"raw",
    segment(receiptId)+".json"].join("/");
}

export async function archiveRawMatchReceipt(db, bucket, {leagueId, matchId, submissionId, bytes}) {
  if (!db || !bucket) throw new Error("replay_archive_unavailable");
  if (!(bytes instanceof ArrayBuffer) || bytes.byteLength === 0 || bytes.byteLength > MAX_REPLAY_BYTES)
    throw new Error("invalid_replay_size");
  // Derive season and match scope from the already-authorized receipt, not a client claim.
  const row = await db.prepare(`SELECT s.raw_object_key,s.raw_byte_length,s.content_sha256,s.raw_archived_at,m.season_id
    FROM match_replay_submissions s JOIN matches m ON m.league_id=s.league_id AND m.match_id=s.match_id
    WHERE s.league_id=? AND s.match_id=? AND s.submission_id=?`).bind(leagueId,matchId,submissionId).first();
  if (!row) throw new Error("submission_receipt_not_found");
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
    b=>b.toString(16).padStart(2,"0")).join("");
  const key = rawReplayKey({leagueId,seasonId:row.season_id,sessionType:"MATCH",sessionId:matchId,receiptId:submissionId});
  if ((row.raw_object_key && row.raw_object_key !== key) ||
      (row.content_sha256 && row.content_sha256 !== sha256) ||
      (row.raw_byte_length != null && Number(row.raw_byte_length) !== bytes.byteLength))
    throw new Error("receipt_evidence_conflict");
  // Conditional creation keeps the original bytes immutable even on concurrent retries.
  // Each receipt gets its own object, regardless of content hash.
  let object = await bucket.head(key);
  if (!object) {
    object = await bucket.put(key,bytes,{onlyIf:new Headers({"If-None-Match":"*"}),
      httpMetadata:{contentType:"application/json"},
      customMetadata:{sha256,receiptId:submissionId}});
    if (!object) object = await bucket.head(key);
  }
  if (!object || object.size !== bytes.byteLength || object.customMetadata?.sha256 !== sha256 ||
      object.customMetadata?.receiptId !== submissionId) throw new Error("archive_evidence_conflict");
  // Verify the stored body, not merely client-supplied metadata or HEAD.
  const stored=await bucket.get(key);
  if(!stored||stored.size!==bytes.byteLength||stored.customMetadata?.receiptId!==submissionId||stored.customMetadata?.sha256!==sha256)throw Error("archive_evidence_conflict");
  const storedBytes=await stored.arrayBuffer();
  const storedHash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",storedBytes)),b=>b.toString(16).padStart(2,"0")).join("");
  if(storedBytes.byteLength!==bytes.byteLength||storedHash!==sha256)throw Error("archive_evidence_conflict");
  if (!row.raw_object_key||row.raw_archived_at==null) {
    const written = await db.prepare(`UPDATE match_replay_submissions
      SET raw_object_key=?,raw_byte_length=?,content_sha256=?,updated_at=?,raw_archived_at=COALESCE(raw_archived_at,unixepoch())
      WHERE league_id=? AND match_id=? AND submission_id=? AND (raw_object_key IS NULL OR raw_object_key=?)
        AND (content_sha256 IS NULL OR content_sha256=?) AND (raw_object_key IS NULL OR raw_archived_at IS NULL)`)
      .bind(key,bytes.byteLength,sha256,Math.floor(Date.now()/1000),leagueId,matchId,submissionId,key,sha256).run();
    if (Number(written.meta?.changes ?? 0) !== 1) {
      const current = await db.prepare(`SELECT raw_object_key,raw_byte_length,content_sha256,raw_archived_at FROM match_replay_submissions
        WHERE league_id=? AND match_id=? AND submission_id=?`).bind(leagueId,matchId,submissionId).first();
      if (current?.raw_object_key !== key || current?.content_sha256 !== sha256 ||
          Number(current?.raw_byte_length) !== bytes.byteLength||current?.raw_archived_at==null) throw new Error("archive_receipt_update_failed");
    }
  }
  return {key,sha256,byteLength:bytes.byteLength};
}

/** Recover a previously authorized receipt, including an interrupted pointer write.
 * Internal callers only; no client-provided object key is accepted.
 */
export async function recoverRawMatchReceipt(db,bucket,{leagueId,matchId,submissionId}) {
  if(!db||!bucket)throw new Error("replay_archive_unavailable");
  const row=await db.prepare(`SELECT s.raw_object_key,s.content_sha256,s.raw_byte_length,m.season_id
    FROM match_replay_submissions s JOIN matches m ON m.league_id=s.league_id AND m.match_id=s.match_id
    WHERE s.league_id=? AND s.match_id=? AND s.submission_id=?`).bind(leagueId,matchId,submissionId).first();
  if(!row)throw new Error("submission_receipt_not_found");
  const key=rawReplayKey({leagueId,seasonId:row.season_id,sessionType:"MATCH",sessionId:matchId,receiptId:submissionId});
  if(row.raw_object_key&&row.raw_object_key!==key)throw new Error("receipt_evidence_conflict");
  const object=await bucket.get(key);
  if(!object){
    if(row.raw_object_key)throw new Error("archived_object_missing");
    return null;
  }
  if(!Number.isSafeInteger(object.size)||object.size<=0||object.size>MAX_REPLAY_BYTES||
    object.customMetadata?.receiptId!==submissionId)throw new Error("archive_evidence_conflict");
  const bytes=await object.arrayBuffer();
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");
  if(bytes.byteLength!==object.size||object.customMetadata?.sha256!==hash||
    (row.content_sha256&&row.content_sha256!==hash))throw new Error("archive_evidence_conflict");
  const archived=await archiveRawMatchReceipt(db,bucket,{leagueId,matchId,submissionId,bytes});
  return {...archived,bytes};
}
