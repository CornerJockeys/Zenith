import {mountMatchReceipts} from './match-receipts';
import { runButtonAction, showActionMessage } from './ui-actions';

type MatchDayState = {
  matchId: string;
  deadlineAt: number | null;
  graceMinutes: number;
  state: string;
  homeTeamKey: string;
  awayTeamKey: string;
  confirmations: Array<{ teamKey: string; response: string }>;
  submissionStatus?: {bothPlayed:boolean;submissionDeadlineAt:number|null;deadlineState:string;priorOrUnscopedReceipts:number;teams:Array<{teamKey:string;state:string;receipts:number;archived:number;parsed:number}>};
  ncp: null | {
    caseId: string;
    penalizedTeamKey: string;
    status: string;
    reason: string;
    votes: Array<{ teamKey: string; response: string }>;
  };
  outcome: null | { type: string; penalizedTeamKey: string; withdrawn?:boolean };
  officialResult?:null|{sourceKind:string;status:string;resultRevision:number;adjudicated:boolean;matchOutcome:string|null;maps:Array<{mapIndex:number;uid:string;homeScore:number;awayScore:number;outcome:string}>;issues:string[]};
  ncpWithdrawal?:null|{proposalId:string;status:string;reason:string;votes:Array<{teamKey:string;response:string}>};
};

type ActivityApi = <T>(path: string, init?: RequestInit) => Promise<T>;

