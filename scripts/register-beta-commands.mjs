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

for (const guildId of guildIds) {
  const endpoint =
    `https://discord.com/api/v10/applications/${applicationId}/guilds/${guildId}/commands`;
  const response = await fetch(endpoint, {
    method: "PUT",
    headers: {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(commands),
  });

  const body = await response.text();
  if (!response.ok) {
    console.error(`Discord command registration failed for guild ${guildId} (${response.status}):`);
    console.error(body);
    process.exit(1);
  }

  console.log(`Registered ${commands.length} Zenith command(s) for guild ${guildId}.`);
}

const launchResponse = await fetch(
  `https://discord.com/api/v10/applications/${applicationId}/commands`,
  {
    method: "POST",
    headers: {
      Authorization: `Bot ${botToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: "launch",
      description: "Launch the Zenith league app.",
      type: 4,
      handler: 2,
    }),
  },
);

const launchBody = await launchResponse.text();
if (!launchResponse.ok) {
  console.error(`Discord Activity launch registration failed (${launchResponse.status}):`);
  console.error(launchBody);
  process.exit(1);
}

console.log("Registered Zenith global Activity launch entry point.");
