import { Client, GatewayIntentBits } from 'discord.js';
import type {
  PlayerRegistrationDiscordConfig,
  TicketingDiscordConfig,
} from './config/platform.js';
import { PlayerInteractionHandler } from './discord/player-interaction-handler.js';
import { DiscordPlayerRegistrationAudit } from './discord/player-registration-audit.js';
import { StaffPrefixHandler } from './discord/staff-prefix-handler.js';
import { TicketHandler } from './discord/ticket-handler.js';
import { PlayerRegistryApi } from './integrations/player-registry-api.js';
import { TicketApi } from './integrations/ticket-api.js';
import {OpsChannelConfigClient} from './integrations/channel-config-api.js';
import {OpsServiceChannelResolver} from './discord/service-channel-resolver.js';

export interface OpsBotAppOptions {
  discordToken: string;
  apiBaseUrl: string;
  serviceToken: string;
  playerRegistration: PlayerRegistrationDiscordConfig;
  ticketing: TicketingDiscordConfig;
  channelRouting?:{token:string;applicationId:string};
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
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });
  const playerRegistry = new PlayerRegistryApi(options.apiBaseUrl, options.serviceToken);
  const ticketApi = new TicketApi(options.apiBaseUrl, options.serviceToken);
  const destinations=options.channelRouting?new OpsServiceChannelResolver(client,new OpsChannelConfigClient(options.apiBaseUrl,options.channelRouting.token),options.channelRouting.applicationId,options.discordToken):undefined;
  const registrationAudit = new DiscordPlayerRegistrationAudit(
    client,
    options.playerRegistration,
    destinations,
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
  const ticketHandler = new TicketHandler(client, ticketApi, options.ticketing,destinations);

  client.on('messageCreate', async (message) => {
    try {
      await prefixHandler.handleMessage(message);
    } catch (error) {
      console.error('OPS message command failed', error);
    }
  });

  client.on('interactionCreate', async (interaction) => {
    try {
      if (interaction.isButton()) {
        await ticketHandler.handleButton(interaction);
        return;
      }
      if (interaction.isChatInputCommand()) {
        await interactionHandler.handle(interaction);
        return;
      }
      if (interaction.isStringSelectMenu()) {
        if (await ticketHandler.handleStringSelection(interaction)) return;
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

  client.once('clientReady', async (readyClient) => {
    console.log(`Zenith OPS bot connected as ${readyClient.user.tag}`);
    // Configured routing requires explicit panel publication (next milestone).
    // Startup must not silently publish a panel to a changed channel.
    if(destinations)return;
    try {
      await ticketHandler.ensurePanel();
      console.log('Zenith ticket panel is ready.');
    } catch (error) {
      console.error('Zenith ticket panel setup failed', error);
    }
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
