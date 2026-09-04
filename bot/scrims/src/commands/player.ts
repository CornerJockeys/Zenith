import {
  AttachmentBuilder,
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  SlashCommandBuilder,
} from 'discord.js';
import { getEligibilityCardDataByLeagueName } from '../services/eligibility-card/profile-data.js';
import { renderEligibilityCardPng } from '../services/eligibility-card/render-png.js';
import { leagueApiService } from '../services/league-api.service.js';
import { logger } from '../utils/logger.js';

export const data = new SlashCommandBuilder()
  .setName('player')
  .setDescription('View a Trackmania league player eligibility card')
  .addStringOption((option) =>
    option
      .setName('name')
      .setDescription('League player name')
      .setRequired(true)
      .setAutocomplete(true),
  );

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused();

  try {
    const players = await leagueApiService.searchPlayers(focused, 25);
    await interaction.respond(
      players.map((player) => ({
        name: [player.leagueName, player.tmName ? `TM: ${player.tmName}` : null]
          .filter(Boolean)
          .join(' · ')
          .slice(0, 100),
        value: player.leagueName.slice(0, 100),
      })),
    );
  } catch (error) {
    logger.warn('Player autocomplete failed', { focused, error });
    await interaction.respond([]);
  }
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const leagueName = interaction.options.getString('name', true).trim();
  await interaction.deferReply();

  try {
    const card = await getEligibilityCardDataByLeagueName(leagueName);
    if (!card) {
      await interaction.editReply(`No Trackmania league player was found for **${leagueName}**.`);
      return;
    }

    const png = await renderEligibilityCardPng(card);
    const safeName = (card.mleName || leagueName)
      .replace(/[^a-z0-9_-]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'player';
    const attachment = new AttachmentBuilder(png, {
      name: `${safeName}-eligibility-card.png`,
    });

    await interaction.editReply({ files: [attachment] });
  } catch (error) {
    logger.error('Error executing /player command', { leagueName, error });
    await interaction.editReply('An error occurred while loading that player eligibility card.');
  }
}
