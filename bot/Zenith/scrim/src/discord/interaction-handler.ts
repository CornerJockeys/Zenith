import {isConfiguredScrimGuild,formatScrimState} from './scrim-presentation.js';
import {formatPlayerEconomy} from './player-economy.js';
import {ScrimNavigation,showScrimView,isScrimNavigationId,type ScrimView} from './scrim-navigation.js';
import type {
  AutocompleteInteraction,
  ButtonInteraction,
  ChatInputCommandInteraction,
} from 'discord.js';
import {formatScrimContext} from './scrim-context.js';
import type {ScrimAttachment} from './scrim-attachment.js';
import type {PlayerEconomySummary,ScrimArchiveAck,ScrimHistoryPage,ScrimPerformanceCard,ScrimOwnedReceipt,ScrimParticipantContext} from '../integrations/scrim-coordinator-client.js';
import { formatPlayerSessionStatus } from './player-session-status.js';
import type { PlayerSessionStatus } from '../persistence/player-session-status.js';
import type { EligibilityRepository } from '../core/contracts.js';
import type { PlayerIdentityResolver } from '../core/player-identity.js';
import type { PlayerProfileProvider } from '../core/player-profile.js';
import { QueueService } from '../core/queue-service.js';
import { TM_LEAGUE_CONFIG } from '../generated/league-config.generated.js';
import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';
import type {DevelopmentQueueConfig} from '../config/development-queue.js';

export interface InteractionHandlerDeps {
  queueService: QueueService;
  developmentQueue?: DevelopmentQueueConfig;
  recordingGuildIds: readonly string[];
  playerEconomy: (playerId:string,discordId:string,division:string|null)=>Promise<PlayerEconomySummary>;
  playerCard: (scrimId:string,playerId:string,discordId:string)=>Promise<ScrimPerformanceCard>;
  playerHistory: (playerId:string,discordId:string,cursor:string|null)=>Promise<ScrimHistoryPage>;
  submitRecording: (id:string,playerId:string,discordId:string,interactionId:string,file:ScrimAttachment)=>Promise<ScrimArchiveAck>;
  ownedReceipt: (id:string,playerId:string,discordId:string)=>Promise<ScrimOwnedReceipt>;
  readScrimContext: (scrimId:string,playerId:string,discordId:string)=>Promise<ScrimParticipantContext>;
  readPlayerSessionStatus: (leagueId: string, playerId: string, discordId: string) => Promise<PlayerSessionStatus>;
  playerIdentityResolver: PlayerIdentityResolver;
  playerProfileProvider: PlayerProfileProvider;
  eligibilityRepository: EligibilityRepository;
}

export class InteractionHandler {
  private readonly navigation=new ScrimNavigation();
  constructor(private readonly deps: InteractionHandlerDeps) {}

  async handleButton(interaction:ButtonInteraction):Promise<void>{
    if(!isScrimNavigationId(interaction.customId))return;
    const guildId=interaction.guildId;
    if(!guildId||!isConfiguredScrimGuild(guildId,this.deps.recordingGuildIds)){await interaction.reply({content:'Use this control in a configured Zenith server.',ephemeral:true});return;}
    await interaction.deferUpdate();
    let owner;
    try{owner=await this.deps.playerIdentityResolver.resolveByDiscordId(interaction.user.id);}catch{}
    if(!owner||owner.discordId!==interaction.user.id){await interaction.followUp({content:'Your linked player identity could not be confirmed.',ephemeral:true});return;}
    const scope={guildId,messageId:interaction.message.id,playerId:owner.playerId};
    const target=this.navigation.take(interaction.customId,scope);
    if(!target){await interaction.followUp({content:'This control expired or is no longer current. Use /queue history or /queue card again.',ephemeral:true});return;}
    try{await showScrimView(interaction,this.deps,this.navigation,scope,interaction.user.id,target.view,target.expiresAt);}
    catch{await interaction.editReply({content:'This scrim view is no longer available. Use /queue history or /queue card again.',components:[],attachments:[],allowedMentions:{parse:[]}});}
  }

