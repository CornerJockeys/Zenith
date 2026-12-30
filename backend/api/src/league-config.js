export const KNOWN_RUNTIME_SETTINGS = Object.freeze({
  "scrim.operational_state": {serverScope:"league",label:"Production scrim operations",type:"choice",defaultValue:"disabled",options:[{value:"enabled",label:"Enabled"},{value:"paused",label:"Paused — finish existing scrims"},{value:"disabled",label:"Disabled — emergency stop"}]},
  "match.format.mode": { serverScope: "league", label: "Expected room mode", type: "match_mode", defaultValue: "Cup" },
  "match.cup.finalist_threshold": { serverScope:"league", label:"Cup finalist points threshold", type:"positive_integer", defaultValue:120 },
  "match.cup.points_distribution": { serverScope:"league", label:"Cup points distribution (comma-separated)", type:"points_distribution", defaultValue:"10,6,4,3" },
  "match.cup.finish_timeout": { serverScope:"league", label:"Cup finish timeout (seconds)", type:"nonnegative_integer", defaultValue:20 },
  "match.cup.winners_required": { serverScope:"league", label:"Cup finalists required to win", type:"positive_integer", defaultValue:1 },
  "match.format.map_count": { serverScope: "league", label: "Maps per match", type: "map_count", defaultValue: 5 },
  "competition.slot_usage_inheritance": { serverScope:"league", label:"Replacement usage inheritance (future season policy)", type:"choice", defaultValue:"unconfigured", options:[{value:"unconfigured",label:"Not decided"},{value:"inherit_slot",label:"Retain existing slot usage"},{value:"fresh",label:"Start fresh usage"}] },
  "competition.slot_eligibility_inheritance": { serverScope:"league", label:"Replacement eligibility inheritance (future season policy)", type:"choice", defaultValue:"unconfigured", options:[{value:"unconfigured",label:"Not decided"},{value:"inherit_slot",label:"Retain existing slot eligibility"},{value:"recalculate",label:"Recalculate for incoming player"}] },
  "verification.auto_publish": { serverScope: "league", label: "Allow automatic publication (requires commissioned parser and deployment switch)", type: "boolean", defaultValue: false },
  "verification.enforce_eligibility": { serverScope: "league", label: "Enforce player eligibility", type: "boolean", defaultValue: false },
  "verification.enforce_usage": { serverScope: "league", label: "Enforce player usage limits", type: "boolean", defaultValue: false },
  "verification.enforce_skill_divisions": {
    serverScope: "league",
    label: "Enforce skill divisions in match verification",
    type: "boolean",
    defaultValue: false,
  },
  "match.submission_window_seconds": {serverScope:"league",label:"Expected submission window (seconds)",type:"nonnegative_integer",defaultValue:300},
  "match.checkin_grace_minutes": {
    serverScope: "league",
    label: "Match check-in grace (minutes)",
    type: "integer_minutes",
    defaultValue: 15,
  },
  "discord.channel.scheduling": {
    serverScope: "league",
    label: "Scheduling channel ID",
    type: "discord_channel_id",
    defaultValue: "",
  },
  "discord.role.testing": {
    serverScope: "league",
    label: "Tester role ID (league server; sandbox access only)",
    type: "discord_role_id",
    defaultValue: "",
  },
  "discord.role.quarantine": {
    serverScope: "league",
    label: "Quarantine role ID",
    type: "discord_role_id",
    defaultValue: "",
  },
  "discord.role.league_member": {
    serverScope: "league",
    label: "Member role ID (rules bot; read only by Zenith)",
    type: "discord_role_id",
    defaultValue: "1551675104575098940",
  },
  "discord.role.season_registrant": {
    serverScope: "league",
    label: "Season registrant role ID",
    type: "discord_role_id",
    defaultValue: "1587689170766266559",
  },
  "discord.role.registered": {
    serverScope: "league",
    label: "Registered / Free Agent role ID",
    type: "discord_role_id",
    defaultValue: "1552991795913433248",
  },
  "discord.role.staff.member": {
    serverScope: "staff",
    label: "Staff Member role ID",
    type: "discord_role_id",
    defaultValue: "",
  },
  "discord.role.staff.lead": {
    serverScope: "staff",
    label: "Staff Lead role ID",
    type: "discord_role_id",
    defaultValue: "",
  },
  "discord.role.staff.head": {
    serverScope: "staff",
    label: "Staff Head role ID",
    type: "discord_role_id",
    defaultValue: "",
  },
  "discord.role.staff.temp": {
    serverScope: "staff",
    label: "Temporary Staff role ID",
    type: "discord_role_id",
    defaultValue: "",
  },
  "discord.role.league_admin": {
    serverScope: "staff",
    label: "League Admin role ID",
    type: "discord_role_id",
    defaultValue: "",
  },
  "discord.role.franchise.gm": {
    serverScope: "league",
    label: "Franchise GM role ID",
    type: "discord_role_id",
    defaultValue: "",
  },
  "discord.role.franchise.agm": {
    serverScope: "league",
    label: "Franchise AGM role ID",
    type: "discord_role_id",
    defaultValue: "",
  },
  "discord.role.franchise.captain": {
    serverScope: "league",
    label: "Franchise Captain role ID",
    type: "discord_role_id",
    defaultValue: "",
  },
});

