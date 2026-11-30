import { readFile } from "node:fs/promises";

const platform = JSON.parse(
  await readFile(new URL("../config/leagues/Zenith/platform.json", import.meta.url), "utf8"),
);

const applicationId = String(platform?.discord?.applicationId ?? "").trim();
const guildIds = Array.isArray(platform?.discord?.guildIds)
  ? platform.discord.guildIds.map(String).filter(Boolean)
  : [];
const botToken = String(process.env.DISCORD_BOT_TOKEN ?? "").trim();

if (!applicationId || !botToken) {
  console.error("Zenith Discord application ID and DISCORD_BOT_TOKEN are required.");
  process.exit(1);
}

const commands = [
  {
    name: "replay",description: "Submit Trackmania match export evidence.",type:1,
    options:[{type:1,name:"submit",description:"Submit your team's replay JSON for a match.",options:[
      {type:3,name:"match",description:"Scheduled match ID",required:true},
      {type:3,name:"team",description:"Your participating franchise key",required:true},
      {type:11,name:"file",description:"Trackmania JSON export",required:true},
    ]}],
  },
  {
    name: "help",
    description: "Show Zenith commands and where to find league tools.",
    type: 1,
  },
  {
    name: "player",
    description: "Zenith player identity tools.",
    type: 1,
    options: [
      {
        type: 1,
        name: "register",
        description: "Register your Trackmania account with Zenith.",
        options: [
          {
            type: 3,
            name: "tmio",
            description: "Your Trackmania.io player profile link.",
            required: true,
            min_length: 20,
            max_length: 300,
          },
        ],
      },
      {
        type: 1,
        name: "show",
        description: "Show a Zenith player identity.",
        options: [
          {
            type: 6,
            name: "user",
            description: "Discord user; omit to show yourself.",
            required: false,
          },
        ],
      },
    ],
  },
  {
    name: "quarantine",
    description: "Zenith quarantine recovery tools.",
    type: 1,
    options: [
      {
        type: 1,
        name: "verify",
        description: "Privately verify your identity for quarantine recovery.",
        options: [
          {
            type: 3,
            name: "account_id",
            description: "Your Trackmania account ID.",
            required: true,
            min_length: 36,
            max_length: 36,
          },
        ],
      },
      {
        type: 1,
        name: "status",
        description: "Check your quarantine recovery status.",
      },
    ],
  },
  {
    name: "team",
    description: "View a Zenith franchise roster and leadership.",
    type: 1,
    options: [
      {
        type: 3,
        name: "franchise",
        description: "Franchise key or name; omit to list teams.",
        required: false,
        min_length: 1,
        max_length: 100,
      },
    ],
  },
  {
    name: "schedule",
    description: "View the active Zenith season schedule.",
    type: 1,
  },
  {
    name: "match",
    description: "Zenith match discovery, status and match-day tools.",
    type: 1,
    options: [
      {
        type: 1, name: "upcoming", description: "Find your recent and upcoming relevant matches.",
        options: [{type:3,name:"cursor",description:"Continuation from the previous match list",required:false,max_length:1024}],
      },
      {
        type: 1, name: "status", description: "Show match-day evidence and official result status.",
        options: [{type: 3, name: "match", description: "Match ID", required: true}],
      },
      {
        type:1,name:"pick-ban",description:"View your authorized team pick/ban state and map keys.",
        options:[{type:3,name:"match",description:"Match ID",required:true,max_length:120},{type:4,name:"page",description:"Map page (default 1)",required:false,min_value:1,max_value:4}],
      },
      {
        type:1,name:"pick-ban-act",description:"Confirm an irreversible team pick or ban using current revisions.",
        options:[
          {type:3,name:"match",description:"Match ID",required:true,max_length:120},
          {type:4,name:"schedule",description:"Schedule revision shown in pick-ban",required:true,min_value:1},
          {type:4,name:"generation",description:"Generation shown in pick-ban",required:true,min_value:0},
          {type:4,name:"revision",description:"Turn revision shown in pick-ban",required:true,min_value:0},
          {type:3,name:"side",description:"Current turn side",required:true,choices:[{name:"Home",value:"home"},{name:"Away",value:"away"}]},
          {type:3,name:"action",description:"Current turn action",required:true,choices:[{name:"Pick",value:"pick"},{name:"Ban",value:"ban"}]},
          {type:3,name:"map",description:"Exact available map key",required:true,max_length:120},
          {type:5,name:"confirm",description:"Confirm this irreversible selection",required:true},
        ],
      },
      {
        type:1,name:"room",description:"Privately check your personal match room readiness.",
        options:[{type:3,name:"match",description:"Match ID",required:true,max_length:120}],
      },
      {
        type: 1, name: "checkin", description: "Confirm whether a scheduled match was played.",
        options: [
          {type: 3, name: "match", description: "Match ID", required: true},
          {type: 3, name: "response", description: "Did your team play?", required: true,
            choices: [{name:"Played",value:"played"}, {name:"Not played",value:"not_played"}]},
          {type: 3, name: "team", description: "Your franchise key (if needed)", required: false},
        ],
      },
      {
        type: 1, name: "ncp", description: "Request a Non-Compete Penalty after the grace period.",
        options: [
          {type: 3, name: "match", description: "Match ID", required: true},
          {type: 3, name: "penalized", description: "Franchise receiving the NCP", required: true},
          {type: 3, name: "reason", description: "Reason for NCP", required: true, max_length: 500},
          {type: 3, name: "team", description: "Your franchise key (if needed)", required: false},
        ],
      },
      {
        type:1,name:"ncp-withdraw-vote",description:"Record your franchise vote on an existing NCP withdrawal proposal.",
        options:[
          {type:3,name:"match",description:"Match ID",required:true,max_length:120},
          {type:3,name:"proposal",description:"Withdrawal proposal ID from match status",required:true,max_length:120},
          {type:3,name:"team",description:"Your franchise key",required:true,max_length:120},
          {type:3,name:"response",description:"Your franchise decision",required:true,choices:[{name:"Accept",value:"accepted"},{name:"Reject",value:"rejected"}]},
          {type:5,name:"confirm",description:"Confirm this immutable franchise vote",required:true},
        ],
      },
      {
        type: 1, name: "ncp-respond", description: "Approve or reject an outstanding NCP request.",
        options: [
          {type: 3, name: "match", description: "Match ID", required: true},
          {type: 3, name: "case", description: "NCP case ID", required: true},
          {type: 3, name: "response", description: "Your team's decision", required: true,
            choices: [{name:"Accept",value:"accepted"}, {name:"Reject",value:"rejected"}]},
          {type: 3, name: "team", description: "Your franchise key (if needed)", required: false},
        ],
      },
    ],
  }
];

