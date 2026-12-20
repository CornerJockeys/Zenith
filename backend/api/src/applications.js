import { applicationAgeEligibility, captureRegistrationExport } from "./registration-sheet-export.js";
import { resolveTmioProfile } from "./player-records.js";
import { getApplicationQuestions } from "./league-config.js";
import { getPlayerIdentityByDiscord } from "./player-identity.js";
import { checkCommunityMembership, syncRegisteredRole } from "./discord-role-sync.js";

const MINIMUM_ELIGIBLE_AGE = 16;
const MAX_ANSWER_LENGTH = 4000;

function jsonNoStore(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function jsonError(error, status = 500, extra = {}) {
  return jsonNoStore({ status: "error", error, ...extra }, status);
}

async function readJsonBody(request) {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false, response: jsonError("invalid_json", 400) };
  }
}

function normalizeAge(value) {
  const age = Number(value);
  return Number.isInteger(age) && age >= 0 && age <= 120 ? age : null;
}

function publicApplication(row) {
  if (!row) return null;

  const underageDecision =
    row.status === "declined" &&
    row.eligibility_hold_until != null;

  return {
    applicationId: String(row.application_id),
    seasonId: row.season_id ?? null,
    status: String(row.status),
    submittedAt: row.submitted_at == null ? null : Number(row.submitted_at),
    reviewedAt: row.reviewed_at == null ? null : Number(row.reviewed_at),
    updatedAt: Number(row.updated_at),
    acceptedTmid:
      row.accepted_tmid_number == null
        ? null
        : `TM${Number(row.accepted_tmid_number)}`,
    ...(underageDecision
      ? {
          decision: "eligibility_requirements_not_met",
          reapplyAfter: Number(row.eligibility_hold_until),
        }
      : {}),
  };
}

function draftApplication(row) {
  if (!row) return null;

  let answers = {};
  let questionSchema = [];
  try {
    answers = row.answers_json ? JSON.parse(row.answers_json) : {};
  } catch {
    answers = {};
  }
  try {
    questionSchema = row.question_schema_json
      ? JSON.parse(row.question_schema_json)
      : [];
  } catch {
    questionSchema = [];
  }

  return {
    ...publicApplication(row),
    age: row.age_years == null ? null : Number(row.age_years),
    tmioLink: String(row.tmio_link ?? ""),
    tmName: String(row.tm_name ?? ""),
    answers,
    questionSchema,
  };
}

function validateAnswers(questions, rawAnswers, enforceRequired = true) {
  const answers =
    rawAnswers && typeof rawAnswers === "object" && !Array.isArray(rawAnswers)
      ? rawAnswers
      : {};

  const normalized = {};
  for (const question of questions.filter((item) => item.enabled)) {
    const value = answers[question.questionKey];

    if (question.inputType === "yes_no") {
      if (enforceRequired && question.required && typeof value !== "boolean") {
        return {
          ok: false,
          error: "required_application_answer_missing",
          questionKey: question.questionKey,
        };
      }
      if (typeof value === "boolean") normalized[question.questionKey] = value;
      continue;
    }

    if (question.inputType === "number") {
      if (value == null || value === "") {
        if (enforceRequired && question.required) {
          return {
            ok: false,
            error: "required_application_answer_missing",
            questionKey: question.questionKey,
          };
        }
        continue;
      }

      const number = Number(value);
      if (!Number.isFinite(number)) {
        return {
          ok: false,
          error: "invalid_application_answer",
          questionKey: question.questionKey,
        };
      }
      normalized[question.questionKey] = number;
      continue;
    }

    const text = String(value ?? "").trim();
    if (enforceRequired && question.required && !text) {
      return {
        ok: false,
        error: "required_application_answer_missing",
        questionKey: question.questionKey,
      };
    }
    if (text.length > MAX_ANSWER_LENGTH) {
      return {
        ok: false,
        error: "application_answer_too_long",
        questionKey: question.questionKey,
      };
    }
    if (text) normalized[question.questionKey] = text;
  }

  return { ok: true, answers: normalized };
}

