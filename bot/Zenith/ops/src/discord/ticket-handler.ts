import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  ChannelType,
  Client,
  EmbedBuilder,
  StringSelectMenuBuilder,
  StringSelectMenuInteraction,
  ThreadAutoArchiveDuration,
  type Guild,
  type Message,
  type TextChannel,
} from 'discord.js';
import type {
  TicketingDiscordConfig,
  TicketTagDiscordConfig,
} from '../config/platform.js';
import { TicketApi, TicketApiError, type TicketRecord } from '../integrations/ticket-api.js';
import type {OpsServiceChannelResolver} from './service-channel-resolver.js';

const OPEN_BUTTON_ID = 'zenith-ticket:open';
const TAG_SELECT_PREFIX = 'zenith-ticket:tag:';
const CLOSE_BUTTON_PREFIX = 'zenith-ticket:close:';

function threadUrl(guildId: string, threadId: string): string {
  return `https://discord.com/channels/${guildId}/${threadId}`;
}

function safeThreadNamePart(value: string): string {
  const normalized = value
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return normalized.slice(0, 32) || 'member';
}

function hasCustomId(message: Message, customId: string): boolean {
  const rows = message.components as unknown as Array<{
    components?: Array<{ customId?: string }>;
  }>;
  return rows.some((row) =>
    row.components?.some((component) => component.customId === customId),
  );
}

function transcriptLine(message: Message): string[] {
  const stamp = new Date(message.createdTimestamp).toISOString();
  const author = `${message.author.tag} (${message.author.id})`;
  const content = message.content.trim() || '[no text content]';
  const lines = [`[${stamp}] ${author}: ${content}`];

  for (const attachment of message.attachments.values()) {
    lines.push(`  Attachment: ${attachment.name ?? 'attachment'} — ${attachment.url}`);
  }
  for (const sticker of message.stickers.values()) {
    lines.push(`  Sticker: ${sticker.name}`);
  }
  if (message.embeds.length > 0) {
    lines.push(`  Embeds: ${message.embeds.length}`);
  }
  return lines;
}

export class TicketHandler {
  constructor(
    private readonly client: Client,
    private readonly api: TicketApi,
    private readonly config: TicketingDiscordConfig,
    private readonly destinations?:OpsServiceChannelResolver,
  ) {}

  async ensurePanel(): Promise<void> {
    const channel = await this.openChannel();
    const recent = await channel.messages.fetch({ limit: 50 });
    const existing = recent.find(
      (message) => message.author.id === this.client.user?.id && hasCustomId(message, OPEN_BUTTON_ID),
    );

    if(this.destinations&&(await this.openChannel()).id!==channel.id)throw Error('ticket_parent_changed');
    const payload = {
      embeds: [this.panelEmbed()],
      components: [this.openButtonRow()],
    };
    if (existing) {
      await existing.edit(payload);
      return;
    }
    await channel.send(payload);
  }

  async handleButton(interaction: ButtonInteraction): Promise<boolean> {
    if (interaction.customId === OPEN_BUTTON_ID) {
      await this.beginOpen(interaction);
      return true;
    }

    if (interaction.customId.startsWith(CLOSE_BUTTON_PREFIX)) {
      const ticketNumber = Number(interaction.customId.slice(CLOSE_BUTTON_PREFIX.length));
      if (Number.isSafeInteger(ticketNumber) && ticketNumber > 0) {
        await this.closeTicket(interaction, ticketNumber);
      } else {
        await interaction.reply({ content: 'That ticket control is invalid.', ephemeral: true });
      }
      return true;
    }

    return false;
  }

  async handleStringSelection(interaction: StringSelectMenuInteraction): Promise<boolean> {
    if (!interaction.customId.startsWith(TAG_SELECT_PREFIX)) return false;

    const ownerId = interaction.customId.slice(TAG_SELECT_PREFIX.length);
    if (interaction.user.id !== ownerId) {
      await interaction.reply({
        content: 'Run the Open Ticket button yourself to create a ticket.',
        ephemeral: true,
      });
      return true;
    }

    const tag = this.config.tags.find((candidate) => candidate.id === interaction.values[0]);
    if (!tag) {
      await interaction.update({ content: 'That ticket type is no longer available.', components: [] });
      return true;
    }

    await interaction.deferUpdate();
    await this.createTicket(interaction, tag);
    return true;
  }

  private panelEmbed(): EmbedBuilder {
    return new EmbedBuilder()
      .setTitle('Zenith Support')
      .setDescription(
        [
          'Need help from league staff? Open a private ticket below.',
          '',
          'You will choose the ticket type first, then Zenith will create a private thread containing you and the relevant staff members.',
          '',
          'Please keep one issue per ticket so staff can keep the conversation and transcript organized.',
        ].join('\n'),
      );
  }

