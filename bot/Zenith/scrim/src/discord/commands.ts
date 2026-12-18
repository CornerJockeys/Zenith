import { SlashCommandBuilder } from 'discord.js';
import { TM_LEAGUE_CONFIG } from '../generated/league-config.generated.js';
import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';
import {DEVELOPMENT_QUEUE_KEY} from '../config/development-queue.js';

function queueChoices(): Array<{ name: string; value: string }> {
  const divisionChoices: Array<{ name: string; value: string }> = TM_SCRIM_RULES.queueDivisionOrder.map((key) => ({
    name: TM_LEAGUE_CONFIG.divisions.divisions[key]?.displayName ?? key,
    value: key,
  }));

  // Only an explicitly configured isolated test command inventory advertises the development queue.
  if(process.env.ZENITH_COMPETITION_ENVIRONMENT==='testing'&&process.env.SCRIM_DEVELOPMENT_MAPS_JSON?.trim()){
    divisionChoices.push({name:'Development 2v2 (testing only)',value:DEVELOPMENT_QUEUE_KEY});
  }
  if (TM_SCRIM_RULES.casualQueue.enabled) {
    divisionChoices.push({
      name: TM_SCRIM_RULES.casualQueue.label,
      value: TM_SCRIM_RULES.casualQueue.key,
    });
  }

  return divisionChoices;
}

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName('queue')
    .setDescription('Zenith scrim queues, room context, recordings, history and eligibility')
    .addSubcommand(subcommand=>subcommand.setName('submit').setDescription('Submit your scrim JSON recording')
      .addStringOption(option=>option.setName('session').setDescription('Scrim ID').setRequired(true).setMaxLength(120))
      .addAttachmentOption(option=>option.setName('file').setDescription('Original JSON recording (max 5 MiB)').setRequired(true)))
    .addSubcommand(subcommand=>subcommand.setName('eligibility').setDescription('View your eligibility and assigned salary')
      .addStringOption(option=>option.setName('division').setDescription('Configured division; omit to list divisions').setMaxLength(96).setRequired(false)))
    .addSubcommand(subcommand=>subcommand.setName('card').setDescription('View your reviewed scrim performance')
      .addStringOption(option=>option.setName('session').setDescription('Scrim ID from /queue history').setRequired(true).setMaxLength(120))
      .addIntegerOption(option=>option.setName('map').setDescription('Optional map occurrence (1–32)').setMinValue(1).setMaxValue(32).setRequired(false)))
    .addSubcommand(subcommand=>subcommand.setName('history').setDescription('View your recent registered scrims')
      .addStringOption(option=>option.setName('cursor').setDescription('Continuation code for older scrims').setRequired(false).setMaxLength(512)))
    .addSubcommand(subcommand=>subcommand.setName('receipt').setDescription('View your own recording receipt')
      .addStringOption(option=>option.setName('receipt').setDescription('Recording receipt ID').setRequired(true).setMinLength(64).setMaxLength(64)))
    .addSubcommand(subcommand=>subcommand.setName('room').setDescription('View your registered scrim room context')
      .addStringOption(option=>option.setName('session').setDescription('Scrim ID from /queue status').setRequired(true).setMaxLength(120)))
    .addSubcommand((subcommand) =>
      subcommand.setName('status').setDescription('View your current queue and scrim status'),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('join')
        .setDescription('Join a scrim queue')
        .addStringOption((option) =>
          option
            .setName('queue')
            .setDescription('Queue to join')
            .setRequired(true)
            .addChoices(...queueChoices()),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand.setName('retry').setDescription('Retry formation from your existing queue entry')
        .addStringOption(option=>option.setName('queue').setDescription('Queue to retry').setRequired(true).addChoices(...queueChoices())),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('leave')
        .setDescription('Leave a scrim queue')
        .addStringOption((option) =>
          option
            .setName('queue')
            .setDescription('Queue to leave')
            .setRequired(true)
            .addChoices(...queueChoices()),
        ),
    ),
  new SlashCommandBuilder()
    .setName('checkin')
    .setDescription('Check in to your current scrim'),
  new SlashCommandBuilder()
    .setName('player')
    .setDescription('View a registered player text profile')
    .addStringOption((option) =>
      option
        .setName('name')
        .setDescription('League player name')
        .setRequired(true)
        .setAutocomplete(true),
    ),
].map((command) => command.toJSON());
