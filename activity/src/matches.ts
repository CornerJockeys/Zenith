import {
  runButtonAction,
  showActionMessage,
} from './ui-actions';
import {mountFixtureAvailability} from './availability';
import { installMatchDayControls } from './match-day';

export type ActivityApi = <T>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

type Acknowledgement = {
  teamKey: string;
  tmidNumber: number;
  response: 'accepted' | 'rejected';
  respondedAt: number;
  authority?: 'legacy'|'franchise'|'administrator';
};

type ClearanceWarnings = {asOf:number;status:string;players:{tmidNumber:number;name:string;slotKey:string|null;status:string;eligibleThrough:string|null}[]};
function clearanceWarningHtml(w:ClearanceWarnings|null|undefined):string {
 if(!w)return "";
 if(w.status!=="reviewed")return '<p class="hint">Eligibility and suspension clearance not confirmed for this time.</p>';
 if(!w.players.length)return '<p class="hint">No known active-roster eligibility or suspension warnings at this time. Lineup review still required.</p>';
 return '<p class="hint">Roster warnings (advisory): '+w.players.map(p=>escapeHtml(p.name+" ("+(p.slotKey??"unassigned")+") — "+p.status.replaceAll("_"," ")+(p.eligibleThrough?" · eligible through "+p.eligibleThrough:""))).join("; ")+'</p>';
}
type ScheduleProposal = {
  availability?:{calendarRevision:number;scheduleVersion:number;homeRevision:number;awayRevision:number};
  clearanceWarnings?: ClearanceWarnings|null;
  proposalId: string;
  matchId: string;
  proposedStartAt: number;
  proposedByTmidNumber: number;
  proposerTeamKey: string;
  status: string;
  createdAt: number;
  resolvedAt: number | null;
  resolutionNote: string | null;
  acknowledgements: Acknowledgement[];
};

type MatchRecord = {
  clearanceWarnings?: ClearanceWarnings|null;
  matchId: string;
  seasonId: string;
  stage: string;
  roundKey: string;
  division: string | null;
  homeTeamKey: string;
  awayTeamKey: string;
  status: string;
  scheduledStartAt: number | null;
  scheduledByTmidNumber: number | null;
  scheduleVersion: number;
  schedulingWindow?: {originalCompetitiveWeek:string;original:{startsAt:number;endsAt:number;deadlineAt:number}|null;effective:{startsAt:number;endsAt:number;deadlineAt:number}|null;postponed:boolean;state:string;byeNotice?:{currentWeek:string;upcomingWeek:string;teamByes:string[];leagueBye:boolean}|null};
  proposals: ScheduleProposal[];
  access: {
    canPropose: boolean;
    canForce: boolean;
    actingFranchises: string[];
    responseTeams: string[];
    administratorAssistance: boolean;
    actorTmidNumber: number|null;
  };
};

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character] ?? character);
}

function formatDateTime(timestamp: number | null): string {
  if (timestamp == null) return 'Not scheduled';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp * 1000));
}

function localInputToUnix(value: string): number | null {
  const normalized = value.trim();
  if (!normalized) return null;
  const milliseconds = new Date(normalized).getTime();
  return Number.isFinite(milliseconds) ? Math.floor(milliseconds / 1000) : null;
}

function responseTeams(match:MatchRecord,proposal:ScheduleProposal):string[]{
 const previous=proposal.acknowledgements.find(a=>a.tmidNumber===match.access.actorTmidNumber);
 return (proposal.availability?match.access.actingFranchises:(match.access.responseTeams??match.access.actingFranchises)).filter(t=>!previous||previous.teamKey===t);
}
function responseTeamControl(match:MatchRecord,proposal:ScheduleProposal):string{
 const teams=responseTeams(match,proposal);
 if(teams.length===1&&!match.access.administratorAssistance)return `<input type="hidden" data-response-team value="${escapeHtml(teams[0])}" />`;
 return `<label class="compact-label">Acting for <select data-response-team>
 ${teams.map(t=>`<option value="${escapeHtml(t)}">${escapeHtml(t)}${match.access.actingFranchises.includes(t)?'':' (administrator assistance)'}</option>`).join('')}
 </select></label>`;
}

