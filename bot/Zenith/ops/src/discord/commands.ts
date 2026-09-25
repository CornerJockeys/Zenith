import { SlashCommandBuilder } from 'discord.js';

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
            .setName('tmio')
            .setDescription('Trackmania.io player profile link')
            .setRequired(true),
        )
        .addUserOption((option) =>
          option
            .setName('user')
            .setDescription('Discord user to register; omit to register yourself'),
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
