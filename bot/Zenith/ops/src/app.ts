import { Client, GatewayIntentBits } from 'discord.js';
import type { PlayerRegistrationDiscordConfig } from './config/platform.js';
import { PlayerInteractionHandler } from './discord/player-interaction-handler.js';
import { DiscordPlayerRegistrationAudit } from './discord/player-registration-audit.js';
import { StaffPrefixHandler } from './discord/staff-prefix-handler.js';
import { PlayerRegistryApi } from './integrations/player-registry-api.js';

export interface OpsBotAppOptions {
  discordToken: string;
  apiBaseUrl: string;
  serviceToken: string;
  playerRegistration: PlayerRegistrationDiscordConfig;
}

async function isConfiguredPlayerManager(
  client: Client,
  config: PlayerRegistrationDiscordConfig,
  discordUserId: string,
): Promise<boolean> {
  const guild =
    client.guilds.cache.get(config.managerGuildId) ??
    (await client.guilds.fetch(config.managerGuildId).catch(() => null));
  if (!guild) return false;

  const member = await guild.members.fetch(discordUserId).catch(() => null);
  if (!member) return false;

  return config.managerRoleIds.some((roleId) => member.roles.cache.has(roleId));
}

export function createOpsBotApp(options: OpsBotAppOptions) {
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });
  const playerRegistry = new PlayerRegistryApi(options.apiBaseUrl, options.serviceToken);
  const registrationAudit = new DiscordPlayerRegistrationAudit(
    client,
    options.playerRegistration,
  );
  const managerCheck = (discordUserId: string) =>
    isConfiguredPlayerManager(client, options.playerRegistration, discordUserId);
  const interactionHandler = new PlayerInteractionHandler(playerRegistry, {
    isManager: managerCheck,
    registrationEvents: registrationAudit,
  });
  const prefixHandler = new StaffPrefixHandler(client, playerRegistry, {
    isManager: managerCheck,
    registrationEvents: registrationAudit,
  });

  client.on('messageCreate', async (message) => {
    try {
      await prefixHandler.handleMessage(message);
    } catch (error) {
      console.error('OPS message command failed', error);
    }
  });

  client.on('interactionCreate', async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        await interactionHandler.handle(interaction);
        return;
      }
      if (interaction.isStringSelectMenu()) {
        await prefixHandler.handleStringSelection(interaction);
        return;
      }
      if (interaction.isUserSelectMenu()) {
        await prefixHandler.handleUserSelection(interaction);
        return;
      }
      if (interaction.isModalSubmit()) {
        await prefixHandler.handleModalSubmit(interaction);
      }
    } catch (error) {
      console.error('OPS interaction failed', error);
      if (!interaction.isRepliable()) return;
      if (interaction.deferred || interaction.replied) {
        await interaction.editReply('The command failed unexpectedly.').catch(() => undefined);
      } else {
        await interaction.reply({
          content: 'The command failed unexpectedly.',
          ephemeral: true,
        }).catch(() => undefined);
      }
    }
  });

  client.once('clientReady', (readyClient) => {
    console.log(`Zenith OPS bot connected as ${readyClient.user.tag}`);
  });

  return {
    async start() {
      await client.login(options.discordToken);
    },
    async stop() {
      client.destroy();
    },
  };
}