function proposalMarkup(match: MatchRecord, proposal: ScheduleProposal,availabilityMode=false): string {
  const acknowledgements = proposal.acknowledgements.length > 0
    ? proposal.acknowledgements
        .map((ack) => `${escapeHtml(ack.teamKey)}: ${escapeHtml(ack.response)}${ack.authority === "administrator" ? " (admin assistance)" : ""}`)
        .join(' · ')
    : 'No responses yet';

  return `
    <article class="proposal-row" data-proposal-id="${escapeHtml(proposal.proposalId)}">
      <div class="proposal-main">
        <strong>${escapeHtml(formatDateTime(proposal.proposedStartAt))}</strong>
        ${clearanceWarningHtml(proposal.clearanceWarnings)}
        <span>Proposed by ${escapeHtml(proposal.proposerTeamKey)} · ${escapeHtml(proposal.status)}</span>
        <span>${acknowledgements}</span>
      </div>
      ${proposal.status === 'open' && (!availabilityMode||proposal.availability||proposal.proposerTeamKey==='league') && proposal.proposedStartAt > Date.now()/1000 && match.access.canPropose && responseTeams(match,proposal).length>0 ? `
        <div class="proposal-actions">
          ${responseTeamControl(match,proposal)}
          <button type="button" class="mini-action resolve" data-proposal-response="accepted">Accept</button>
          <button type="button" class="mini-action" data-proposal-response="rejected">Reject</button>
        </div>
      ` : ''}
    </article>
  `;
}

// Presentation-only narrowing. Existing mutation endpoints still enforce
// authoritative current membership and proposal-response rules.
export function restrictFranchiseMatches(matches:MatchRecord[],franchiseKey:string):MatchRecord[]{
  return matches.filter(m=>[m.homeTeamKey,m.awayTeamKey].includes(franchiseKey)).map(m=>{
    const acts=m.access.actingFranchises.includes(franchiseKey);
    return {...m,access:{...m.access,canPropose:acts&&m.access.canPropose,canForce:false,
      actingFranchises:acts?[franchiseKey]:[],responseTeams:acts&&m.access.responseTeams.includes(franchiseKey)?[franchiseKey]:[],
      administratorAssistance:false}};
  });
}
function matchMarkup(match: MatchRecord,franchiseKey?:string,availabilityMode=false,readOnlyTeam=false): string {
  const availabilityTeams=availabilityMode&&match.scheduledStartAt===null&&['unscheduled','proposal_open'].includes(match.status)&&match.schedulingWindow?.effective
    ?(franchiseKey&&readOnlyTeam?[franchiseKey]:match.access.actingFranchises):[];
  const proposals = match.proposals.filter((proposal) =>
    ['open', 'accepted', 'rejected'].includes(proposal.status),
  );

  return `
    <article class="match-card" data-match-id="${escapeHtml(match.matchId)}" data-schedule-version="${match.scheduleVersion}">
      <div class="match-heading">
        <div>
          <span class="queue-meta">
            ${escapeHtml(match.roundKey)}
            ${match.division ? ` · ${escapeHtml(match.division)}` : ''}
          </span>
          <h3>${escapeHtml(match.homeTeamKey)} vs ${escapeHtml(match.awayTeamKey)}</h3>
        </div>
        <span class="queue-status">${escapeHtml(match.status)}</span>
      </div>

      <div class="scheduled-time">
        <span>Scheduled time</span>
        <strong>${escapeHtml(formatDateTime(match.scheduledStartAt))}</strong>
        ${clearanceWarningHtml(match.clearanceWarnings)}
      </div>

      ${match.schedulingWindow?.effective ? `<p class="hint">Competitive week: ${escapeHtml(match.roundKey)} · ${escapeHtml(match.schedulingWindow.state.replaceAll("_"," "))}${match.schedulingWindow.postponed?" · Postponed":""} · Scheduling deadline: ${escapeHtml(formatDateTime(match.schedulingWindow.effective.deadlineAt))} · Play window: ${escapeHtml(formatDateTime(match.schedulingWindow.effective.startsAt))} – ${escapeHtml(formatDateTime(match.schedulingWindow.effective.endsAt))} (exclusive end)</p>` : ""}
      ${match.schedulingWindow?.byeNotice ? `<p class="hint" role="note"><strong>Bye week warning.</strong> ${match.schedulingWindow.byeNotice.leagueBye?"The league is on bye":"A team has a bye"} in ${escapeHtml(match.schedulingWindow.byeNotice.currentWeek)}. Any time proposed here is for the upcoming match week ${escapeHtml(match.schedulingWindow.byeNotice.upcomingWeek)}. Choose a time within its play window.</p>` : ""}
      ${availabilityTeams.map(t=>`<details data-fixture-availability data-team-key="${escapeHtml(t)}"><summary>Team availability — ${escapeHtml(t)}</summary><div data-team-availability-body></div></details>`).join('')}
      ${match.access.canPropose&&(!availabilityMode||(!franchiseKey&&!match.access.actingFranchises.length)) ? `
        <form class="schedule-form" data-propose-time>
          <label>
            Propose a time
            <input type="datetime-local" name="time" required />
          </label>
          ${franchiseKey ? `<input type="hidden" name="proposerTeamKey" value="${escapeHtml(franchiseKey)}" />` : match.access.actingFranchises.length > 1 ? `
            <label>
              Proposing for
              <select name="proposerTeamKey">
                ${match.access.actingFranchises.map((team) =>
                  `<option value="${escapeHtml(team)}">${escapeHtml(team)}</option>`
                ).join('')}
              </select>
            </label>
          ` : ''}
          <button type="submit" class="action primary">Propose</button>
        </form>
      ` : ''}

      ${match.access.canForce ? `
        <form class="schedule-form staff-override-form" data-force-schedule>
          <label>
            Staff override time
            <input type="datetime-local" name="time" required />
          </label>
          <label>
            Reason
            <input type="text" name="reason" maxlength="500" required />
          </label>
          <label><input type="checkbox" name="confirm" required /> Confirm staff override (replaces current schedule and supersedes open proposals)</label>
          <button type="submit" class="action secondary">Set official time</button>
        </form>
      ` : ''}

      ${match.access.canForce && match.stage==="regular" && match.schedulingWindow?.effective ? `
        <details>
         <summary>Postpone match</summary>
         <form class="schedule-form" data-postpone-match>
          <p class="hint">New window dates use Eastern Time. The original competitive week is retained; the old official time and open proposals are superseded.</p>
          <label>New start date <input type="date" name="startDate" required /></label>
          <label>New exclusive end date <input type="date" name="endDate" required /></label>
          <label>Scheduling deadline (optional) <input type="date" name="deadlineDate" /></label>
          <label>Reason <input name="reason" required maxlength="500" /></label>
          <label><input type="checkbox" name="confirm" required /> Confirm postponement</label>
          <button type="submit" class="action secondary">Postpone</button>
         </form>
        </details>` : ""}
      ${!franchiseKey&&(match.scheduledStartAt!==null||match.status==="played")?`<section data-match-day data-match-id="${escapeHtml(match.matchId)}"><button class="action secondary" type="button" data-match-day-open>Match-day status and result</button><div data-match-day-body hidden></div></section>`:""}
      <div class="proposal-list">
        ${proposals.length > 0
          ? proposals.map((proposal) => proposalMarkup(match, proposal,availabilityMode)).join('')
          : '<p>No proposed times yet.</p>'}
      </div>
    </article>
  `;
}