  async handleAutocomplete(interaction: AutocompleteInteraction): Promise<void> {
    if (interaction.commandName !== 'player') return;
    if(!isConfiguredScrimGuild(interaction.guildId,this.deps.recordingGuildIds)){await interaction.respond([]);return;}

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
    } catch {
      console.error('Player autocomplete unavailable');
      await interaction.respond([]);
    }
  }

  private async handlePlayer(interaction: ChatInputCommandInteraction): Promise<void> {
    const leagueName = interaction.options.getString('name', true).trim();
    await interaction.deferReply();

    const profile = await this.deps.playerProfileProvider.getByLeagueName(leagueName);
    if (!profile) {
      await interaction.editReply(`No Zenith Trackmania player was found for **${leagueName}**.`);
      return;
    }

    const details = [
      `**${profile.leagueName}**`,
      profile.tmName ? `Trackmania: ${profile.tmName}` : null,
      profile.team ? `Team: ${profile.team}` : null,
      profile.division ? `Division: ${profile.division}` : null,
      'For your own current eligibility and salary, use /queue eligibility.',
      '',
      'Zenith player-card presentation is not configured yet.',
    ].filter((value): value is string => value !== null);

    await interaction.editReply({content:details.join('\n'),allowedMentions:{parse:[]}});
  }

  async handle(interaction: ChatInputCommandInteraction): Promise<void> {
    try {
      if(!['queue','checkin','player'].includes(interaction.commandName))return;
      if(!isConfiguredScrimGuild(interaction.guildId,this.deps.recordingGuildIds)){await interaction.reply({content:'Use this command in a configured Zenith server.',ephemeral:true});return;}
      if (interaction.commandName === 'player') {
        await this.handlePlayer(interaction);
        return;
      }

      if(interaction.commandName==='queue'&&['submit','receipt','history','card','eligibility'].includes(interaction.options.getSubcommand(true))){
        await interaction.deferReply({ephemeral:true});
        const action=interaction.options.getSubcommand(true);
        try{
          const owner=await this.deps.playerIdentityResolver.resolveByDiscordId(interaction.user.id);
          if(!owner||owner.discordId!==interaction.user.id){await interaction.editReply('Your linked player identity could not be confirmed.');return;}
          if(action==='eligibility'){
            const v=await this.deps.playerEconomy(owner.playerId,interaction.user.id,interaction.options.getString('division'));
            await interaction.editReply({content:formatPlayerEconomy(v),allowedMentions:{parse:[]}});
          }else if(action==='card'||action==='history'){
            const view:ScrimView=action==='card'
              ?{kind:'card',sessionId:interaction.options.getString('session',true),map:interaction.options.getInteger('map'),history:[null]}
              :{kind:'history',history:[interaction.options.getString('cursor')]};
            const message=await interaction.fetchReply();
            await showScrimView(interaction,this.deps,this.navigation,{guildId:interaction.guildId!,messageId:message.id,playerId:owner.playerId},interaction.user.id,view);
          }else if(action==='submit'){
            const id=interaction.options.getString('session',true),file=interaction.options.getAttachment('file',true);
            const v=await this.deps.submitRecording(id,owner.playerId,interaction.user.id,interaction.id,file);
            await interaction.editReply({content:['Original scrim recording archived.','Receipt: `'+v.receiptId+'`','SHA-256: '+v.sha256,'Bytes: '+v.byteLength,'Processing queued; archival does not establish competitive credit. Keep the original file. Use /queue receipt.'].join('\n'),allowedMentions:{parse:[]}});
          }else{
            const id=interaction.options.getString('receipt',true),v=await this.deps.ownedReceipt(id,owner.playerId,interaction.user.id);
            await interaction.editReply({content:['Your scrim recording receipt: '+v.receipt.receiptId,'Scrim: '+v.sessionId+' ('+formatScrimState(v.sessionStatus)+')','Source: '+formatScrimState(v.receipt.source),'Archive: '+formatScrimState(v.receipt.archiveState)+' (body not reverified by status lookup)','Processing: '+formatScrimState(v.receipt.processingState),'Review: '+formatScrimState(v.progress.reviewState),'Competitive credit not confirmed.'].join('\n'),allowedMentions:{parse:[]}});
          }
        }catch{await interaction.editReply(action==='submit'?'Recording upload not confirmed. Check the scrim ID and JSON attachment (maximum 5 MiB), keep the original file and contact staff or retry.':action==='history'?'History unavailable. Try /queue history without a cursor.':action==='card'?'Scrim card unavailable to your linked identity or current scope.':action==='eligibility'?'Eligibility or salary unavailable. Check your configured season and division or try again.':'Receipt unavailable to your linked identity or current scope.');}
        return;
      }

      if(interaction.commandName==='queue'&&interaction.options.getSubcommand(true)==='room'){
        await interaction.deferReply({ephemeral:true});
        try{
          const owner=await this.deps.playerIdentityResolver.resolveByDiscordId(interaction.user.id);
          if(!owner||owner.discordId!==interaction.user.id){await interaction.editReply('Your linked player identity could not be confirmed.');return;}
          const id=interaction.options.getString('session',true);
          if(!/^[A-Za-z0-9._:-]{1,120}$/.test(id)){await interaction.editReply('Invalid scrim ID. Use /queue status.');return;}
          const v=await this.deps.readScrimContext(id,owner.playerId,interaction.user.id);
          await interaction.editReply({content:formatScrimContext(v),allowedMentions:{parse:[]}});
        }catch{await interaction.editReply('Scrim context is unavailable or not associated with your linked identity.');}
        return;
      }

      if (interaction.commandName === 'queue' && interaction.options.getSubcommand(true) === 'status') {
        await interaction.deferReply({ ephemeral: true });
        try {
          const owner = await this.deps.playerIdentityResolver.resolveByDiscordId(interaction.user.id);
          if (!owner || owner.discordId !== interaction.user.id) {
            await interaction.editReply('I could not confirm your linked Zenith Trackmania profile.');
            return;
          }
          const snapshot = await this.deps.readPlayerSessionStatus(TM_LEAGUE_CONFIG.league.id, owner.playerId, interaction.user.id);
          await interaction.editReply({content: formatPlayerSessionStatus(snapshot, TM_SCRIM_RULES.enabled||Boolean(this.deps.developmentQueue)), allowedMentions: {parse: []}});
        } catch {
          console.error('Scrim player status unavailable');
          await interaction.editReply('Your scrim status is temporarily unavailable. Please try again.');
        }
        return;
      }

      // A queue/check-in may perform multiple PostgreSQL and coordinator reads.
      // Acknowledge the interaction before network I/O to avoid Discord's 3s expiry.
      // The acknowledgement and ordinary errors remain private. A successfully
      // formed scrim gets a separate bounded public follow-up for participants.
      await interaction.deferReply({ephemeral:true});
      const player = await this.deps.playerIdentityResolver.resolveByDiscordId(interaction.user.id);
      if (!player||player.discordId!==interaction.user.id) {
        await interaction.editReply({
          content: 'I could not find a Zenith Trackmania profile linked to your Discord account.',
        });
        return;
      }

      if (interaction.commandName === 'queue') {
        if (!TM_SCRIM_RULES.enabled&&!this.deps.developmentQueue) {
          await interaction.editReply({
            content: 'Zenith scrim queues are not configured yet.',
          });
          return;
        }

        const action = interaction.options.getSubcommand(true);
        const queueKey = interaction.options.getString('queue', true);
        if(this.deps.developmentQueue&&queueKey!==this.deps.developmentQueue.queueKey){await interaction.editReply({content:'Only the isolated development queue is available.'});return;}

        if (action === 'join' || action === 'retry') {
          if (
            queueKey !== this.deps.developmentQueue?.queueKey
            && queueKey !== TM_SCRIM_RULES.casualQueue.key
            && player.division
            && player.division !== queueKey
          ) {
            await interaction.editReply({
              content: `Your current division is ${player.division}. Join that division queue or the Casual queue.`,
              });
            return;
          }

          const input={leagueId:TM_LEAGUE_CONFIG.league.id,queueKey,playerId:player.playerId,discordUserId:interaction.user.id};
          const joined=action==='join'?await this.deps.queueService.join(input):null;
          const formed=joined?joined.formedScrim:await this.deps.queueService.retryFormation(input);
          const p=joined?.queueProgress;

          if (!formed) {
            await interaction.editReply({
              content: action==='retry' ? 'No scrim formed. Use /queue status to check your existing entry.' : `${player.leagueName} joined the ${queueKey} queue${p?` — ${p.players}/${p.capacity} players`:''}.${p&&p.players===p.capacity?' Waiting for formation.':p?'':' Check /queue status.'}`,
              });
            return;
          }

          const mentions = formed.participants
            .map((participant) => `<@${participant.discordUserId}>`)
            .join(' ');
          const included=formed.participants.some(p=>p.discordUserId===interaction.user.id);
          await interaction.editReply({content:included?`Scrim ${formed.id} formed — ${formed.participants.length}/${p?.capacity??formed.participants.length}. Use /checkin to confirm your spot.`:'A scrim formed for an earlier group. Use /queue status to check your entry.',allowedMentions:{parse:[]}});
          try {
            await interaction.followUp({content:`Scrim formed for ${queueKey}: ${mentions}\nUse /checkin to confirm your spot.`,ephemeral:false,allowedMentions:{parse:[],users:formed.participants.map(p=>p.discordUserId)}});
          } catch {console.error('Scrim formation notice unavailable; session remains formed.');}
          return;
        }

        if (action === 'leave') {
          const removed = await this.deps.queueService.leave(
            TM_LEAGUE_CONFIG.league.id,
            queueKey,
            player.playerId,
          );
          await interaction.editReply({
            content: removed
              ? `${player.leagueName} left the ${queueKey} queue.`
              : `You are not currently in the ${queueKey} queue.`,
          });
          return;
        }
      }

      if (interaction.commandName === 'checkin') {
        if (!TM_SCRIM_RULES.enabled&&!this.deps.developmentQueue) {
          await interaction.editReply({
            content: 'Zenith scrim queues are not configured yet.',
          });
          return;
        }

        const scrim = await this.deps.queueService.checkInCurrent(
          TM_LEAGUE_CONFIG.league.id,
          player.playerId,
          interaction.user.id,
        );

        await interaction.editReply({
          content: scrim.status === 'active'
            ? `Checked in. All players are ready and scrim ${scrim.id} is active in the coordinator.`
            : scrim.status === 'cancelled'
              ? 'This scrim was cancelled before check-in could complete.'
              : scrim.status === 'checkin' && scrim.participants.some(p => p.playerId === player.playerId && p.checkedInAt)
                ? `Checked in to scrim ${scrim.id}.`
                : 'Check-in could not be confirmed. Use /queue status.',
        });
        return;
      }
    } catch {
      const message = 'The Zenith command could not be confirmed. Use /queue status to check the current state or contact staff.';
      console.error('Zenith scrim command unavailable');
      if (interaction.deferred) {
        await interaction.editReply({ content: message, components:[], attachments:[], allowedMentions:{parse:[]} });
      } else if (interaction.replied) {
        await interaction.followUp({ content: message, ephemeral: true });
      } else {
        await interaction.reply({ content: message, ephemeral: true });
      }
    }
  }
}