async function getLatestApplication(db, leagueId, discordUserId, seasonId = null) {
  return db
    .prepare(
      `SELECT *
       FROM applications
       WHERE league_id = ? AND discord_user_id = ? AND season_id IS ?
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .bind(leagueId, discordUserId, seasonId)
    .first();
}

async function getOpenApplication(db, leagueId, discordUserId, seasonId = null) {
  return db
    .prepare(
      `SELECT *
       FROM applications
       WHERE league_id = ?
         AND discord_user_id = ?
         AND season_id IS ?
         AND status IN ('draft', 'submitted', 'under_review', 'changes_requested')
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .bind(leagueId, discordUserId, seasonId)
    .first();
}

function applicationDelaySeconds() {
  const roll = Math.random();
  if (roll < 0.75) return 15 * 60 + Math.floor(Math.random() * (15 * 60 + 1));
  if (roll < 0.95) return 30 * 60 + Math.floor(Math.random() * (15 * 60 + 1));
  return 45 * 60 + Math.floor(Math.random() * (15 * 60 + 1));
}

function estimateEligibilityHoldUntil(age, now) {
  const months = Math.max(0, 6 + Math.max(0, 15 - age) * 12);
  const secondsPerMonth = Math.round(30.4375 * 24 * 60 * 60);
  return now + months * secondsPerMonth;
}

async function createInboxItem(db, leagueId, applicationId, discordName, tmName, now) {
  const applicantName = String(discordName ?? "").trim().slice(0, 100) || String(tmName ?? "").trim().slice(0, 100) || "Applicant";
  const trackmaniaName = String(tmName ?? "").trim().slice(0, 100);
  await db
    .prepare(
      `INSERT INTO staff_inbox_items (
        item_id, league_id, category, owner_department, minimum_position,
        urgency, status, entity_type, entity_id, title, summary,
        created_at, updated_at
      ) VALUES (?, ?, 'applications', 'administration', 'member',
                'normal', 'open', 'application', ?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET
        status = 'open',
        claimed_by_tmid_number = NULL,
        claimed_at = NULL,
        waiting_reason = NULL,
        resolution_note = NULL,
        resolved_by_tmid_number = NULL,
        resolved_at = NULL,
        summary = excluded.summary,
        updated_at = excluded.updated_at`,
    )
    .bind(
      `application:${applicationId}`,
      leagueId,
      applicationId,
      `Application: ${applicantName}`,
      `Zenith admission application from ${applicantName}${trackmaniaName ? ` (Trackmania: ${trackmaniaName})` : ""}.`,
      now,
      now,
    )
    .run();
}

// Competitive registration is authoritative; historical application approval is evidence.
async function registrationForDiscord(db, leagueId, discordUserId, seasonId) {
  if (seasonId == null) return null;
  return db.prepare(
    `SELECT sr.status, sr.tmid_number, sr.registered_at, sr.withdrawn_at,
       EXISTS(SELECT 1 FROM season_roster_memberships m
         WHERE m.league_id=sr.league_id AND m.season_id=sr.season_id
           AND m.tmid_number=sr.tmid_number AND m.status='active'
           AND (m.left_at IS NULL OR m.left_at>?)) AS signed
       FROM season_registrations sr JOIN player_records p
         ON p.league_id=sr.league_id AND p.tmid_number=sr.tmid_number
       WHERE sr.league_id=? AND sr.season_id=? AND p.discord_user_id=?`
  ).bind(Math.floor(Date.now()/1000),leagueId,seasonId,discordUserId).first();
}
function publicRegistration(row) {
  return row ? { status: row.status, tmid: `TM${row.tmid_number}`, signed: Boolean(row.signed),
    registeredAt: row.registered_at, withdrawnAt: row.withdrawn_at ?? null } : null;
}
export async function getMyApplication(db, leagueId, discordUserId, seasonId = null) {
  const [row, questions, registration] = await Promise.all([
    getLatestApplication(db, leagueId, discordUserId, seasonId),
    getApplicationQuestions(db, leagueId),
    registrationForDiscord(db,leagueId,discordUserId,seasonId),
  ]);
  return jsonNoStore({
    application: row ? draftApplication(row) : null,
    registration: publicRegistration(registration),
    questions: questions.filter(question => question.enabled),
  });
}

export async function saveApplicationDraft(
  request,
  db,
  leagueId,
  discordUserId,
  discordName = "",
  seasonId = null,
) {
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const age = normalizeAge(body.value?.age);
  if (age == null) return jsonError("invalid_age", 400);

  const tmioLink = String(body.value?.tmioLink ?? "").trim();
  if (!tmioLink || tmioLink.length > 300) {
    return jsonError("invalid_tmio_link", 400);
  }

  const questions = await getApplicationQuestions(db, leagueId);
  const validation = validateAnswers(questions, body.value?.answers, false);
  if (!validation.ok) {
    return jsonError(validation.error, 400, {
      questionKey: validation.questionKey,
    });
  }

  const registration = await registrationForDiscord(db,leagueId,discordUserId,seasonId);
  if (registration?.status === "active") return jsonError("season_already_registered",409);
  const existing = await getOpenApplication(db, leagueId, discordUserId, seasonId);
  if (existing && !["draft", "changes_requested"].includes(String(existing.status))) {
    return jsonError("application_not_editable", 409, {
      application: publicApplication(existing),
    });
  }

  const now = Math.floor(Date.now() / 1000);
  const applicationId = existing?.application_id ?? crypto.randomUUID();
  const questionSchema = questions.filter((question) => question.enabled);

  if (existing) {
    await db
      .prepare(
        `UPDATE applications
         SET discord_name = ?,
             tmio_link = ?,
             age_years = ?,
             answers_json = ?,
             question_schema_json = ?,
             updated_at = ?
         WHERE application_id = ?`,
      )
      .bind(
        String(discordName ?? "").trim() || null,
        tmioLink,
        age,
        JSON.stringify(validation.answers),
        JSON.stringify(questionSchema),
        now,
        applicationId,
      )
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO applications (
          application_id, league_id, discord_user_id, discord_name, tmio_link, season_id,
          age_years, answers_json, question_schema_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
      )
      .bind(
        applicationId,
        leagueId,
        discordUserId,
        String(discordName ?? "").trim() || null,
        tmioLink,
        seasonId,
        age,
        JSON.stringify(validation.answers),
        JSON.stringify(questionSchema),
        now,
        now,
      )
      .run();
  }

  const saved = await getLatestApplication(db, leagueId, discordUserId, seasonId);
  return jsonNoStore({ status: "ok", application: draftApplication(saved) });
}

export async function submitApplication(
  request,
  db,
  leagueId,
  discordUserId,
  discordName = "",
  env = {},
  seasonId = null,
) {
  const saved = await saveApplicationDraft(
    request,
    db,
    leagueId,
    discordUserId,
    discordName,
    seasonId,
  );
  if (!saved.ok) return saved;

  const payload = await saved.clone().json();
  const applicationId = payload?.application?.applicationId;
  if (!applicationId) return jsonError("application_save_failed", 500);

  const row = await getOpenApplication(db, leagueId, discordUserId, seasonId);
  if (!row || String(row.application_id) !== String(applicationId)) {
    return jsonError("application_not_found", 404);
  }

  const questions = await getApplicationQuestions(db, leagueId);
  let storedAnswers = {};
  try {
    storedAnswers = row.answers_json ? JSON.parse(row.answers_json) : {};
  } catch {
    storedAnswers = {};
  }
  const strictValidation = validateAnswers(
    questions,
    storedAnswers,
    true,
  );
  if (!strictValidation.ok) {
    return jsonError(strictValidation.error, 400, {
      questionKey: strictValidation.questionKey,
    });
  }

  const tmio = await resolveTmioProfile(row.tmio_link, fetch, env);
  if (!tmio.ok) {
    return jsonError(tmio.error, tmio.status ?? 400);
  }

  await db
    .prepare(
      `UPDATE applications
       SET tmio_link = ?,
           tm_account_id = ?,
           tm_name = ?,
           updated_at = ?
       WHERE application_id = ?`,
    )
    .bind(
      tmio.profile.tmioLink,
      tmio.profile.accountId,
      tmio.profile.tmName,
      Math.floor(Date.now() / 1000),
      applicationId,
    )
    .run();

  const now = Math.floor(Date.now() / 1000);
  const age = Number(row.age_years);

  if (age < MINIMUM_ELIGIBLE_AGE) {
    const automaticDecisionAt = now + applicationDelaySeconds();
    const eligibilityHoldUntil = estimateEligibilityHoldUntil(age, now);

    await db
      .prepare(
        `UPDATE applications
         SET status = 'under_review',
             submitted_at = ?,
             eligibility_hold_until = ?,
             automatic_decision_at = ?,
             sensitive_purge_after = ?,
             updated_at = ?
         WHERE application_id = ?`,
      )
      .bind(
        now,
        eligibilityHoldUntil,
        automaticDecisionAt,
        automaticDecisionAt + 7 * 24 * 60 * 60,
        now,
        applicationId,
      )
      .run();
  } else {
    await db
      .prepare(
        `UPDATE applications
         SET status = 'submitted',
             submitted_at = ?,
             eligibility_hold_until = NULL,
             automatic_decision_at = NULL,
             sensitive_purge_after = NULL,
             updated_at = ?
         WHERE application_id = ?`,
      )
      .bind(now, now, applicationId)
      .run();

    await createInboxItem(
      db,
      leagueId,
      applicationId,
      row.discord_name,
      tmio.profile.tmName,
      now,
    );
  }

  const updated = await getLatestApplication(db, leagueId, discordUserId, seasonId);
  // Capture only the validated submitted revision. Never contact Sheets in this request.
  if (seasonId != null) try { await captureRegistrationExport(db, updated); }
  catch { console.warn("registration_export_capture_pending"); }
  return jsonNoStore({
    status: "ok",
    application: publicApplication(updated),
  });
}

export async function withdrawApplication(db, leagueId, discordUserId, seasonId = null, env = {}) {
  const registration = await registrationForDiscord(db,leagueId,discordUserId,seasonId);
  const now = Math.floor(Date.now()/1000);
  if (registration?.status === "active") {
    if (registration.signed) return jsonError("season_registration_rostered",409);
    const result = await db.prepare(
      `UPDATE season_registrations SET status='withdrawn', withdrawn_at=?, updated_at=?
       WHERE league_id=? AND season_id=? AND tmid_number=? AND status='active'
         AND NOT EXISTS(SELECT 1 FROM season_roster_memberships m
           WHERE m.league_id=season_registrations.league_id AND m.season_id=season_registrations.season_id
             AND m.tmid_number=season_registrations.tmid_number AND m.status='active'
             AND (m.left_at IS NULL OR m.left_at>?))`
    ).bind(now,now,leagueId,seasonId,registration.tmid_number,now).run();
    if(Number(result?.meta?.changes??0)!==1) return jsonError("season_registration_conflict",409);
    let roleSync;
    try { roleSync=await syncRegisteredRole(env,db,leagueId,Number(registration.tmid_number)); }
    catch { roleSync={failed:true,error:"registered_role_sync_unavailable"}; }
    return jsonNoStore({status:"ok",changed:true,roleSync,registration:publicRegistration(await registrationForDiscord(db,leagueId,discordUserId,seasonId))});
  }
  const row = await getOpenApplication(db,leagueId,discordUserId,seasonId);
  if (!row) return jsonNoStore({status:"ok",changed:false,application:null});
  const results = await db.batch([
    db.prepare(`UPDATE applications SET status='withdrawn',automatic_decision_at=NULL,updated_at=?
      WHERE application_id=? AND status=? AND updated_at=?`).bind(now,row.application_id,row.status,row.updated_at),
    db.prepare(`UPDATE staff_inbox_items SET status='resolved',resolution_note='Application withdrawn by applicant',
      resolved_at=?,updated_at=? WHERE league_id=? AND item_id=? AND status<>'resolved'
      AND EXISTS(SELECT 1 FROM applications WHERE application_id=? AND status='withdrawn')`)
      .bind(now,now,leagueId,`application:${row.application_id}`,row.application_id),
  ]);
  if(Number(results[0]?.meta?.changes??0)!==1)return jsonError("application_review_conflict",409);
  return jsonNoStore({status:"ok",changed:true,application:publicApplication(await getLatestApplication(db,leagueId,discordUserId,seasonId))});
}

export async function processAutomaticApplicationDecisions(env, leagueId) {
  const db = env?.OPS_CONTROL_DB;
  if (!db) return;

  const now = Math.floor(Date.now() / 1000);
  const due = await db
    .prepare(
      `SELECT application_id
       FROM applications
       WHERE league_id = ?
         AND status = 'under_review'
         AND automatic_decision_at IS NOT NULL
         AND automatic_decision_at <= ?
       LIMIT 100`,
    )
    .bind(leagueId, now)
    .all();

  for (const row of due?.results ?? []) {
    await db
      .prepare(
        `UPDATE applications
         SET status = 'declined',
             reviewed_at = ?,
             review_note = 'eligibility_requirements_not_met',
             automatic_decision_at = NULL,
             updated_at = ?
         WHERE application_id = ?
           AND status = 'under_review'`,
      )
      .bind(now, now, row.application_id)
      .run();
  }

  await db
    .prepare(
      `UPDATE applications
       SET age_years = NULL,
           answers_json = NULL,
           question_schema_json = NULL,
           updated_at = ?
       WHERE league_id = ?
         AND sensitive_purge_after IS NOT NULL
         AND sensitive_purge_after <= ?
         AND status IN ('declined', 'withdrawn')`,
    )
    .bind(now, leagueId, now)
    .run();
}

async function getApplicationById(db, leagueId, applicationId) {
  return db
    .prepare(
      `SELECT *
       FROM applications
       WHERE league_id = ? AND application_id = ?`,
    )
    .bind(leagueId, applicationId)
    .first();
}

function reviewApplicationPayload(row) {
  if (!row) return null;

  let answers = {};
  let questionSchema = [];
  try {
    answers = row.answers_json ? JSON.parse(row.answers_json) : {};
  } catch {
    answers = {};
  }
  try {
    questionSchema = row.question_schema_json
      ? JSON.parse(row.question_schema_json)
      : [];
  } catch {
    questionSchema = [];
  }

  return {
    applicationId: String(row.application_id),
    seasonId: row.season_id ?? null,
    status: String(row.status),
    discordName: String(row.discord_name ?? "").trim() || String(row.tm_name ?? "").trim() || "Applicant",
    tmioLink: String(row.tmio_link ?? ""),
    tmName: String(row.tm_name ?? ""),
    ageEligibility: applicationAgeEligibility(row.age_years),
    answers,
    questionSchema,
    submittedAt: row.submitted_at == null ? null : Number(row.submitted_at),
    acceptedTmid:
      row.accepted_tmid_number == null
        ? null
        : `TM${Number(row.accepted_tmid_number)}`,
  };
}

async function resolveApplicationInbox(
  db,
  leagueId,
  applicationId,
  reviewerTmidNumber,
  note,
) {
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `UPDATE staff_inbox_items
       SET status = 'resolved',
           resolution_note = ?,
           resolved_by_tmid_number = ?,
           resolved_at = ?,
           updated_at = ?
       WHERE league_id = ?
         AND item_id = ?
         AND status <> 'resolved'`,
    )
    .bind(
      note,
      reviewerTmidNumber,
      now,
      now,
      leagueId,
      `application:${applicationId}`,
    )
    .run();
}

