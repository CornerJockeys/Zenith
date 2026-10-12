import { readFile } from "node:fs/promises";

const platform = JSON.parse(
  await readFile(new URL("../config/leagues/Zenith/platform.json", import.meta.url), "utf8"),
);

const config = platform?.discord?.ticketing;
const botToken = String(process.env.DISCORD_BOT_TOKEN ?? "").trim();

if (!config?.openChannelId || !botToken) {
  console.error("Ticket panel setup requires discord.ticketing.openChannelId and DISCORD_BOT_TOKEN.");
  process.exit(1);
}

const api = "https://discord.com/api/v10";
const headers = {
  Authorization: `Bot ${botToken}`,
  "Content-Type": "application/json",
};

const meResponse = await fetch(`${api}/users/@me`, { headers });
const me = await meResponse.json();
if (!meResponse.ok || !me?.id) {
  console.error("Could not identify the Zenith bot account.");
  process.exit(1);
}

const messagesResponse = await fetch(
  `${api}/channels/${config.openChannelId}/messages?limit=50`,
  { headers },
);
const messages = await messagesResponse.json();
if (!messagesResponse.ok || !Array.isArray(messages)) {
  console.error("Could not read the Zenith ticket channel.");
  process.exit(1);
}

const hasOpenButton = (message) =>
  Array.isArray(message?.components) &&
  message.components.some((row) =>
    Array.isArray(row?.components) &&
    row.components.some((component) => component?.custom_id === "zenith-ticket:open"),
  );

const existing = messages.find(
  (message) => String(message?.author?.id ?? "") === String(me.id) && hasOpenButton(message),
);

const payload = {
  embeds: [
    {
      title: "Zenith Support",
      description: [
        "Need help from league staff? Open a private ticket below.",
        "",
        "You will choose the ticket type first, then Zenith will create a private thread containing you and the relevant staff members.",
        "",
        "Please keep one issue per ticket so staff can keep the conversation and transcript organized.",
      ].join("\n"),
    },
  ],
  components: [
    {
      type: 1,
      components: [
        {
          type: 2,
          style: 3,
          custom_id: "zenith-ticket:open",
          label: "Open ticket",
          emoji: { name: "📨" },
        },
      ],
    },
  ],
};

const endpoint = existing
  ? `${api}/channels/${config.openChannelId}/messages/${existing.id}`
  : `${api}/channels/${config.openChannelId}/messages`;

const response = await fetch(endpoint, {
  method: existing ? "PATCH" : "POST",
  headers,
  body: JSON.stringify(payload),
});
const body = await response.text();

if (!response.ok) {
  console.error(`Ticket panel setup failed (${response.status}): ${body}`);
  process.exit(1);
}

console.log(existing ? "Updated Zenith ticket panel." : "Created Zenith ticket panel.");
