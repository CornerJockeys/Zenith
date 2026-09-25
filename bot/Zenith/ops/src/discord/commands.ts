import { SlashCommandBuilder } from 'discord.js';

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName('player')
    .setDescription('Zenith player tools')
    .addSubcommandGroup((group) =>
      group
        .setName('register')
        .setDescription('Register a Trackmania player')
        .addSubcommand((subcommand) =>
          subcommand
            .setName('self')
            .setDescription('Register yourself')
            .addStringOption((option) =>
              option
                .setName('tmio')
                .setDescription('Your Trackmania.io player profile link')
                .setRequired(true),
            ),
        ),
    )
    .addSubcommandGroup((group) =>
      group
        .setName('nickname')
        .setDescription('Sync Discord nicknames to Trackmania names')
        .addSubcommand((subcommand) =>
          subcommand
            .setName('self')
            .setDescription('Refresh your Trackmania name and sync your Discord nickname'),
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