  private openButtonRow() {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(OPEN_BUTTON_ID)
        .setLabel('Open ticket')
        .setEmoji('📨')
        .setStyle(ButtonStyle.Success),
    );
  }

  private tagRow(ownerId: string) {
    const menu = new StringSelectMenuBuilder()
      .setCustomId(`${TAG_SELECT_PREFIX}${ownerId}`)
      .setPlaceholder('What do you need help with?')
      .setMinValues(1)
      .setMaxValues(1)
      .addOptions(
        this.config.tags.map((tag) => ({
          label: tag.label,
          value: tag.id,
          description: `Open a private ${tag.label} ticket`.slice(0, 100),
        })),
      );
    return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(menu);
  }

  private closeRow(ticketNumber: number) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`${CLOSE_BUTTON_PREFIX}${ticketNumber}`)
        .setLabel('Close ticket')
        .setStyle(ButtonStyle.Danger),
    );
  }

  private transcriptLinkRow(url: string) {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setLabel('Transcript')
        .setStyle(ButtonStyle.Link)
        .setURL(url),
    );
  }

  private async beginOpen(interaction: ButtonInteraction): Promise<void> {
    if (interaction.guildId !== this.config.guildId) {
      await interaction.reply({
        content: 'Tickets can only be opened in the Zenith league server.',
        ephemeral: true,
      });
      return;
    }

    if(this.destinations){
      await interaction.deferReply({ephemeral:true});
      try{const channel=await this.openChannel();if(interaction.channelId!==channel.id)throw Error('ticket_parent_changed');await interaction.editReply({content:'What do you need help with?',components:[this.tagRow(interaction.user.id)]});}
      catch{await interaction.editReply({content:'Ticket opening is unavailable or this panel is outdated.',components:[]});}
      return;
    }
    await interaction.reply({
      content: 'What do you need help with?',
      components: [this.tagRow(interaction.user.id)],
      ephemeral: true,
    });
  }

  private async guild(): Promise<Guild> {
    const guild =
      this.client.guilds.cache.get(this.config.guildId) ??
      (await this.client.guilds.fetch(this.config.guildId).catch(() => null));
    if (!guild) throw new Error(`Ticket guild ${this.config.guildId} is unavailable`);
    return guild;
  }

  private async openChannel(): Promise<TextChannel> {
    const guild = await this.guild();
    const channel = this.destinations?await this.destinations.resolve(guild,'ticket_parent',this.config.openChannelId):await guild.channels.fetch(this.config.openChannelId);
    if (!channel || channel.type !== ChannelType.GuildText) {
      throw new Error(`Ticket open channel ${this.config.openChannelId} must be a text channel`);
    }
    return channel;
  }

  private async transcriptChannel(): Promise<TextChannel> {
    const guild = await this.guild();
    const channel = this.destinations?await this.destinations.resolve(guild,'ticket_transcripts',this.config.transcriptChannelId):await guild.channels.fetch(this.config.transcriptChannelId);
    if (!channel || channel.type !== ChannelType.GuildText) {
      throw new Error(
        `Ticket transcript channel ${this.config.transcriptChannelId} must be a text channel`,
      );
    }
    return channel;
  }

  private async staffChannel(tag: TicketTagDiscordConfig): Promise<TextChannel | null> {
    if(this.destinations){
      try{return await this.destinations.resolve(await this.staffGuild(),'ticket_staff.'+tag.id,tag.staffChannelId,tag.staffRoleIds);}
      catch{console.error('Ticket staff destination unavailable');return null;}
    }
    const guild = await this.guild();
    const channel = await guild.channels.fetch(tag.staffChannelId).catch(() => null);
    return channel?.type === ChannelType.GuildText ? channel : null;
  }

  private async staffGuild(): Promise<Guild> {
    const guild =
      this.client.guilds.cache.get(this.config.staffGuildId) ??
      (await this.client.guilds.fetch(this.config.staffGuildId).catch(() => null));
    if (!guild) throw new Error(`Ticket staff guild ${this.config.staffGuildId} is unavailable`);
    return guild;
  }

  private async staffMemberIds(tag: TicketTagDiscordConfig): Promise<string[]> {
    const staffGuild = await this.staffGuild();
    const staffMembers = await staffGuild.members.fetch();
    const ticketGuild = await this.guild();
    const ids: string[] = [];

    for (const member of staffMembers.values()) {
      if (member.user.bot) continue;
      if (!tag.staffRoleIds.some((roleId) => member.roles.cache.has(roleId))) continue;
      const leagueMember = await ticketGuild.members.fetch(member.id).catch(() => null);
      if (leagueMember) ids.push(member.id);
    }

    return [...new Set(ids)];
  }

  private async isStaff(discordUserId: string, tag: TicketTagDiscordConfig): Promise<boolean> {
    const guild = await this.staffGuild();
    const member = await guild.members.fetch(discordUserId).catch(() => null);
    return Boolean(member && tag.staffRoleIds.some((roleId) => member.roles.cache.has(roleId)));
  }

  private async createTicket(
    interaction: StringSelectMenuInteraction,
    tag: TicketTagDiscordConfig,
  ): Promise<void> {
    let ticket: TicketRecord | null = null;
    try {
      const staffIds = await this.staffMemberIds(tag);
      if (staffIds.length === 0) {
        throw new Error(
          `No ${tag.label} staff members are available in both configured Discord servers`,
        );
      }

      const channel=await this.openChannel();
      if(this.destinations&&(interaction.guildId!==this.config.guildId||interaction.channelId!==channel.id))throw Error('ticket_parent_changed');
      ticket = await this.api.create({
        actorDiscordId: interaction.user.id,
        guildId: this.config.guildId,
        openerDiscordId: interaction.user.id,
        tag: tag.id,
        parentChannelId: channel.id,
      });

      if(this.destinations&&(await this.openChannel()).id!==channel.id)throw Error('ticket_parent_changed');
      const thread = await channel.threads.create({
        name: `ticket-${ticket.ticketNumber}-${safeThreadNamePart(interaction.user.username)}`,
        type: ChannelType.PrivateThread,
        autoArchiveDuration: ThreadAutoArchiveDuration.OneDay,
        invitable: false,
        reason: `Zenith ${tag.label} ticket #${ticket.ticketNumber}`,
      });

      await thread.members.add(interaction.user.id);
      const staffAdds = await Promise.allSettled(
        staffIds.map((staffId) => thread.members.add(staffId)),
      );
      const addedStaff = staffAdds.filter((result) => result.status === 'fulfilled').length;
      if (addedStaff === 0) {
        await thread.delete('No configured Zenith staff could be added to the private ticket');
        await this.api.fail({
          actorDiscordId: interaction.user.id,
          ticketNumber: ticket.ticketNumber,
          reason: 'no_staff_members_added_to_thread',
        }).catch(() => undefined);
        throw new Error('No configured staff could be added to the private thread');
      }

      ticket = await this.api.attachThread({
        actorDiscordId: interaction.user.id,
        ticketNumber: ticket.ticketNumber,
        threadId: thread.id,
      });

      await thread.send({
        content: `<@${interaction.user.id}>`,
        embeds: [
          new EmbedBuilder()
            .setTitle(`Ticket #${ticket.ticketNumber} — ${tag.label}`)
            .setDescription(
              'This is a private ticket between you and the relevant Zenith staff. Explain what you need help with and staff will respond here.',
            )
            .addFields(
              { name: 'Opened by', value: `<@${interaction.user.id}>`, inline: true },
              { name: 'Type', value: tag.label, inline: true },
            ),
        ],
        components: [this.closeRow(ticket.ticketNumber)],
        allowedMentions: { users: [interaction.user.id] },
      });

      const staffChannel = await this.staffChannel(tag);
      if (staffChannel) {
        await staffChannel.send({
          content: [
            `**New ${tag.label} Ticket #${ticket.ticketNumber}**`,
            `Opened by: <@${interaction.user.id}> (${interaction.user.id})`,
            `Private ticket: ${threadUrl(this.config.guildId, thread.id)}`,
            '',
            'Use this channel for internal discussion; send the player-facing response in the private ticket.',
          ].join('\n'),
          allowedMentions: { parse: [] },
        }).catch(() => {
          console.error('Ticket staff-channel notification failed');
        });
      }

      await interaction.editReply({
        content: `Ticket #${ticket.ticketNumber} is open: ${threadUrl(this.config.guildId, thread.id)}`,
        components: [],
      });
    } catch (error) {
      if (error instanceof TicketApiError && error.code === 'ticket_already_open') {
        const existing = error.ticket;
        const location = existing?.threadId
          ? ` ${threadUrl(this.config.guildId, existing.threadId)}`
          : '';
        await interaction.editReply({
          content: `You already have Ticket #${existing?.ticketNumber ?? '?'} open.${location}`,
          components: [],
        });
        return;
      }

      if (ticket?.status === 'creating') {
        await this.api.fail({
          actorDiscordId: interaction.user.id,
          ticketNumber: ticket.ticketNumber,
          reason: error instanceof Error ? error.message : String(error),
        }).catch(() => undefined);
      }
      console.error('Ticket creation failed', error);
      await interaction.editReply({
        content: 'Zenith could not create your private ticket. Please try again shortly or contact staff directly.',
        components: [],
      });
    }
  }

  private async collectTranscript(thread: any, ticket: TicketRecord, tagLabel: string) {
    const messages: Message[] = [];
    let before: string | undefined;

    while (true) {
      const batch = await thread.messages.fetch({ limit: 100, ...(before ? { before } : {}) });
      if (batch.size === 0) break;
      messages.push(...batch.values());
      if (batch.size < 100) break;
      before = batch.last()?.id;
      if (!before) break;
    }

    messages.sort((left, right) => left.createdTimestamp - right.createdTimestamp);
    const participantIds = [...new Set(messages.map((message) => message.author.id))];
    const header = [
      `Zenith Ticket #${ticket.ticketNumber}`,
      `Type: ${tagLabel}`,
      `Opened by: ${ticket.openerDiscordId}`,
      `Thread: ${ticket.threadId ?? 'unknown'}`,
      `Created: ${new Date(ticket.createdAt * 1000).toISOString()}`,
      `Messages: ${messages.length}`,
      `Participants: ${participantIds.join(', ') || 'none'}`,
      '',
      '--- Transcript ---',
      '',
    ];

    const body = messages.flatMap((message) => [...transcriptLine(message), '']);
    return {
      text: [...header, ...body].join('\n'),
      messageCount: messages.length,
      participantIds,
    };
  }

  private async closeTicket(interaction: ButtonInteraction, ticketNumber: number): Promise<void> {
    await interaction.deferReply({ ephemeral: true });

    try {
      const ticket = await this.api.get(interaction.user.id, ticketNumber);
      if (ticket.status !== 'open' || !ticket.threadId) {
        await interaction.editReply('That ticket is no longer open.');
        return;
      }
      if (interaction.channelId !== ticket.threadId) {
        await interaction.editReply('That close control does not belong to this ticket thread.');
        return;
      }

      const tag = this.config.tags.find((candidate) => candidate.id === ticket.tag);
      if (!tag) {
        await interaction.editReply('That ticket type is no longer configured. Contact an administrator.');
        return;
      }

      const allowed =
        interaction.user.id === ticket.openerDiscordId ||
        (await this.isStaff(interaction.user.id, tag));
      if (!allowed) {
        await interaction.editReply('Only the ticket opener or assigned Zenith staff can close this ticket.');
        return;
      }

      const channel = interaction.channel;
      if (!channel?.isThread()) {
        await interaction.editReply('Zenith could not read this ticket thread.');
        return;
      }

      const transcript = await this.collectTranscript(channel, ticket, tag.label);
      const transcriptChannel = await this.transcriptChannel();
      const logMessage = await transcriptChannel.send({
        embeds: [
          new EmbedBuilder()
            .setTitle(`Ticket #${ticket.ticketNumber} in Zenith`)
            .addFields(
              { name: 'Type', value: tag.label, inline: true },
              { name: 'Created by', value: `<@${ticket.openerDiscordId}>`, inline: true },
              { name: 'Closed by', value: `<@${interaction.user.id}>`, inline: true },
              { name: 'Messages', value: String(transcript.messageCount), inline: true },
              {
                name: 'Participants',
                value:
                  transcript.participantIds.map((id) => `<@${id}>`).join(' ') || 'No participants',
              },
            ),
        ],
        files: [
          new AttachmentBuilder(Buffer.from(transcript.text, 'utf8'), {
            name: `zenith-ticket-${ticket.ticketNumber}.txt`,
          }),
        ],
        allowedMentions: { parse: [] },
      });

      const transcriptUrl = logMessage.url;
      await logMessage.edit({ components: [this.transcriptLinkRow(transcriptUrl)] });

      await this.api.close({
        actorDiscordId: interaction.user.id,
        ticketNumber,
        transcriptChannelId: transcriptChannel.id,
        transcriptMessageId: logMessage.id,
        transcriptUrl,
      });

      await channel.send({
        content: `Ticket #${ticket.ticketNumber} closed by <@${interaction.user.id}>. A transcript has been saved for staff.`,
        allowedMentions: { users: [interaction.user.id] },
      });
      await channel.setLocked(true, `Zenith ticket #${ticket.ticketNumber} closed`);
      await channel.setArchived(true, `Zenith ticket #${ticket.ticketNumber} closed`);

      await interaction.editReply(
        `Ticket #${ticket.ticketNumber} is closed and the transcript has been saved.`,
      );
    } catch (error) {
      console.error(`Ticket #${ticketNumber} close failed`, error);
      const message =
        error instanceof TicketApiError && error.code === 'ticket_not_found'
          ? 'Zenith could not find that ticket record.'
          : 'Zenith could not close this ticket cleanly. It has been left open so staff can try again.';
      await interaction.editReply(message);
    }
  }
}