export const DEFAULT_LABELS = Object.freeze({
  "franchise.position.gm": "GM",
  "franchise.position.agm": "AGM",
  "franchise.position.captain": "Captain",
  "staff.position.member": "Member",
  "staff.position.lead": "Lead",
  "staff.position.head": "Head",
  "staff.designation.2ic": "2IC",
  "roster.role.player": "Player",
});

export const DEFAULT_APPLICATION_QUESTIONS = Object.freeze([
  {
    questionKey: "question_1",
    prompt: "Question 1",
    inputType: "textarea",
    required: true,
    enabled: true,
    displayOrder: 10,
  },
  {
    questionKey: "question_2",
    prompt: "Question 2",
    inputType: "textarea",
    required: true,
    enabled: true,
    displayOrder: 20,
  },
  {
    questionKey: "question_3",
    prompt: "Question 3",
    inputType: "textarea",
    required: true,
    enabled: true,
    displayOrder: 30,
  },
]);

function jsonNoStore(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function jsonError(error, status = 500, extra = {}) {
  return jsonNoStore({ status: "error", error, ...extra }, status);
}

function normalizeLabelKey(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{0,127}$/.test(normalized) ? normalized : "";
}

function normalizeQuestionKey(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  return /^[a-z0-9][a-z0-9_-]{0,63}$/.test(normalized) ? normalized : "";
}

function normalizeInputType(value) {
  const normalized = String(value ?? "").trim().toLowerCase();
  return new Set(["text", "textarea", "number", "yes_no"]).has(normalized)
    ? normalized
    : "";
}

function text(value, max) {
  const normalized = String(value ?? "").trim();
  if (!normalized || normalized.length > max) return "";
  return normalized;
}

async function readJsonBody(request) {
  try {
    return { ok: true, value: await request.json() };
  } catch {
    return { ok: false, response: jsonError("invalid_json", 400) };
  }
}

export async function getLeagueSettings(db, leagueId) {
  const result = await db
    .prepare(
      `SELECT setting_key, setting_json
       FROM league_settings
       WHERE league_id = ?`,
    )
    .bind(leagueId)
    .all();

  const settings = {};
  for (const [key, definition] of Object.entries(KNOWN_RUNTIME_SETTINGS)) {
    settings[key] = definition.defaultValue;
  }

  for (const row of result?.results ?? []) {
    try {
      settings[String(row.setting_key)] = JSON.parse(String(row.setting_json));
    } catch {
      settings[String(row.setting_key)] = null;
    }
  }

  return settings;
}

export async function getLeagueSetting(db, leagueId, settingKey) {
  const settings = await getLeagueSettings(db, leagueId);
  return settings[settingKey] ?? null;
}

function validateRuntimeSetting(key, value) {
  const definition = KNOWN_RUNTIME_SETTINGS[key];
  if (!definition) return { ok: false, error: "unknown_setting_key" };

  if (
    definition.type === "discord_role_id" ||
    definition.type === "discord_channel_id"
  ) {
    const normalized = String(value ?? "").trim();
    if (normalized && !/^\d{10,25}$/.test(normalized)) {
      return {
        ok: false,
        error:
          definition.type === "discord_role_id"
            ? "invalid_discord_role_id"
            : "invalid_discord_channel_id",
      };
    }
    return { ok: true, value: normalized };
  }

  if (definition.type === "choice") {
    if(typeof value!=="string"||!definition.options?.some(option=>option.value===value))return {ok:false,error:"invalid_setting_choice"};
    return {ok:true,value};
  }
  if (definition.type === "boolean") {
    if (typeof value !== "boolean") return { ok: false, error: "invalid_boolean_setting" };
    return { ok: true, value };
  }

  if (definition.type === "match_mode") {
    if (typeof value !== "string" || !/^[A-Za-z0-9_-]{2,32}$/.test(value)) return { ok: false, error: "invalid_match_mode" };
    return { ok: true, value };
  }
  if (definition.type === "positive_integer" || definition.type === "nonnegative_integer") {
    if (!Number.isSafeInteger(value) || value < (definition.type === "positive_integer" ? 1 : 0) || value > 10000) return {ok:false,error:"invalid_cup_integer"};
    return {ok:true,value};
  }
  if (definition.type === "points_distribution") {
    const text=String(value??"").replace(/\s+/g,"");
    if (!/^\d+(,\d+){1,15}$/.test(text) || text.split(",").some(x=>Number(x)>10000)) return {ok:false,error:"invalid_points_distribution"};
    return {ok:true,value:text};
  }
  if (definition.type === "map_count") {
    if (!Number.isSafeInteger(value) || value < 1 || value > 100) return { ok: false, error: "invalid_match_map_count" };
    return { ok: true, value };
  }
  if (definition.type === "integer_minutes") {
    if (!Number.isSafeInteger(value) || value < 1 || value > 120) {
      return { ok: false, error: "invalid_grace_minutes" };
    }
    return { ok: true, value };
  }

  return { ok: true, value };
}

export async function upsertLeagueSetting(
  request,
  db,
  leagueId,
  actorTmidNumber,
  settingKey,
) {
  const key = normalizeLabelKey(settingKey);
  if (!key || !KNOWN_RUNTIME_SETTINGS[key]) {
    return jsonError("unknown_setting_key", 404);
  }

  if(key==="discord.channel.scheduling")return jsonError("use_discord_destination_admin",409);
  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const validation = validateRuntimeSetting(key, body.value?.value);
  if (!validation.ok) {
    return jsonError(validation.error, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  if(key==="scrim.operational_state"){
    await db.batch([
      db.prepare("INSERT INTO league_settings (league_id,setting_key,setting_json,updated_by_tmid_number,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(league_id,setting_key) DO UPDATE SET setting_json=excluded.setting_json,updated_by_tmid_number=excluded.updated_by_tmid_number,updated_at=excluded.updated_at").bind(leagueId,key,JSON.stringify(validation.value),actorTmidNumber,now),
      db.prepare("INSERT INTO ops_audit_events (event_id,league_id,event_type,event_at,actor_tmid_number,source,request_json,result_json,created_at) VALUES (?,?,?,?,?,?,?,?,?)").bind(crypto.randomUUID(),leagueId,"admin.scrim.operational_state_changed",now,actorTmidNumber,"activity",JSON.stringify({value:validation.value}),JSON.stringify({status:"ok"}),now)
    ]);
    return jsonNoStore({status:"ok",settingKey:key,value:validation.value});
  }
  await db
    .prepare(
      `INSERT INTO league_settings (
        league_id, setting_key, setting_json, updated_by_tmid_number, updated_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(league_id, setting_key) DO UPDATE SET
        setting_json = excluded.setting_json,
        updated_by_tmid_number = excluded.updated_by_tmid_number,
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      key,
      JSON.stringify(validation.value),
      actorTmidNumber,
      now,
    )
    .run();

  return jsonNoStore({
    status: "ok",
    settingKey: key,
    value: validation.value,
  });
}

export async function getLeagueLabels(db, leagueId) {
  const result = await db
    .prepare(
      `SELECT label_key, label_value
       FROM league_labels
       WHERE league_id = ?`,
    )
    .bind(leagueId)
    .all();

  const labels = { ...DEFAULT_LABELS };
  for (const row of result?.results ?? []) {
    labels[String(row.label_key)] = String(row.label_value);
  }
  return labels;
}

export async function getApplicationQuestions(db, leagueId) {
  const result = await db
    .prepare(
      `SELECT question_key, prompt, input_type, required, enabled, display_order
       FROM application_questions
       WHERE league_id = ?
       ORDER BY display_order, question_key`,
    )
    .bind(leagueId)
    .all();

  const rows = result?.results ?? [];
  const configured = new Map(
    rows.map((row) => [
      String(row.question_key),
      {
        questionKey: String(row.question_key),
        prompt: String(row.prompt),
        inputType: String(row.input_type),
        required: Number(row.required) === 1,
        enabled: Number(row.enabled) === 1,
        displayOrder: Number(row.display_order),
      },
    ]),
  );

  const questions = DEFAULT_APPLICATION_QUESTIONS.map((question) =>
    configured.get(question.questionKey) ?? { ...question },
  );

  for (const [questionKey, question] of configured.entries()) {
    if (!DEFAULT_APPLICATION_QUESTIONS.some((item) => item.questionKey === questionKey)) {
      questions.push(question);
    }
  }

  return questions.sort(
    (left, right) =>
      left.displayOrder - right.displayOrder ||
      left.questionKey.localeCompare(right.questionKey),
  );
}

export async function getPublicLeagueConfig(db, leagueId) {
  const [labels, questions] = await Promise.all([
    getLeagueLabels(db, leagueId),
    getApplicationQuestions(db, leagueId),
  ]);

  return {
    labels,
    applicationQuestions: questions.filter((question) => question.enabled),
  };
}

export async function getAdminLeagueConfig(db, leagueId) {
  const [labels, applicationQuestions, settings] = await Promise.all([
    getLeagueLabels(db, leagueId),
    getApplicationQuestions(db, leagueId),
    getLeagueSettings(db, leagueId),
  ]);

  return {
    labels,
    applicationQuestions,
    settings,
    settingDefinitions: KNOWN_RUNTIME_SETTINGS,
  };
}

export async function upsertLeagueLabel(
  request,
  db,
  leagueId,
  actorTmidNumber,
  labelKey,
) {
  const key = normalizeLabelKey(labelKey);
  if (!key) return jsonError("invalid_label_key", 400);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const value = text(body.value?.value, 120);
  if (!value) return jsonError("invalid_label_value", 400);

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO league_labels (
        league_id, label_key, label_value, updated_by_tmid_number, updated_at
      ) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(league_id, label_key) DO UPDATE SET
        label_value = excluded.label_value,
        updated_by_tmid_number = excluded.updated_by_tmid_number,
        updated_at = excluded.updated_at`,
    )
    .bind(leagueId, key, value, actorTmidNumber, now)
    .run();

  return jsonNoStore({ status: "ok", labelKey: key, value });
}

export async function deleteLeagueLabel(
  db,
  leagueId,
  labelKey,
) {
  const key = normalizeLabelKey(labelKey);
  if (!key) return jsonError("invalid_label_key", 400);

  await db
    .prepare(
      `DELETE FROM league_labels
       WHERE league_id = ? AND label_key = ?`,
    )
    .bind(leagueId, key)
    .run();

  return jsonNoStore({
    status: "ok",
    labelKey: key,
    revertedToDefault: Object.hasOwn(DEFAULT_LABELS, key),
    value: DEFAULT_LABELS[key] ?? null,
  });
}

export async function upsertApplicationQuestion(
  request,
  db,
  leagueId,
  actorTmidNumber,
  questionKey,
) {
  const key = normalizeQuestionKey(questionKey);
  if (!key) return jsonError("invalid_question_key", 400);

  const body = await readJsonBody(request);
  if (!body.ok) return body.response;

  const prompt = text(body.value?.prompt, 500);
  const inputType = normalizeInputType(body.value?.inputType);
  const displayOrder = Number(body.value?.displayOrder ?? 0);
  const required = body.value?.required !== false;
  const enabled = body.value?.enabled !== false;

  if (!prompt) return jsonError("invalid_question_prompt", 400);
  if (!inputType) return jsonError("invalid_question_input_type", 400);
  if (!Number.isSafeInteger(displayOrder) || displayOrder < 0 || displayOrder > 9999) {
    return jsonError("invalid_question_display_order", 400);
  }

  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO application_questions (
        league_id, question_key, prompt, input_type, required, enabled,
        display_order, updated_by_tmid_number, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(league_id, question_key) DO UPDATE SET
        prompt = excluded.prompt,
        input_type = excluded.input_type,
        required = excluded.required,
        enabled = excluded.enabled,
        display_order = excluded.display_order,
        updated_by_tmid_number = excluded.updated_by_tmid_number,
        updated_at = excluded.updated_at`,
    )
    .bind(
      leagueId,
      key,
      prompt,
      inputType,
      required ? 1 : 0,
      enabled ? 1 : 0,
      displayOrder,
      actorTmidNumber,
      now,
    )
    .run();

  return jsonNoStore({
    status: "ok",
    question: {
      questionKey: key,
      prompt,
      inputType,
      required,
      enabled,
      displayOrder,
    },
  });
}
