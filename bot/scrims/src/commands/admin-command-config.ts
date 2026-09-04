import type { ChatInputCommandInteraction, SlashCommandSubcommandBuilder } from 'discord.js';
import { leagueConfigService } from '../services/league-config.service.js';

export const configuredLeagueChoices = leagueConfigService.getConfiguredLeagues().map((league) => ({
  name: league,
  value: league,
}));

export const configuredLeagueOrAllChoices = [
  { name: 'All', value: 'All' },
  ...configuredLeagueChoices,
];

export const scheduledPlayerCount = leagueConfigService.getQueueSize();

// Discord permits at most 25 options on a subcommand. create-match uses one
// league option plus five provider/scheduling metadata options in addition to
// the configured player slots.
if (scheduledPlayerCount > 19) {
  throw new Error(
    `Configured scrim queue size ${scheduledPlayerCount} exceeds the /admin create-match limit of 19 players`,
  );
}

export function addScheduledPlayerOptions(
  subcommand: SlashCommandSubcommandBuilder,
): SlashCommandSubcommandBuilder {
  for (let index = 1; index <= scheduledPlayerCount; index += 1) {
    subcommand.addUserOption((option) =>
      option.setName(`p${index}`).setDescription(`Player ${index}`).setRequired(true),
    );
  }

  return subcommand;
}

export function getScheduledPlayerDiscordIds(interaction: ChatInputCommandInteraction): string[] {
  return Array.from(
    { length: scheduledPlayerCount },
    (_, index) => interaction.options.getUser(`p${index + 1}`, true).id,
  );
}
