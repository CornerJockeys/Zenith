import { SlashCommandBuilder, ChatInputCommandInteraction } from 'discord.js';
import { leagueIntegrationService } from '../services/league-integration.service.js';
import { logger } from '../utils/logger.js';

export const data = new SlashCommandBuilder()
  .setName('link-tm')
  .setDescription('Link your Trackmania account to play scrims')
  .addStringOption((option) =>
    option
      .setName('platform')
      .setDescription('Your gaming platform')
      .setRequired(true)
      .addChoices(
        { name: 'Steam', value: 'STEAM' },
        { name: 'Epic', value: 'EPIC' },
        { name: 'Xbox', value: 'XBOX' },
        { name: 'PS4/PS5', value: 'PS4' },
      ),
  )
  .addStringOption((option) =>
    option
      .setName('account-id')
      .setDescription('Your account ID (found in Trackmania settings → Account)')
      .setRequired(true),
  );

export async function execute(interaction: ChatInputCommandInteraction) {
  const discordId = interaction.user.id;
  const platform = interaction.options.getString('platform', true);
  const accountId = interaction.options.getString('account-id', true).trim();

  try {
    const result = await leagueIntegrationService.linkPlatformAccount(
      discordId,
      platform,
      accountId,
    );

    if (!result) {
      await interaction.reply({
        content:
          'Account linking is not available for the configured league integration. Contact a league admin if this league requires an external account link.',
        ephemeral: true,
      });
      return;
    }

    if (!result.success) {
      await interaction.reply({
        content: `❌ ${result.message}.`,
        ephemeral: true,
      });
      return;
    }

    await interaction.reply({
      content: `✅ Linked your ${platform} account ID to \`${accountId}\`.`,
      ephemeral: true,
    });
    logger.info('User linked Trackmania platform account through league integration', {
      discordId,
      platform,
      provider: result.provider,
    });
  } catch (error) {
    logger.error('Error in /link-tm command:', error);
    await interaction.reply({
      content: '❌ An error occurred while linking your account. Please contact an admin.',
      ephemeral: true,
    });
  }
}