if (
  commands.some(
    (command) =>
      !command ||
      typeof command !== "object" ||
      !String(command.name ?? "").trim(),
  )
) {
  console.error("Discord command payload contains an empty item.");
  process.exit(1);
}

function normalizeOption(option) {
  const normalized = {
    type: Number(option?.type),
    name: String(option?.name ?? ""),
    description: String(option?.description ?? ""),
  };

  for (const key of [
    "required",
    "min_length",
    "max_length",
    "min_value",
    "max_value",
    "autocomplete",
  ]) {
    if (option?.[key] != null) normalized[key] = option[key];
  }

  if (Array.isArray(option?.choices)) {
    normalized.choices = option.choices.map((choice) => ({
      name: String(choice?.name ?? ""),
      value: choice?.value,
    }));
  }

  if (Array.isArray(option?.options)) {
    normalized.options = option.options.map(normalizeOption);
  }

  return normalized;
}

function normalizeCommand(command) {
  const normalized = {
    name: String(command?.name ?? ""),
    description: String(command?.description ?? ""),
    type: Number(command?.type),
  };

  if (command?.handler != null) {
    normalized.handler = Number(command.handler);
  }

  if (Array.isArray(command?.options)) {
    normalized.options = command.options.map(normalizeOption);
  }

  return normalized;
}

function sameCommandSet(left, right) {
  const normalize = (items) =>
    items
      .map(normalizeCommand)
      .sort((a, b) =>
        a.type - b.type ||
        a.name.localeCompare(b.name),
      );

  return JSON.stringify(normalize(left)) === JSON.stringify(normalize(right));
}

function retryDelayMs(response, body) {
  const header = Number(response.headers.get("retry-after"));
  if (Number.isFinite(header) && header > 0) {
    return Math.ceil(header * 1000);
  }

  try {
    const parsed = JSON.parse(body);
    const retryAfter = Number(parsed?.retry_after);
    if (Number.isFinite(retryAfter) && retryAfter > 0) {
      return Math.ceil(retryAfter * 1000);
    }
  } catch {
    // Discord did not return JSON.
  }

  return 1500;
}

