import { SlashCommandBuilder } from 'discord.js';

const registrationTargetChoices = [
  { name: 'Myself', value: 'self' },
  { name: 'Someone else', value: 'other' },
] as const;

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName('player')
    .setDescription('Manage Zenith player records')
    .addSubcommand((subcommand) =>
      subcommand
        .setName('register')
        .setDescription('Register a Trackmania player')
        .addStringOption((option) =>
          option
            .setName('who')
            .setDescription('Are you registering yourself or someone else?')
            .setRequired(true)
            .addChoices(...registrationTargetChoices),
        )
        .addStringOption((option) =>
          option
            .setName('tmio')
            .setDescription('Trackmania.io player profile link')
            .setRequired(true),
        )
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('Discord user when registering someone else'),
        )
        .addStringOption((option) =>
          option
            .setName('discord_id')
            .setDescription('Discord user ID when the person cannot be selected'),
        )
        .addStringOption((option) =>
          option
            .setName('discord_name')
            .setDescription('Discord name when discord_id is entered manually'),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('unregister')
        .setDescription('Remove a Zenith player registration')
        .addStringOption((option) =>
          option
            .setName('who')
            .setDescription('Are you unregistering yourself or someone else?')
            .setRequired(true)
            .addChoices(...registrationTargetChoices),
        )
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('Discord user when unregistering someone else'),
        )
        .addStringOption((option) =>
          option
            .setName('tmid')
            .setDescription('Zenith TMID when unregistering someone else, for example TM12'),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName('show')
        .setDescription('Show a registered player record')
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('Discord user; omit both options to look up yourself'),
        )
        .addStringOption((option) =>
          option
            .setName('tmid')
            .setDescription('Zenith TMID, for example TM12'),
        ),
    ),
].map((command) => command.toJSON());
