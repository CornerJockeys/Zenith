import {
  AttachmentBuilder,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import type { EligibilityRepository } from '../core/contracts.js';
import type { PlayerIdentityResolver } from '../core/player-identity.js';
import type { PlayerProfileProvider } from '../core/player-profile.js';
import { QueueService } from '../core/queue-service.js';
import { renderEligibilityCardPng } from '../community-card/render.js';
import { TM_LEAGUE_CONFIG } from '../generated/league-config.generated.js';
import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';
import { buildMleEligibilityCard } from '../integrations/mle-community-card.js';
import { resolveDiscordAvatar } from './avatar.js';

export interface InteractionHandlerDeps {
  queueService: QueueService;
  playerIdentityResolver: PlayerIdentityResolver;
  playerProfileProvider: PlayerProfileProvider;
  eligibilityRepository: EligibilityRepository;
}

export class InteractionHandler {
  constructor(private readonly deps: InteractionHandlerDeps) {}

  async handleAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
    if (interaction.commandName !== 'player') return;

    try {
      const focused = interaction.options.getFocused();
      const players = await this.deps.playerProfileProvider.search(focused, 25);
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
      console.error('Player autocomplete failed:', error);
      await interaction.respond([]);
    }
  }

  private async handlePlayer(interaction: ChatInputCommandInteraction): Promise<void> {
    const leagueName = interaction.options.getString('name', true).trim();
    await interaction.deferReply();

    const profile = await this.deps.playerProfileProvider.getByLeagueName(leagueName);
    if (!profile) {
      await interaction.editReply(`No Trackmania league player was found for **${leagueName}**.`);
      return;
    }

    const eligibilityPoints = await this.deps.eligibilityRepository.getPoints(
      TM_LEAGUE_CONFIG.league.id,
      profile.playerId,
    );
    const card = buildMleEligibilityCard(profile, eligibilityPoints);
    const avatar = await resolveDiscordAvatar(interaction, profile.discordId);
    const png = await renderEligibilityCardPng(card, { avatar });
    const safeName = card.leagueName
      .replace(/[^a-z0-9_-]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'player';

    await interaction.editReply({
      files: [
        new AttachmentBuilder(png, {
          name: `${safeName}-eligibility-card.png`,
        }),
      ],
    });
  }

  async handle(interaction: ChatInputCommandInteraction): Promise<void> {
    try {
      if (interaction.commandName === 'player') {
        await this.handlePlayer(interaction);
        return;
      }

      const player = await this.deps.playerIdentityResolver.resolveByDiscordId(interaction.user.id);
      if (!player) {
        await interaction.reply({
          content: 'I could not find a Trackmania league profile linked to your Discord account.',
          ephemeral: true,
        });
        return;
      }

      if (interaction.commandName === 'queue') {
        const action = interaction.options.getSubcommand(true);
        const queueKey = interaction.options.getString('queue', true);

        if (action === 'join') {
          if (
            queueKey !== TM_SCRIM_RULES.casualQueue.key
            && player.division
            && player.division !== queueKey
          ) {
            await interaction.reply({
              content: `Your current division is ${player.division}. Join that division queue or the Casual queue.`,
              ephemeral: true,
            });
            return;
          }

          const result = await this.deps.queueService.join({
            leagueId: TM_LEAGUE_CONFIG.league.id,
            queueKey,
            playerId: player.playerId,
            discordUserId: interaction.user.id,
          });

          if (!result.formedScrim) {
            await interaction.reply({
              content: `${player.leagueName} joined the ${queueKey} queue.`,
              ephemeral: true,
            });
            return;
          }

          const mentions = result.formedScrim.participants
            .map((participant) => `<@${participant.discordUserId}>`)
            .join(' ');
          await interaction.reply({
            content: `Scrim formed for ${queueKey}: ${mentions}\nUse /checkin to confirm your spot.`,
          });
          return;
        }

        if (action === 'leave') {
          const removed = await this.deps.queueService.leave(
            TM_LEAGUE_CONFIG.league.id,
            queueKey,
            player.playerId,
          );
          await interaction.reply({
            content: removed
              ? `${player.leagueName} left the ${queueKey} queue.`
              : `You are not currently in the ${queueKey} queue.`,
            ephemeral: true,
          });
          return;
        }
      }

      if (interaction.commandName === 'checkin') {
        const scrim = await this.deps.queueService.checkInCurrent(
          TM_LEAGUE_CONFIG.league.id,
          player.playerId,
        );

        await interaction.reply({
          content: scrim.status === 'active'
            ? `Checked in. All players are ready and scrim ${scrim.id} is active.`
            : `Checked in to scrim ${scrim.id}.`,
          ephemeral: true,
        });
        return;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unexpected error';
      console.error(`Discord command ${interaction.commandName} failed:`, error);
      if (interaction.deferred) {
        await interaction.editReply({ content: message, files: [] });
      } else if (interaction.replied) {
        await interaction.followUp({ content: message, ephemeral: true });
      } else {
        await interaction.reply({ content: message, ephemeral: true });
      }
    }
  }
}