function escape(value: unknown): string {
  return String(value ?? '').replace(/[&<>'"]/g, (character) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character] ?? character);
}

function choices(teams: string[]): string {
  return teams.map((team) =>
    '<option value="' + escape(team) + '">' + escape(team) + '</option>'
  ).join('');
}

function formTeamChoices(teams: string[]): string {
  return '<label>Acting for<select name="teamKey" required>' + choices(teams) + '</select></label>';
}

function withdrawalMarkup(info:MatchDayState,teams:string[]):string {
 const w=info.ncpWithdrawal;if(!w)return '';
 const votes=w.votes.map(v=>escape(v.teamKey)+': '+escape(v.response)).join(' · ');
 const detail='<div class="proposal-list"><p><strong>NCP withdrawal:</strong> '+escape(w.status.replaceAll('_',' '))+'</p><p>'+escape(w.reason)+'</p><p>'+ (votes||'Awaiting franchise decisions') +'</p></div>';
 const pending=teams.filter(t=>!w.votes.some(v=>v.teamKey===t));
 if(w.status!=='awaiting_votes'||!pending.length)return detail;
 return detail+'<form class="schedule-form" data-day-withdrawal><strong>Respond to NCP withdrawal</strong><p>Acceptance withdraws the penalty only after administrator review. The fixture remains unresolved.</p>'+formTeamChoices(pending)+'<label>Decision<select name="response"><option value="accepted">Accept withdrawal</option><option value="rejected">Reject withdrawal</option></select></label><button class="action secondary" type="submit">Confirm team decision</button></form>';
}

function officialResultMarkup(info:MatchDayState):string {
 const r=info.officialResult;if(!r)return '';
 const title=r.status==='resolved'?'Official result':r.status==='under_review'?'Result under review':r.status==='withdrawn_unresolved'?'Withdrawn result — unresolved':'Result not yet confirmed';
 const revision=r.resultRevision?' · Revision '+r.resultRevision:'';
 const method=r.adjudicated?' · Administrative correction':'';
 const winner=r.matchOutcome==='home'?info.homeTeamKey:r.matchOutcome==='away'?info.awayTeamKey:r.matchOutcome==='draw'?'Draw':'';
 const maps=r.status==='resolved'?r.maps.map(m=>'<p>Map '+escape(m.mapIndex+1)+': '+escape(m.homeScore)+' – '+escape(m.awayScore)+'</p>').join(''):'';
 return '<div class="proposal-list"><p><strong>'+escape(title)+'</strong>'+escape(revision+method)+'</p>'+(winner?'<p>Outcome: '+escape(winner)+'</p>':'')+maps+(r.status!=='resolved'?'<p>Do not use this result as a confirmed score.</p>':'')+'</div>';
}

function dayMarkup(info: MatchDayState): string {
  const teams = [info.homeTeamKey, info.awayTeamKey];
  const accepted = (info.ncp?.votes ?? []).map((vote) =>
    escape(vote.teamKey) + ': ' + escape(vote.response)).join(' · ');
  return `
    <div class="proposal-list">
      <p><strong>Match-day status:</strong> ${escape(info.state.replaceAll('_',' '))}</p>
      ${info.deadlineAt == null ? '' :
        '<p>Check-in deadline: ' + escape(new Date(info.deadlineAt * 1000).toLocaleString()) +
        ' (' + escape(info.graceMinutes) + '-minute grace period)</p>'}
      <p>Confirmations: ${info.confirmations.length ?
        info.confirmations.map((row) => escape(row.teamKey) + ': ' + escape(row.response)).join(' · ')
        : 'Waiting for both franchises'}</p>
      ${info.submissionStatus ? '<p><strong>Recording submissions:</strong> '+
        info.submissionStatus.teams.map(t=>escape(t.teamKey)+': '+escape(t.state.replaceAll('_',' '))).join(' · ')+
        '</p><p>Submission deadline: '+(info.submissionStatus.submissionDeadlineAt==null?'Not established':escape(new Date(info.submissionStatus.submissionDeadlineAt*1000).toLocaleString()))+'</p>'+
        (info.submissionStatus.priorOrUnscopedReceipts?'<p>Earlier or unscoped receipts require review.</p>':'') : ''}
      ${info.ncp ? `
        <p><strong>NCP:</strong> ${escape(info.ncp.penalizedTeamKey)} —
          ${escape(info.ncp.status)} (Case ${escape(info.ncp.caseId)})</p>
        <p>Votes: ${accepted || 'None'}</p>
        <p>Reason: ${escape(info.ncp.reason)}</p>
      ` : ''}
      ${info.outcome ? '<p>'+ (info.outcome.withdrawn?'Historical withdrawn result: ':'Recorded result: ') + escape(info.outcome.type) +
        ' against ' + escape(info.outcome.penalizedTeamKey) + '</p>' : ''}
    </div>
    ${officialResultMarkup(info)}
    ${withdrawalMarkup(info,teams)}
    ${info.outcome || info.officialResult ? '' : `
      <form class="schedule-form" data-day-checkin>
        <strong>Confirm match played</strong>
        ${formTeamChoices(teams)}
        <label>Status<select name="response">
          <option value="played">Match was played</option>
          <option value="not_played">Match was not played</option>
        </select></label>
        <button class="action secondary" type="submit">Save confirmation</button>
      </form>
      ${info.ncp?.status === 'pending' ? `
        <form class="schedule-form" data-day-vote>
          <strong>NCP response</strong>
          ${formTeamChoices(teams)}
          <label>Decision<select name="response">
            <option value="accepted">Accept</option>
            <option value="rejected">Reject</option>
          </select></label>
          <button class="action secondary" type="submit">Submit team decision</button>
        </form>
      ` : !info.ncp || info.ncp.status === 'rejected' ? `
        <form class="schedule-form" data-day-ncp>
          <strong>Request a Non-Compete Penalty</strong>
          <p>The match must be past its check-in deadline. Both franchises must approve.</p>
          ${formTeamChoices(teams)}
          <label>Penalized franchise<select name="penalizedTeamKey">
            ${choices(teams)}
          </select></label>
          <label>Reason<input type="text" name="reason" maxlength="500" required /></label>
          <button class="action secondary" type="submit">Request NCP</button>
        </form>
      ` : ''}
    `}
  `;
}

type PickBanState={scheduleVersion:number;generation?:number;status?:string;stale?:boolean;canAct?:boolean;officialMapAssignment?:boolean;mapLock?:{status:string;orderedMapUids?:string[]};state?:{status:string;revision:number;nextTurn:null|{side:"home"|"away";action:"pick"|"ban";deadline:number};picked:Array<{key:string;uid:string}>;banned:Array<{key:string;uid:string}>;remaining:Array<{key:string;uid:string}>;orderedMapUids:string[]|null}};
function pickBanMarkup(view:PickBanState,info:MatchDayState):string{
 if(!view.state)return '';
 const s=view.state,t=s.nextTurn;
 const team=t?.side==='home'?info.homeTeamKey:info.awayTeamKey;
 const maps=(xs:Array<{key:string;uid:string}>)=>xs.map(m=>escape(m.key)).join(' · ')||'None';
 const status=view.stale?'Selection scope changed — staff review required':s.status.replaceAll('_',' ');
 const lock=view.officialMapAssignment?'Official map order locked':s.status==='complete'?'Complete — waiting for administrator map lock':'Map order not locked';
 return '<div class="proposal-list"><p><strong>Pick/ban:</strong> '+escape(status)+'</p><p>Picked: '+maps(s.picked)+'</p><p>Banned: '+maps(s.banned)+'</p><p>Remaining: '+maps(s.remaining)+'</p><p>'+escape(lock)+'</p>'+
 (t?'<p>Next: '+escape(team)+' — '+escape(t.action)+' by '+escape(new Date(t.deadline*1000).toLocaleString())+'</p>':'')+'</div>'+
 (t&&view.canAct&&!view.stale&&s.status==='awaiting_turn'?'<form class="schedule-form" data-day-pick-ban><strong>'+escape(t.action==='pick'?'Pick a map':'Ban a map')+'</strong><label>Map<select name="mapKey" required>'+s.remaining.map(m=>'<option value="'+escape(m.key)+'">'+escape(m.key)+'</option>').join('')+'</select></label><label><input type="checkbox" name="confirm" required> Confirm this irreversible team selection</label><button class="action secondary" type="submit">Submit '+escape(t.action)+'</button></form>':'');
}

export function installMatchDayControls(panel: HTMLElement, api: ActivityApi): void {
  panel.querySelectorAll<HTMLElement>('[data-match-day]').forEach((section) => {
    const trigger = section.querySelector<HTMLButtonElement>('[data-match-day-open]');
    const details = section.querySelector<HTMLElement>('[data-match-day-body]');
    const matchId = section.dataset.matchId;
    if (!trigger || !details || !matchId) return;
    const receipts=document.createElement("section");receipts.className="subsection";section.append(receipts);
    mountMatchReceipts(receipts,api,matchId);

    const load = async (): Promise<void> => {
      const info = await api<MatchDayState>(
        '/api/activity/matches/' + encodeURIComponent(matchId) + '/match-day'
      );
      details.innerHTML = dayMarkup(info);
      // Team authorization stays server-side. A spectator/admin without team
      // authority may still load ordinary Match-Day information.
      const pickPath='/api/activity/matches/'+encodeURIComponent(matchId)+'/pick-ban';
      try{
        const view=await api<PickBanState>(pickPath);
        details.insertAdjacentHTML('beforeend',pickBanMarkup(view,info));
        const form=details.querySelector<HTMLFormElement>('[data-day-pick-ban]'),turn=view.state?.nextTurn;
        if(form&&turn){
          let pending:{mapKey:string;requestId:string}|null=null;
          form.addEventListener('submit',async(event)=>{
            event.preventDefault();const button=form.querySelector<HTMLButtonElement>('button[type="submit"]');if(!button||!view.state)return;
            const data=new FormData(form),mapKey=String(data.get('mapKey')??'');if(data.get('confirm')!=='on')return;
            if(!pending||pending.mapKey!==mapKey)pending={mapKey,requestId:crypto.randomUUID()};
            await runButtonAction(button,'Saving…',async()=>{await api(pickPath,{method:'POST',body:JSON.stringify({confirm:true,requestId:pending!.requestId,expectedGeneration:view.generation,expectedScheduleVersion:view.scheduleVersion,expectedRevision:view.state!.revision,side:turn.side,action:turn.action,mapKey})});await load();},{scope:form});
          });
        }
      }catch{/* pick/ban access unavailable; ordinary match controls remain */}
      for (const action of ['checkin', 'ncp', 'vote','withdrawal']) {
        const form = details.querySelector<HTMLFormElement>('[data-day-' + action + ']');
        if (!form) continue;
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const data = Object.fromEntries(new FormData(form).entries());
          const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
          if (!button) return;
          let route = action === 'checkin' ? 'checkin'
            : action === 'ncp' ? 'ncp' : action==='withdrawal'?'ncp-withdrawal/vote':'ncp/respond';
          const body = action === 'vote'
            ? { ...data, caseId: info.ncp?.caseId }
            : action==='withdrawal'?{...data,proposalId:info.ncpWithdrawal?.proposalId,confirm:true}:data;
          await runButtonAction(button, 'Saving…', async () => {
            await api(
              '/api/activity/matches/' + encodeURIComponent(matchId) + '/' + route,
              { method: 'POST', body: JSON.stringify(body) }
            );
            await load();
          }, { scope: form });
        });
      }
    };

    trigger.addEventListener('click', async () => {
      if (!details.hidden) {
        details.hidden = true;
        return;
      }
      details.hidden = false;
      details.textContent = 'Loading match-day status…';
      try {
        await load();
      } catch (err) {
        showActionMessage(section,
          err instanceof Error ? err.message : String(err), 'error');
      }
    });
  });
}
