import { SlashCommandBuilder } from 'discord.js';

const tmidAssignmentChoices = [
  { name: 'Next TMID', value: 'next' },
  { name: 'Specific TMID', value: 'specific' },
] as const;

export const commandDefinitions = [
  new SlashCommandBuilder()
    .setName('player')
    .setDescription('Manage Zenith player records')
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
        )
        .addSubcommand((subcommand) =>
          subcommand
            .setName('other')
            .setDescription('Register someone else')
            .addStringOption((option) =>
              option
                .setName('tmio')
                .setDescription('Trackmania.io player profile link')
                .setRequired(true),
            )
            .addStringOption((option) =>
              option
                .setName('tmid_assignment')
                .setDescription('Use the next TMID or assign a specific one')
                .setRequired(true)
                .addChoices(...tmidAssignmentChoices),
            )
            .addUserOption((option) =>
              option
                .setName('user')
                .setDescription('Discord user to register'),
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
            )
            .addIntegerOption((option) =>
              option
                .setName('tmid_number')
                .setDescription('Numeric TMID to assign when Specific TMID is selected')
                .setMinValue(1),
            ),
        ),
    )
    .addSubcommandGroup((group) =>
      group
        .setName('unregister')
        .setDescription('Remove a Zenith player registration')
        .addSubcommand((subcommand) =>
          subcommand
            .setName('self')
            .setDescription('Unregister yourself'),
        )
        .addSubcommand((subcommand) =>
          subcommand
            .setName('other')
            .setDescription('Unregister someone else')
            .addUserOption((option) =>
              option
                .setName('user')
                .setDescription('Discord user to unregister'),
            )
            .addStringOption((option) =>
              option
                .setName('tmid')
                .setDescription('Zenith TMID, for example TM12'),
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
        )
        .addSubcommand((subcommand) =>
          subcommand
            .setName('other')
            .setDescription('Refresh and sync another player nickname')
            .addUserOption((option) =>
              option
                .setName('user')
                .setDescription('Discord user to sync'),
            )
            .addStringOption((option) =>
              option
                .setName('tmid')
                .setDescription('Zenith TMID, for example TM12'),
            ),
        ),
    )
    .addSubcommandGroup((group) =>
      group
        .setName('tmid')
        .setDescription('Manage Zenith TMID assignment')
        .addSubcommand((subcommand) =>
          subcommand
            .setName('set-next')
            .setDescription('Set the next TMID number to assign')
            .addIntegerOption((option) =>
              option
                .setName('number')
                .setDescription('Numeric part of the next TMID, for example 1 for TM1')
                .setMinValue(1)
                .setRequired(true),
            ),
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
