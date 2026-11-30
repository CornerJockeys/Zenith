import {formatPlayerEconomy} from './player-economy.js';
import {renderScrimCardPng} from '../community-card/scrim-render.js';
import type {
  AutocompleteInteraction,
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

export interface InteractionHandlerDeps {
  queueService: QueueService;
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

    await interaction.editReply(details.join('\n'));
  }

  async handle(interaction: ChatInputCommandInteraction): Promise<void> {
    try {
      if (interaction.commandName === 'player') {
        await this.handlePlayer(interaction);
        return;
      }

      if(interaction.commandName==='queue'&&['submit','receipt','history','card','eligibility'].includes(interaction.options.getSubcommand(true))){
        await interaction.deferReply({ephemeral:true});
        const action=interaction.options.getSubcommand(true);
        try{
          if(!interaction.guildId||!this.deps.recordingGuildIds.includes(interaction.guildId)){await interaction.editReply('Use this command in a configured Zenith server.');return;}
          const owner=await this.deps.playerIdentityResolver.resolveByDiscordId(interaction.user.id);
          if(!owner||owner.discordId!==interaction.user.id){await interaction.editReply('Your linked player identity could not be confirmed.');return;}
          if(action==='eligibility'){
            const v=await this.deps.playerEconomy(owner.playerId,interaction.user.id,interaction.options.getString('division'));
            await interaction.editReply({content:formatPlayerEconomy(v),allowedMentions:{parse:[]}});
          }else if(action==='card'){
            const v=await this.deps.playerCard(interaction.options.getString('session',true),owner.playerId,interaction.user.id);
            const lines=['**Your scrim performance**','Scrim: '+v.sessionId,'Status: '+v.state];
            const tmid=Number(owner.playerId.slice(2));
            const map=interaction.options.getInteger('map');
            if(v.performance&&map!==null&&(map<1||map>v.performance.maps.length)){await interaction.editReply('Map occurrence unavailable. Choose 1–'+v.performance.maps.length+'.');return;}
            if(v.performance){
              lines.push('Reviewed candidate (not official)','Team A: '+v.performance.sidePoints.A+' · Team B: '+v.performance.sidePoints.B);
              const own=v.performance.players.find(p=>p.tmidNumber===tmid);
              if(own)lines.push('Personal score: '+own.points+' pts');
              const time=(ms:number|null)=>ms===null?'Unavailable':Math.floor(ms/60000)+':'+String(Math.floor(ms/1000)%60).padStart(2,'0')+'.'+String(ms%1000).padStart(3,'0');
              const maps=map===null?v.performance.maps.slice(0,12):v.performance.maps.slice(map-1,map);
              for(const m of maps){const p=m.players.find(x=>x.tmidNumber===tmid);if(p)lines.push('Map '+(m.mapIndex+1)+': '+p.points+' pts · Best reported time: '+time(p.bestTimeMs));}
              if(map===null&&v.performance.maps.length>maps.length)lines.push('Choose a map occurrence with /queue card session map for additional detail.');
            }else lines.push('Performance statistics not currently available.');
            lines.push('No official scoring or competitive credit confirmed.');
            let png:Buffer|null=null;
            if(v.performance){try{png=await renderScrimCardPng(v,tmid,map);}catch{lines.push('Graphical card unavailable; text summary shown.');}}
            await interaction.editReply({content:lines.join('\n'),...(png?{files:[{attachment:png,name:'zenith-scrim-'+(map===null?'overview':'map-'+map)+'.png',description:'Reviewed scrim candidate, not official scoring. Personal points and map detail in message.'}]}:{}),allowedMentions:{parse:[]}});
          }else if(action==='history'){
            const page=await this.deps.playerHistory(owner.playerId,interaction.user.id,interaction.options.getString('cursor'));
            const lines=['**Your recent scrims**',...page.sessions.map(r=>'<t:'+r.createdAt+':d> · '+r.queueKey+' · '+r.status+'\nScrim: `'+r.sessionId+'`\nEvidence: '+r.evidenceState+' · Review: '+r.reviewState)];
            if(!page.sessions.length)lines.push('No registered scrims found on this page.');
            if(page.nextCursor)lines.push('Older scrims: use /queue history cursor with this code (expires after 5 minutes):\n`'+page.nextCursor+'`');
            lines.push('Registration and evidence status do not establish played results or competitive credit.');
            await interaction.editReply({content:lines.join('\n\n'),allowedMentions:{parse:[]}});
          }else if(action==='submit'){
            const id=interaction.options.getString('session',true),file=interaction.options.getAttachment('file',true);
            const v=await this.deps.submitRecording(id,owner.playerId,interaction.user.id,interaction.id,file);
            await interaction.editReply({content:['Original scrim recording archived.','Receipt: `'+v.receiptId+'`','SHA-256: '+v.sha256,'Bytes: '+v.byteLength,'Processing queued; archival does not establish competitive credit. Keep the original file. Use /queue receipt.'].join('\n'),allowedMentions:{parse:[]}});
          }else{
            const id=interaction.options.getString('receipt',true),v=await this.deps.ownedReceipt(id,owner.playerId,interaction.user.id);
            await interaction.editReply({content:['Your scrim recording receipt: '+v.receipt.receiptId,'Scrim: '+v.sessionId+' ('+v.sessionStatus+')','Source: '+v.receipt.source,'Archive: '+v.receipt.archiveState+' (body not reverified by status lookup)','Processing: '+v.receipt.processingState,'Review: '+v.progress.reviewState,'Competitive credit not confirmed.'].join('\n'),allowedMentions:{parse:[]}});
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
          await interaction.editReply({content: formatPlayerSessionStatus(snapshot, TM_SCRIM_RULES.enabled), allowedMentions: {parse: []}});
        } catch {
          console.error('Scrim player status unavailable');
          await interaction.editReply('Your scrim status is temporarily unavailable. Please try again.');
        }
        return;
      }

      const player = await this.deps.playerIdentityResolver.resolveByDiscordId(interaction.user.id);
      if (!player) {
        await interaction.reply({
          content: 'I could not find a Zenith Trackmania profile linked to your Discord account.',
          ephemeral: true,
        });
        return;
      }

      if (interaction.commandName === 'queue') {
        if (!TM_SCRIM_RULES.enabled) {
          await interaction.reply({
            content: 'Zenith scrim queues are not configured yet.',
            ephemeral: true,
          });
          return;
        }

        const action = interaction.options.getSubcommand(true);
        const queueKey = interaction.options.getString('queue', true);

        if (action === 'join' || action === 'retry') {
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

          const input={leagueId:TM_LEAGUE_CONFIG.league.id,queueKey,playerId:player.playerId,discordUserId:interaction.user.id};
          const formed=action==='retry'
            ? await this.deps.queueService.retryFormation(input)
            : (await this.deps.queueService.join(input)).formedScrim;

          if (!formed) {
            await interaction.reply({
              content: action==='retry' ? 'No scrim formed. Use /queue status to check your existing entry.' : `${player.leagueName} joined the ${queueKey} queue.`,
              ephemeral: true,
            });
            return;
          }

          const mentions = formed.participants
            .map((participant) => `<@${participant.discordUserId}>`)
            .join(' ');
          await interaction.reply({
            content: `Scrim formed for ${queueKey}: ${mentions}\nUse /checkin to confirm your spot.`,
            allowedMentions: {parse: [],users:formed.participants.map(p=>p.discordUserId)},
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
        if (!TM_SCRIM_RULES.enabled) {
          await interaction.reply({
            content: 'Zenith scrim queues are not configured yet.',
            ephemeral: true,
          });
          return;
        }

        const scrim = await this.deps.queueService.checkInCurrent(
          TM_LEAGUE_CONFIG.league.id,
          player.playerId,
          interaction.user.id,
        );

        await interaction.reply({
          content: scrim.status === 'active'
            ? `Checked in. All players are ready and scrim ${scrim.id} is active in the coordinator.`
            : scrim.status === 'cancelled'
              ? 'This scrim was cancelled before check-in could complete.'
              : scrim.status === 'checkin' && scrim.participants.some(p => p.playerId === player.playerId && p.checkedInAt)
                ? `Checked in to scrim ${scrim.id}.`
                : 'Check-in could not be confirmed. Use /queue status.',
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
