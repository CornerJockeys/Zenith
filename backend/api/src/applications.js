import { resolveTmioProfile } from "./player-records.js";
import { getApplicationQuestions } from "./league-config.js";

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

async function getLatestApplication(db, leagueId, discordUserId) {
  return db
    .prepare(
      `SELECT *
       FROM applications
       WHERE league_id = ? AND discord_user_id = ?
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .bind(leagueId, discordUserId)
    .first();
}

async function getOpenApplication(db, leagueId, discordUserId) {
  return db
    .prepare(
      `SELECT *
       FROM applications
       WHERE league_id = ?
         AND discord_user_id = ?
         AND status IN ('draft', 'submitted', 'under_review', 'changes_requested')
       ORDER BY created_at DESC
       LIMIT 1`,
    )
    .bind(leagueId, discordUserId)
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

async function createInboxItem(db, leagueId, applicationId, discordUserId, now) {
  await db
    .prepare(
      `INSERT INTO staff_inbox_items (
        item_id, league_id, category, owner_department, minimum_position,
        urgency, status, entity_type, entity_id, title, summary,
        created_at, updated_at
      ) VALUES (?, ?, 'applications', 'administration', 'member',
                'normal', 'open', 'application', ?, ?, ?, ?, ?)
      ON CONFLICT(item_id) DO UPDATE SET
        status = CASE
          WHEN staff_inbox_items.status = 'resolved' THEN 'open'
          ELSE staff_inbox_items.status
        END,
        summary = excluded.summary,
        updated_at = excluded.updated_at`,
    )
    .bind(
      `application:${applicationId}`,
      leagueId,
      applicationId,
      `Application ${applicationId}`,
      `Zenith application submitted by Discord user ${discordUserId}.`,
      now,
      now,
    )
    .run();
}

export async function getMyApplication(db, leagueId, discordUserId) {
  const [row, questions] = await Promise.all([
    getLatestApplication(db, leagueId, discordUserId),
    getApplicationQuestions(db, leagueId),
  ]);

  return jsonNoStore({
    application: row ? draftApplication(row) : null,
    questions: questions.filter((question) => question.enabled),
  });
}

export async function saveApplicationDraft(
  request,
  db,
  leagueId,
  discordUserId,
  discordName = "",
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

  const existing = await getOpenApplication(db, leagueId, discordUserId);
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
          application_id, league_id, discord_user_id, discord_name, tmio_link,
          age_years, answers_json, question_schema_json, status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
      )
      .bind(
        applicationId,
        leagueId,
        discordUserId,
        String(discordName ?? "").trim() || null,
        tmioLink,
        age,
        JSON.stringify(validation.answers),
        JSON.stringify(questionSchema),
        now,
        now,
      )
      .run();
  }

  const saved = await getLatestApplication(db, leagueId, discordUserId);
  return jsonNoStore({ status: "ok", application: draftApplication(saved) });
}

export async function submitApplication(
  request,
  db,
  leagueId,
  discordUserId,
  discordName = "",
  env = {},
) {
  const saved = await saveApplicationDraft(
    request,
    db,
    leagueId,
    discordUserId,
    discordName,
  );
  if (!saved.ok) return saved;

  const payload = await saved.clone().json();
  const applicationId = payload?.application?.applicationId;
  if (!applicationId) return jsonError("application_save_failed", 500);

  const row = await getOpenApplication(db, leagueId, discordUserId);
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
      discordUserId,
      now,
    );
  }

  const updated = await getLatestApplication(db, leagueId, discordUserId);
  return jsonNoStore({
    status: "ok",
    application: publicApplication(updated),
  });
}

export async function withdrawApplication(
  db,
  leagueId,
  discordUserId,
) {
  const row = await getOpenApplication(db, leagueId, discordUserId);
  if (!row) {
    return jsonNoStore({ status: "ok", changed: false, application: null });
  }

  const now = Math.floor(Date.now() / 1000);
  await db.batch([
    db
      .prepare(
        `UPDATE applications
         SET status = 'withdrawn',
             automatic_decision_at = NULL,
             updated_at = ?
         WHERE application_id = ?`,
      )
      .bind(now, row.application_id),
    db
      .prepare(
        `UPDATE staff_inbox_items
         SET status = 'resolved',
             resolution_note = 'Application withdrawn by applicant',
             resolved_at = ?,
             updated_at = ?
         WHERE league_id = ?
           AND item_id = ?
           AND status <> 'resolved'`,
      )
      .bind(
        now,
        now,
        leagueId,
        `application:${row.application_id}`,
      ),
  ]);

  const updated = await getLatestApplication(db, leagueId, discordUserId);
  return jsonNoStore({
    status: "ok",
    changed: true,
    application: publicApplication(updated),
  });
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