export function mountMatchesPanel(
  panel: HTMLElement,
  api: ActivityApi,
  activeSeasonId: string | null,
  onChanged: () => Promise<void>,
  franchiseKey?:string,
  availabilityMode=false,
  readOnlyTeam=false,
): void {
  const load = async (): Promise<void> => {
    panel.innerHTML = '<h2>Matches</h2><p>Loading matches…</p>';

    const query = activeSeasonId
      ? `?season=${encodeURIComponent(activeSeasonId)}`
      : '';

    try {
      const response = await api<{ matches: MatchRecord[] }>(
        `/api/activity/matches${query}`,
      );
      const visibleMatches=franchiseKey?restrictFranchiseMatches(response.matches,franchiseKey):response.matches;

      panel.innerHTML = `
        <h2>Matches</h2>
        <p>Times shown here use your local timezone. Zenith stores the official time in UTC.</p>
        <div class="match-list">
          ${visibleMatches.length > 0
            ? visibleMatches.map(match=>matchMarkup(match,franchiseKey,availabilityMode,readOnlyTeam)).join('')
            : '<p>No matches are configured for this selection yet.</p>'}
        </div>
      `;

      installMatchDayControls(panel, api);
      panel.querySelectorAll<HTMLDetailsElement>('[data-fixture-availability]').forEach(details=>{
        const card=details.closest<HTMLElement>('[data-match-id]'),host=details.querySelector<HTMLElement>('[data-team-availability-body]');
        let mounted=false;
        details.addEventListener('toggle',()=>{if(details.open&&!mounted&&host&&card?.dataset.matchId&&details.dataset.teamKey){mounted=true;mountFixtureAvailability(host,api,card.dataset.matchId,details.dataset.teamKey,load);}});
      });

      panel.querySelectorAll<HTMLFormElement>('[data-propose-time]').forEach((form) => {
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const card = form.closest<HTMLElement>('[data-match-id]');
          const matchId = card?.dataset.matchId;
          if (!matchId) return;

          const values = new FormData(form);
          const proposedStartAt = localInputToUnix(String(values.get('time') ?? ''));
          const selectedTeam = String(values.get('proposerTeamKey') ?? '').trim();

          if (proposedStartAt == null) {
            showActionMessage(form, 'Choose a valid match time.', 'error');
            return;
          }

          const submitter = event.submitter as HTMLButtonElement | null;
          if (!submitter) return;

          await runButtonAction(
            submitter,
            'Proposing…',
            async () => {
              await api(
                `/api/activity/matches/${encodeURIComponent(matchId)}/schedule-proposals`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    proposedStartAt,
                    ...(selectedTeam ? { proposerTeamKey: selectedTeam } : {}),
                  }),
                },
              );
              form.reset();
              await load();
            },
            { scope: form },
          );
        });
      });

      panel.querySelectorAll<HTMLButtonElement>('[data-proposal-response]').forEach((button) => {
        button.addEventListener('click', async () => {
          const proposalRow = button.closest<HTMLElement>('[data-proposal-id]');
          const proposalId = proposalRow?.dataset.proposalId;
          const teamControl = proposalRow?.querySelector<HTMLInputElement | HTMLSelectElement>(
            '[data-response-team]',
          );
          const teamKey = teamControl?.value ?? '';
          const responseValue = button.dataset.proposalResponse;

          if (!proposalId || !teamKey || !responseValue) return;

          await runButtonAction(
            button,
            responseValue === 'accepted' ? 'Accepting…' : 'Rejecting…',
            async () => {
              const result = await api<{ committed?: boolean }>(
                `/api/activity/schedule-proposals/${encodeURIComponent(proposalId)}/respond`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    teamKey,
                    response: responseValue,
                  }),
                },
              );

              if (result.committed) {
                await onChanged();
              }
              await load();
            },
            { scope: proposalRow ?? button },
          );
        });
      });

      panel.querySelectorAll<HTMLFormElement>('[data-postpone-match]').forEach(form=>{
        form.addEventListener('submit',async event=>{
          event.preventDefault();
          const card=form.closest<HTMLElement>('[data-match-id]'),button=event.submitter as HTMLButtonElement|null;
          if(!card?.dataset.matchId||!button)return;
          const values=new FormData(form);
          await runButtonAction(button,'Postponing…',async()=>{
            await api('/api/activity/matches/'+encodeURIComponent(card.dataset.matchId??'')+'/postpone',{method:'POST',body:JSON.stringify({
             startDate:String(values.get('startDate')??''),endDate:String(values.get('endDate')??''),deadlineDate:String(values.get('deadlineDate')??'')||undefined,
             reason:String(values.get('reason')??''),confirm:values.get('confirm')==='on',expectedScheduleVersion:Number(card.dataset.scheduleVersion)
            })});
            await onChanged();await load();
          },{scope:form});
        });
      });
      panel.querySelectorAll<HTMLFormElement>('[data-force-schedule]').forEach((form) => {
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const card = form.closest<HTMLElement>('[data-match-id]');
          const matchId = card?.dataset.matchId;
          if (!matchId) return;

          const values = new FormData(form);
          const scheduledStartAt = localInputToUnix(
            String(values.get('time') ?? ''),
          );
          const reason = String(values.get('reason') ?? '').trim();

          if (scheduledStartAt == null) {
            showActionMessage(form, 'Choose a valid override time.', 'error');
            return;
          }
          if (!reason) {
            showActionMessage(form, 'Enter a reason for the override.', 'error');
            return;
          }

          const submitter = event.submitter as HTMLButtonElement | null;
          if (!submitter) return;

          await runButtonAction(
            submitter,
            'Setting…',
            async () => {
              await api(
                `/api/activity/matches/${encodeURIComponent(matchId)}/force-schedule`,
                {
                  method: 'POST',
                  body: JSON.stringify({ scheduledStartAt, reason, expectedScheduleVersion: Number(card?.dataset.scheduleVersion), confirm: values.get("confirm")==="on" }),
                },
              );
              await onChanged();
              await load();
            },
            { scope: form },
          );
        });
      });
    } catch (error) {
      panel.innerHTML = `
        <h2>Matches</h2>
        <p>Could not load matches: ${escapeHtml(error instanceof Error ? error.message : String(error))}</p>
      `;
    }
  };

  void load();
}
