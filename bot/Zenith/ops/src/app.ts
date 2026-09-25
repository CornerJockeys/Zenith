import { Client, GatewayIntentBits } from 'discord.js';
import { InteractionHandler } from './discord/interaction-handler.js';
import { PlayerRegistryApi } from './integrations/player-registry-api.js';

export interface OpsBotAppOptions {
  discordToken: string;
  apiBaseUrl: string;
  serviceToken: string;
}

export function createOpsBotApp(options: OpsBotAppOptions) {
  const playerRegistry = new PlayerRegistryApi(options.apiBaseUrl, options.serviceToken);
  const interactionHandler = new InteractionHandler(playerRegistry);
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });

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