export async function getApplicationForReview(
  db,
  leagueId,
  applicationId,
) {
  const row = await getApplicationById(db, leagueId, applicationId);
  if (!row) return jsonError("application_not_found", 404);
  return jsonNoStore({ application: reviewApplicationPayload(row) });
}

export async function reviewApplication(
  request,
  env,
  db,
  leagueId,
  reviewerDiscordUserId,
  reviewerTmidNumber,
  applicationId,
) {
  const row = await getApplicationById(db, leagueId, applicationId);
  if (!row) return jsonError("application_not_found", 404);

  const status = String(row.status);
  if (!["submitted", "changes_requested"].includes(status)) {
    return jsonError("application_not_reviewable", 409, {
      application: publicApplication(row),
    });
  }

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const action = String(body.value?.action ?? "").trim().toLowerCase();
  const note = String(body.value?.note ?? "").trim();
  if (!["accept", "decline", "request_changes"].includes(action)) {
    return jsonError("invalid_application_review_action", 400);
  }
  if (action !== "accept" && (!note || note.length > 1000)) {
    return jsonError("application_review_note_required", 400);
  }
  if (action === "accept" && note.length > 1000) {
    return jsonError("application_review_note_too_long", 400);
  }

  const now = Math.floor(Date.now() / 1000);

  // Seasonal approval is one atomic database transition. Legacy admissions
  // retain their historical meaning and cannot activate a season.
  if (row.season_id != null && action === "accept") {
    if (status !== "submitted") return jsonError("registration_not_submitted", 409);
    const membership = await checkCommunityMembership(env, db, leagueId, String(row.discord_user_id));
    if (!membership.ok) return jsonError("membership_verification_unavailable", 503);
    if (!membership.member) return jsonError("community_member_role_required", 403);
    let result;
    try {
      // Use the returned row as the receipt, not D1's change count:
      // approval triggers also allocate identity, registration and audit rows.
      // Close the matching inbox item in the same transaction.
      result = await db.batch([
        db.prepare(
          `UPDATE applications SET status='accepted', reviewed_by_tmid_number=?,
            reviewed_at=?, review_note=?, updated_at=?
            WHERE league_id=? AND application_id=? AND status='submitted'
              AND updated_at=? AND tm_account_id=?
            RETURNING application_id`
        ).bind(reviewerTmidNumber, now, note || null, now, leagueId, applicationId,
          row.updated_at, row.tm_account_id),
        db.prepare(
          `UPDATE staff_inbox_items SET status='resolved',
            resolution_note='Season registration approved as TM'||(
              SELECT accepted_tmid_number FROM applications WHERE league_id=? AND application_id=?),
            resolved_by_tmid_number=?, resolved_at=?, updated_at=?
            WHERE league_id=? AND item_id=? AND category='applications'
              AND entity_type='application' AND entity_id=? AND status<>'resolved'
              AND EXISTS (SELECT 1 FROM applications a
                JOIN season_registrations r ON r.league_id=a.league_id
                  AND r.season_id=a.season_id AND r.tmid_number=a.accepted_tmid_number
                WHERE a.league_id=? AND a.application_id=? AND a.status='accepted'
                  AND a.reviewed_by_tmid_number=? AND a.reviewed_at=? AND r.status='active')`
        ).bind(leagueId, applicationId, reviewerTmidNumber, now, now, leagueId,
          `application:${applicationId}`, applicationId, leagueId, applicationId,
          reviewerTmidNumber, now),
      ]);
    } catch (error) {
      const message = String(error?.message ?? error);
      const reason = ["registration_not_submitted","registration_season_unavailable",
        "application_identity_conflict","registration_membership_banned"].find(code => message.includes(code));
      if (reason) return jsonError(reason, 409);
      throw error;
    }
    if (result?.[0]?.results?.length !== 1 ||
        result[0].results[0].application_id !== applicationId)
      return jsonError("application_review_conflict", 409);
    const updated = await getApplicationById(db, leagueId, applicationId);
    let roleSync;
    try { roleSync=await syncRegisteredRole(env,db,leagueId,Number(updated.accepted_tmid_number)); }
    catch { roleSync={failed:true,error:"registered_role_sync_unavailable"}; }
    return jsonNoStore({ status: "ok", application: reviewApplicationPayload(updated), roleSync });
  }

  if (action === "request_changes") {
    const changes = await db.batch([
      db
        .prepare(
          `UPDATE applications
           SET status = 'changes_requested',
               reviewed_by_tmid_number = ?,
               reviewed_at = ?,
               review_note = ?,
               updated_at = ?
           WHERE application_id = ? AND status = ? AND updated_at = ?`,
        )
        .bind(
          reviewerTmidNumber,
          now,
          note,
          now,
          applicationId,
          status,
          row.updated_at,
        ),
      db
        .prepare(
          `UPDATE staff_inbox_items
           SET status = 'waiting',
               waiting_reason = ?,
               updated_at = ?
           WHERE league_id = ? AND item_id = ? AND status <> 'resolved'
             AND EXISTS (SELECT 1 FROM applications WHERE application_id = ? AND status = 'changes_requested' AND reviewed_by_tmid_number = ? AND reviewed_at = ?)`,
        )
        .bind(
          note,
          now,
          leagueId,
          `application:${applicationId}`,
          applicationId, reviewerTmidNumber, now,
        ),
    ]);

    if (Number(changes?.[0]?.meta?.changes ?? 0) !== 1) return jsonError("application_review_conflict", 409);
    const updated = await getApplicationById(db, leagueId, applicationId);
    return jsonNoStore({
      status: "ok",
      application: reviewApplicationPayload(updated),
    });
  }

  if (action === "decline") {
    const result = await db
      .prepare(
        `UPDATE applications
         SET status = 'declined',
             reviewed_by_tmid_number = ?,
             reviewed_at = ?,
             review_note = ?,
             updated_at = ?
         WHERE application_id = ? AND status = ? AND updated_at = ?`,
      )
      .bind(
        reviewerTmidNumber,
        now,
        note,
        now,
        applicationId, status, row.updated_at,
      )
      .run();
    if (Number(result?.meta?.changes ?? 0) !== 1) return jsonError("application_review_conflict", 409);

    await resolveApplicationInbox(
      db,
      leagueId,
      applicationId,
      reviewerTmidNumber,
      "Application declined",
    );

    const updated = await getApplicationById(db, leagueId, applicationId);
    return jsonNoStore({
      status: "ok",
      application: reviewApplicationPayload(updated),
    });
  }

  // Admission records staff approval only. Registration is a separate, explicit
  // step that binds the approved Trackmania account and activates membership.
  // An existing TMID is never reallocated, renumbered or activated here.
  const existingIdentity = await getPlayerIdentityByDiscord(
    db,
    leagueId,
    String(row.discord_user_id),
  );
  if (
    existingIdentity &&
    row.tm_account_id &&
    existingIdentity.tmAccountId.toLowerCase() !==
      String(row.tm_account_id).toLowerCase()
  ) {
    return jsonError("application_identity_conflict", 409, {
      tmid: existingIdentity.tmid,
    });
  }
  const acceptedTmidNumber = null;

  await db
    .prepare(
      `UPDATE applications
       SET status = 'accepted',
           accepted_tmid_number = ?,
           reviewed_by_tmid_number = ?,
           reviewed_at = ?,
           review_note = ?,
           updated_at = ?
       WHERE application_id = ?`,
    )
    .bind(
      acceptedTmidNumber,
      reviewerTmidNumber,
      now,
      note || null,
      now,
      applicationId,
    )
    .run();

  await resolveApplicationInbox(
    db,
    leagueId,
    applicationId,
    reviewerTmidNumber,
    "Application accepted",
  );

  const updated = await getApplicationById(db, leagueId, applicationId);
  return jsonNoStore({
    status: "ok",
    application: reviewApplicationPayload(updated),
  });
}
