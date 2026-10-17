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
    name: "dev-replay", description: "Dry-run a Trackmania JSON match export (no writes).", type: 1,
    default_member_permissions: "0",
    options: [
      { type: 11, name: "file", description: "Trackmania match-export JSON attachment.", required: true },
      { type: 4, name: "participants", description: "Expected racing participants (omit to infer).", required: false, min_value: 1, max_value: 128 },
    ],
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
    ...(command?.default_member_permissions != null ? { default_member_permissions: String(command.default_member_permissions) } : {}),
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

for (const guildId of guildIds) {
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

  if (sameCommandSet(currentCommands, commands)) {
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
      body: JSON.stringify(commands),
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
    `Registered ${commands.length} Zenith command(s) for guild ${guildId}.`,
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
