import type { ChatInputCommandInteraction } from 'discord.js';
import type { PlayerIdentityResolver } from '../core/player-identity.js';
import { QueueService } from '../core/queue-service.js';
import { TM_LEAGUE_CONFIG } from '../generated/league-config.generated.js';
import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';

export interface InteractionHandlerDeps {
  queueService: QueueService;
  playerIdentityResolver: PlayerIdentityResolver;
}

export class InteractionHandler {
  constructor(private readonly deps: InteractionHandlerDeps) {}

  async handle(interaction: ChatInputCommandInteraction): Promise<void> {
    try {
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
      if (interaction.replied || interaction.deferred) {
        await interaction.followUp({ content: message, ephemeral: true });
      } else {
        await interaction.reply({ content: message, ephemeral: true });
      }
    }
  }
}
