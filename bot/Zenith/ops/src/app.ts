import { Client, GatewayIntentBits } from 'discord.js';
import type { PlayerRegistrationDiscordConfig } from './config/platform.js';
import { PlayerInteractionHandler } from './discord/player-interaction-handler.js';
import { DiscordPlayerRegistrationAudit } from './discord/player-registration-audit.js';
import { PlayerRegistryApi } from './integrations/player-registry-api.js';

export interface OpsBotAppOptions {
  discordToken: string;
  apiBaseUrl: string;
  serviceToken: string;
  playerRegistration: PlayerRegistrationDiscordConfig;
}

export function createOpsBotApp(options: OpsBotAppOptions) {
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  const playerRegistry = new PlayerRegistryApi(options.apiBaseUrl, options.serviceToken);
  const registrationAudit = new DiscordPlayerRegistrationAudit(
    client,
    options.playerRegistration,
  );
  const interactionHandler = new PlayerInteractionHandler(playerRegistry, {
    managerRoleIds: options.playerRegistration.managerRoleIds,
    registrationEvents: registrationAudit,
  });

  client.on('interactionCreate', async (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    try {
      await interactionHandler.handle(interaction);
    } catch (error) {
      console.error('OPS interaction failed', error);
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
