import type { PlayerIdentityResolver, ResolvedPlayerIdentity } from '../core/player-identity.js';
import { ScrimCoordinatorClient } from './scrim-coordinator-client.js';

export class TmLeagueApiPlayerResolver implements PlayerIdentityResolver {
  private readonly coordinator:ScrimCoordinatorClient;
  constructor(baseUrl:string,token?:string){this.coordinator=new ScrimCoordinatorClient(baseUrl,token);}
  async resolveByDiscordId(discordId:string):Promise<ResolvedPlayerIdentity|null>{
    const normalized=discordId.trim();
    if(!normalized)return null;
    const response=await this.coordinator.request('identity/resolve',{discordUserId:normalized});
    if(response.status===404)return null;
    if(!response.ok)throw new Error('Scrim player identity could not be confirmed.');
    const data=await response.json() as Record<string,unknown>;
    const tmid=typeof data.tmid==='string'?data.tmid.trim().toUpperCase():'';
    const name=typeof data.tmName==='string'?data.tmName.trim():'';
    if(!/^TM[1-9]\d*$/.test(tmid)||!Number.isSafeInteger(Number(tmid.slice(2)))||!name||typeof data.accountId!=='string'||!data.accountId.trim()||data.discordId!==normalized||!['active','inactive'].includes(String(data.membershipStatus)))throw new Error('Scrim player identity could not be confirmed.');
    return {playerId:tmid,leagueName:name,discordId:normalized,division:typeof data.division==='string'&&data.division.trim()?data.division.trim():null};
  }
}