async function discordFetch(endpoint, init, label) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    const response = await fetch(endpoint, init);
    const body = await response.text();

    if (response.status !== 429) {
      return { response, body };
    }

    const delayMs = retryDelayMs(response, body);
    console.warn(
      `${label} was rate limited by Discord; retrying in ${delayMs}ms (attempt ${attempt}/5).`,
    );
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }

  throw new Error(`${label} remained rate limited after 5 attempts.`);
}

const leagueGuildId = String(platform?.discord?.leagueGuildId ?? "");
for (const guildId of guildIds) {
  // Match-day tools are league-facing, never registered in the staff server.
  const guildCommands = guildId === leagueGuildId
    ? commands
    : commands.filter((command) => command.name !== "match");
  const endpoint =
    `https://discord.com/api/v10/applications/${applicationId}/guilds/${guildId}/commands`;
  const headers = {
    Authorization: `Bot ${botToken}`,
    "Content-Type": "application/json",
  };

  const currentResult = await discordFetch(
    endpoint,
    { method: "GET", headers },
    `Read Discord commands for guild ${guildId}`,
  );

  if (!currentResult.response.ok) {
    console.error(
      `Could not read Discord commands for guild ${guildId} (${currentResult.response.status}):`,
    );
    console.error(currentResult.body);
    process.exit(1);
  }

  let currentCommands = [];
  try {
    currentCommands = JSON.parse(currentResult.body);
  } catch {
    currentCommands = [];
  }

  const desiredNames=new Set(guildCommands.map(c=>String(c.type)+":"+c.name));
  if(!Array.isArray(currentCommands)||currentCommands.some(c=>!desiredNames.has(String(c.type)+":"+c.name))){
    console.error("Unexpected guild command ownership; refusing bulk replacement. Review Integration C command ownership before registration.");
    process.exit(1);
  }
  if (sameCommandSet(currentCommands, guildCommands)) {
    console.log(
      `Zenith guild commands for ${guildId} are already current; skipping registration.`,
    );
    continue;
  }

  const result = await discordFetch(
    endpoint,
    {
      method: "PUT",
      headers,
      body: JSON.stringify(guildCommands),
    },
    `Register Discord commands for guild ${guildId}`,
  );

  if (!result.response.ok) {
    console.error(
      `Discord command registration failed for guild ${guildId} (${result.response.status}):`,
    );
    console.error(result.body);
    process.exit(1);
  }

  console.log(
    `Registered ${guildCommands.length} Zenith command(s) for guild ${guildId}.`,
  );
}

const globalEndpoint =
  `https://discord.com/api/v10/applications/${applicationId}/commands`;
const globalHeaders = {
  Authorization: `Bot ${botToken}`,
  "Content-Type": "application/json",
};
const desiredLaunch = {
  name: "launch",
  description: "Launch the Zenith league app.",
  type: 4,
  handler: 2,
};

const currentGlobalResult = await discordFetch(
  globalEndpoint,
  { method: "GET", headers: globalHeaders },
  "Read Discord global commands",
);

if (!currentGlobalResult.response.ok) {
  console.error(
    `Could not read Discord global commands (${currentGlobalResult.response.status}):`,
  );
  console.error(currentGlobalResult.body);
  process.exit(1);
}

let currentGlobalCommands = [];
try {
  currentGlobalCommands = JSON.parse(currentGlobalResult.body);
} catch {
  currentGlobalCommands = [];
}

const currentLaunch = currentGlobalCommands.find(
  (command) =>
    Number(command?.type) === 4 &&
    String(command?.name ?? "") === "launch",
);

if (
  currentLaunch &&
  JSON.stringify(normalizeCommand(currentLaunch)) ===
    JSON.stringify(normalizeCommand(desiredLaunch))
) {
  console.log("Zenith global Activity launch entry point is already current.");
} else {
  const launchEndpoint = currentLaunch?.id
    ? `${globalEndpoint}/${currentLaunch.id}`
    : globalEndpoint;
  const launchMethod = currentLaunch?.id ? "PATCH" : "POST";

  const launchResult = await discordFetch(
    launchEndpoint,
    {
      method: launchMethod,
      headers: globalHeaders,
      body: JSON.stringify(desiredLaunch),
    },
    "Register Zenith global Activity launch entry point",
  );

  if (!launchResult.response.ok) {
    console.error(
      `Discord Activity launch registration failed (${launchResult.response.status}):`,
    );
    console.error(launchResult.body);
    process.exit(1);
  }

  console.log("Registered Zenith global Activity launch entry point.");
}
