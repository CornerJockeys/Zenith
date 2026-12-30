import {mountPracticeAvailability} from './practice-availability';
import {mountPersonalStatisticsExport} from './personal-statistics-export';
import {mountPlayerSeasonProfile} from './player-season-profile';
import {mountMyAvailability} from './availability';
import {mountLiveScrimStatus} from './live-scrim-status';
import {mountScrimHistory} from './scrim-history';
import { DiscordSDK } from '@discord/embedded-app-sdk';
import { mountLeagueAdminPanel } from './admin';
import { mountMatchesPanel } from './matches';
import { mountStatisticsPanel } from './statistics';
import { mountApplicationPanel } from './application';
import { mountApplicationReview } from './application-review';
import { mountQuarantineReview } from './quarantine-review';
import { mountTeamsPanel } from './teams';
import { mountGmDashboard } from './gm-dashboard';
import { mountEligibilityPanel } from './eligibility-panel';
import { mountStaffAdminPanel } from './staff-admin-panel';
import {
  requireSecondClick,
  runButtonAction,
  showActionMessage,
} from './ui-actions';
import './style.css';

type StaffAssignment = {
  assignmentId: string;
  department: string;
  position: string;
  is2ic: boolean;
  scopeType: string;
  scopeKey: string | null;
  temporary: boolean;
  startsAt: number;
  endsAt: number | null;
};

type ActivityContext = {
  availabilityEnabled?:boolean;
  playerProfileEnabled?:boolean;
  personalStatisticsExportEnabled?:boolean;
  guildId: string;
  serverScope: 'league' | 'staff' | 'unknown';
  userId: string;
  displayName: string;
  player: {
    tmid: string | null;
    tmName: string;
    displayName: string;
    membershipStatus: string;
  } | null;
  activeSeason: {
    seasonId: string;
    name: string;
    status: string;
    startsAt: number | null;
    endsAt: number | null;
    registrationOpensAt: number | null;
    registrationClosesAt: number | null;
  } | null;
  registration: {
    status: 'active' | 'withdrawn';
    registeredAt: number;
    withdrawnAt: number | null;
    updatedAt: number;
  } | null;
  roster: {
    membershipId: string;
    franchiseKey: string;
    franchiseName: string;
    franchiseShortName: string;
    roleKey: string;
  } | null;
  statisticsEnabled?: boolean;
  franchiseStaff?: {franchiseKey:string;position:string;temporary:boolean;endsAt:number|null}[];
  registrationWindow: 'open' | 'not_open' | 'closed' | 'no_active_season';
  staff: {
    assignments: StaffAssignment[];
    isStaff: boolean;
    isAdmin: boolean;
    canBootstrapAdmin: boolean;
  };
};

type StaffInboxItem = {
  ticket?: {number:number;url:string;revision:number;pending:string|null;departments:{id:string;label:string}[]};
  itemId: string;
  category: string;
  ownerDepartment: string;
  minimumPosition: string;
  urgency: 'low' | 'normal' | 'high' | 'critical';
  status: 'open' | 'claimed' | 'waiting' | 'escalated' | 'resolved';
  entityType: string | null;
  entityId: string | null;
  title: string;
  summary: string;
  claimedByTmidNumber: number | null;
  waitingReason: string | null;
  createdAt: number;
};

type BetaView = {
  id: string;
  label: string;
  staffOnly?: boolean;
  adminOnly?: boolean;
  franchiseStaffOnly?: boolean;
  serverScope?: 'league' | 'staff';
};

const allViews: BetaView[] = [
  { id: 'me', label: 'My Zenith' },
  { id: 'registration', label: 'Season Registration', serverScope: 'league' },
  { id: 'teams', label: 'Teams', serverScope: 'league' },
  { id: 'matches', label: 'Matches', serverScope: 'league' },
  { id: 'statistics', label: 'Stats', serverScope: 'league' },
  { id: 'gm-dashboard', label: 'GM Dashboard', serverScope: 'league', franchiseStaffOnly: true },
  {
    id: 'staff-inbox',
    label: 'Staff Inbox',
    staffOnly: true,
    serverScope: 'staff',
  },
  {
    id: 'league-admin',
    label: 'League Admin',
    adminOnly: true,
    serverScope: 'league',
  },
  {
    id: 'staff-admin',
    label: 'Staff Admin',
    adminOnly: true,
    serverScope: 'staff',
  },
];

function requireApp(): HTMLElement {
  const value = document.querySelector<HTMLElement>('#app');
  if (!value) throw new Error('Missing #app root');
  return value;
}

const app = requireApp();

const clientId = String(import.meta.env.VITE_DISCORD_CLIENT_ID ?? '').trim();
let discord: DiscordSDK | null = null;
let accessToken = '';
let guildId = '';
let context: ActivityContext | null = null;

function readableError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;

  try {
    const encoded = JSON.stringify(error);
    return encoded && encoded !== '{}' ? encoded : 'Unknown startup error';
  } catch {
    return 'Unknown startup error';
  }
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character] ?? character);
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (accessToken) headers.set('Authorization', `Bearer ${accessToken}`);
  if (guildId) headers.set('X-Zenith-Guild-Id', guildId);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(path, { ...init, headers });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;

  if (!response.ok) {
    const code = typeof payload.error === 'string' ? payload.error : `http_${response.status}`;
    throw new Error(code);
  }

  return payload as T;
}

function availableViews(): BetaView[] {
  return allViews.filter((view) => {
    if (
      view.serverScope &&
      view.serverScope !== context?.serverScope
    ) {
      return false;
    }
    if (view.id==='statistics' && context?.statisticsEnabled!==true) return false;
    if (view.adminOnly && !context?.staff.isAdmin) return false;
    if (view.franchiseStaffOnly && (context?.player?.membershipStatus!=='active' || !context?.franchiseStaff?.length)) return false;
    if (view.staffOnly && !context?.staff.isStaff && !context?.staff.isAdmin) return false;
    return true;
  });
}



function hasSecurityAccess(): boolean {
  if (context?.staff.isAdmin) return true;
  return (context?.staff.assignments ?? []).some(
    (assignment) => assignment.department.trim().toLowerCase() === 'security',
  );
}

function formatAge(timestamp: number): string {
  const seconds = Math.max(0, Math.floor(Date.now() / 1000) - timestamp);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

function inboxItemMarkup(item: StaffInboxItem): string {
  return `
    <article class="queue-item" data-item-id="${escapeHtml(item.itemId)}">
      <div class="queue-heading">
        <div>
          <span class="queue-meta">${escapeHtml(item.ownerDepartment === 'all_staff' ? 'All staff' : item.ownerDepartment)} · ${escapeHtml(item.ownerDepartment === 'all_staff' && item.category === 'applications' ? 'Season registration' : item.category)} · ${escapeHtml(item.urgency)}</span>
          <h3>${escapeHtml(item.title)}</h3>
        </div>
        <span class="queue-status">${escapeHtml(item.status)}</span>
      </div>
      <p>${escapeHtml(item.summary)}</p>
      ${item.waitingReason ? `<p class="queue-note">Waiting: ${escapeHtml(item.waitingReason)}</p>` : ''}
      <div class="queue-footer">
        <span>${formatAge(item.createdAt)}</span>
        <div class="queue-actions">
          ${item.entityType === 'application' && item.entityId
            ? `<button type="button" class="mini-action resolve" data-review-application="${escapeHtml(item.entityId)}">Review</button>`
            : ''}
          ${item.entityType === 'quarantine_case' && item.entityId
            ? `<button type="button" class="mini-action resolve" data-review-quarantine="${escapeHtml(item.entityId)}">Review</button>`
            : ''}
          <button type="button" class="mini-action" data-inbox-action="claim">Claim</button>
          <button type="button" class="mini-action" data-inbox-action="waiting">Waiting</button>
          <button type="button" class="mini-action" data-inbox-action="escalate">Escalate</button>
          ${!item.ticket && !['application', 'quarantine_case'].includes(item.entityType ?? '')
            ? '<button type="button" class="mini-action resolve" data-inbox-action="resolve">Resolve</button>'
            : ''}
        </div>
      </div>
      ${item.ticket ? `<div class="queue-actions">
        <button type="button" class="mini-action" data-ticket-open="${escapeHtml(item.ticket.url)}">Open private thread</button>
        <label>Transfer to <select data-ticket-target>${item.ticket.departments.map(d=>`<option value="${escapeHtml(d.id)}">${escapeHtml(d.label)}</option>`).join('')}</select></label>
        <button class="mini-action" type="button" data-ticket-transfer="${item.ticket.number}" data-revision="${item.ticket.revision}">${item.ticket.pending?'Retry transfer':'Transfer'}</button>
        ${item.ticket.pending?'<span>Transfer pending — finish before closing.</span>':''}
      </div>` : ''}
      <div class="queue-action-editor" data-inbox-editor hidden>
        <label class="form-field">
          <span data-inbox-editor-label>Note</span>
          <textarea rows="3" maxlength="1000" data-inbox-editor-note></textarea>
        </label>
        <div class="queue-actions">
          <button type="button" class="action secondary" data-inbox-editor-submit>Save</button>
          <button type="button" class="mini-action" data-inbox-editor-cancel>Cancel</button>
        </div>
      </div>
    </article>
  `;
}

async function runInboxAction(
  itemId: string,
  action: string,
  note = '',
): Promise<void> {
  let body: Record<string, string> | undefined;

  if (action === 'waiting') {
    if (!note) throw new Error('Enter what we are waiting on.');
    body = { reason: note };
  } else if (action === 'escalate') {
    body = { note };
  } else if (action === 'resolve') {
    if (!note) throw new Error('Enter a resolution note.');
    body = { note };
  }

  await api(
    `/api/activity/staff/inbox/${encodeURIComponent(itemId)}/${encodeURIComponent(action)}`,
    {
      method: 'POST',
      ...(body ? { body: JSON.stringify(body) } : {}),
    },
  );
}

async function loadStaffInbox(): Promise<void> {
  const panel = document.querySelector<HTMLElement>('#view-panel');
  if (!panel) return;

  try {
    const response = await api<{ items: StaffInboxItem[] }>('/api/activity/staff/inbox');
    panel.innerHTML = `
      <h2>Staff Inbox</h2>
      ${hasSecurityAccess() ? `
        <section class="staff-tool">
          <h3>Manual quarantine</h3>
          <p>Apply the configured Quarantine role and open a TMID-backed security case.</p>
          <form id="manual-quarantine-form" class="inline-form">
            <label>
              Zenith ID
              <input name="tmid" required placeholder="TM17" />
            </label>
            <label>
              Reason
              <input name="reason" required maxlength="1000" />
            </label>
            <button type="submit" class="action primary">Quarantine</button>
          </form>
        </section>
      ` : ''}
      <div class="queue-list">
        ${response.items.length > 0
          ? response.items.map(inboxItemMarkup).join('')
          : '<p>No staff items need attention right now.</p>'}
      </div>
    `;

    panel.querySelector<HTMLFormElement>('#manual-quarantine-form')?.addEventListener(
      'submit',
      async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const values = new FormData(form);
        const tmid = String(values.get('tmid') ?? '').trim().toUpperCase();
        const match = tmid.match(/^TM([1-9]\d*)$/);
        const reason = String(values.get('reason') ?? '').trim();
        if (!match || !reason) {
          showActionMessage(form, 'Enter a valid TMID and reason.', 'error');
          return;
        }

        const submitter = event.submitter as HTMLButtonElement | null;
        if (!submitter) return;
        if (!requireSecondClick(submitter, `Click again to quarantine ${tmid}`)) {
          return;
        }

        await runButtonAction(
          submitter,
          'Quarantining…',
          async () => {
            await api('/api/activity/security/quarantine', {
              method: 'POST',
              body: JSON.stringify({
                tmidNumber: Number(match[1]),
                reason,
              }),
            });
            await loadStaffInbox();
          },
          { scope: form },
        );
      },
    );

    panel.querySelectorAll<HTMLButtonElement>('[data-ticket-open]').forEach(button=>button.addEventListener('click',()=>{
      const url=button.dataset.ticketOpen;
      if(url&&/^https:\/\/discord\.com\/channels\/\d+\/\d+$/.test(url))void discord?.commands.openExternalLink({url});
    }));
    panel.querySelectorAll<HTMLButtonElement>('[data-ticket-transfer]').forEach(button=>button.addEventListener('click',async()=>{
      const card=button.closest<HTMLElement>('.queue-item');
      const department=card?.querySelector<HTMLSelectElement>('[data-ticket-target]')?.value;
      if(!card||!department)return;
      if(button.dataset.confirmDepartment!==department){
        delete button.dataset.confirmArmed;
        button.textContent=button.dataset.confirmOriginal??button.textContent;
        delete button.dataset.confirmOriginal;
        button.dataset.confirmDepartment=department;
      }
      if(!requireSecondClick(button,'Confirm transfer to '+department))return;
      await runButtonAction(button,'Transferring…',async()=>{
        try{
          await api('/api/activity/staff/tickets/'+button.dataset.ticketTransfer+'/transfer',{method:'POST',body:JSON.stringify({department,expectedRevision:Number(button.dataset.revision)})});
          await loadStaffInbox();
          showActionMessage(panel,'Ticket transferred.','success');
        }catch(error){
          await loadStaffInbox();
          showActionMessage(panel,error instanceof Error?error.message:'Ticket transfer could not be confirmed. Refresh and retry the same department.','error');
        }
      },{scope:card});
    }));
    panel.querySelectorAll<HTMLButtonElement>('[data-review-quarantine]').forEach((button) => {
      button.addEventListener('click', () => {
        const caseId = button.dataset.reviewQuarantine;
        if (!caseId) return;

        mountQuarantineReview(
          panel,
          api,
          caseId,
          async () => {
            await loadStaffInbox();
          },
        );
      });
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-review-application]').forEach((button) => {
      button.addEventListener('click', () => {
        const applicationId = button.dataset.reviewApplication;
        if (!applicationId) return;

        mountApplicationReview(
          panel,
          api,
          applicationId,
          async () => {
            await loadStaffInbox();
          },
        );
      });
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-inbox-action]').forEach((button) => {
      button.addEventListener('click', async () => {
        const item = button.closest<HTMLElement>('[data-item-id]');
        const itemId = item?.dataset.itemId;
        const action = button.dataset.inboxAction;
        if (!item || !itemId || !action) return;

        if (action === 'claim') {
          await runButtonAction(
            button,
            'Claiming…',
            async () => {
              await runInboxAction(itemId, action);
              await loadStaffInbox();
            },
            { scope: item },
          );
          return;
        }

        const editor = item.querySelector<HTMLElement>('[data-inbox-editor]');
        const label = item.querySelector<HTMLElement>('[data-inbox-editor-label]');
        const note = item.querySelector<HTMLTextAreaElement>('[data-inbox-editor-note]');
        if (!editor || !label || !note) return;

        editor.hidden = false;
        editor.dataset.action = action;
        label.textContent =
          action === 'waiting'
            ? 'What are we waiting on?'
            : action === 'escalate'
              ? 'Escalation note (optional)'
              : 'Resolution note';
        note.value = '';
        note.focus();
      });
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-inbox-editor-cancel]').forEach((button) => {
      button.addEventListener('click', () => {
        const item = button.closest<HTMLElement>('[data-item-id]');
        const editor = item?.querySelector<HTMLElement>('[data-inbox-editor]');
        if (!editor) return;
        editor.hidden = true;
        delete editor.dataset.action;
      });
    });

    panel.querySelectorAll<HTMLButtonElement>('[data-inbox-editor-submit]').forEach((button) => {
      button.addEventListener('click', async () => {
        const item = button.closest<HTMLElement>('[data-item-id]');
        const itemId = item?.dataset.itemId;
        const editor = item?.querySelector<HTMLElement>('[data-inbox-editor]');
        const note = item?.querySelector<HTMLTextAreaElement>('[data-inbox-editor-note]');
        const action = editor?.dataset.action;
        if (!item || !itemId || !editor || !note || !action) return;

        const value = note.value.trim();
        if ((action === 'waiting' || action === 'resolve') && !value) {
          showActionMessage(item, 'Enter a note before saving.', 'error');
          note.focus();
          return;
        }

        await runButtonAction(
          button,
          action === 'waiting'
            ? 'Saving…'
            : action === 'escalate'
              ? 'Escalating…'
              : 'Resolving…',
          async () => {
            await runInboxAction(itemId, action, value);
            await loadStaffInbox();
          },
          { scope: item },
        );
      });
    });
  } catch (error) {
    panel.innerHTML = `
      <h2>Staff Inbox</h2>
      <p>Could not load staff work: ${escapeHtml(error instanceof Error ? error.message : String(error))}</p>
    `;
  }
}

function wireBootstrapAdmin(): void {
  const button = document.querySelector<HTMLButtonElement>('#bootstrap-admin');
  button?.addEventListener('click', async () => {
    await runButtonAction(
      button,
      'Claiming…',
      async () => {
        await api('/api/activity/admin/bootstrap', { method: 'POST' });
        await refreshContext();
        renderShell();
      },
      { scope: button },
    );
  });
}

function renderView(viewId: string): void {
  const views = availableViews();
  const view = views.find((candidate) => candidate.id === viewId) ?? views[0];
  const panel = document.querySelector<HTMLElement>('#view-panel');
  if (!panel || !view) return;

  let body = '<p>This section is scaffolded for the beta build.</p>';

  if (view.id === 'me') {
    const player = context?.player;
    const season = context?.activeSeason;
    const assignments = context?.staff.assignments ?? [];

    body = `
      <dl class="summary-grid">
        <div>
          <dt>Discord</dt>
          <dd>${escapeHtml(context?.displayName ?? 'Unknown')}</dd>
        </div>
        <div>
          <dt>Zenith ID</dt>
          <dd>${escapeHtml(player?.tmid ?? 'Not registered')}</dd>
        </div>
        <div>
          <dt>Trackmania</dt>
          <dd>${escapeHtml(player?.tmName || 'Not linked')}</dd>
        </div>
        <div>
          <dt>Membership</dt>
          <dd>${escapeHtml(player?.membershipStatus ?? 'Not linked')}</dd>
        </div>
        <div>
          <dt>Season</dt>
          <dd>${escapeHtml(season?.name ?? 'No active season')}</dd>
        </div>
        <div>
          <dt>Franchise</dt>
          <dd>${escapeHtml(context?.roster?.franchiseName ?? 'Not rostered')}</dd>
        </div>
        <div>
          <dt>Season Registration</dt>
          <dd>${context?.registration?.status === 'active' ? 'Playing' : 'Not registered'}</dd>
        </div>
      </dl>
      ${player?.tmid ? `
        <div class="subsection">
          <h3>Link Zenith Recorder</h3>
          <p>Only approve a code displayed in your own recorder. Never approve a code sent by another person.</p>
          <form id="recorder-pairing-form" class="inline-form">
            <label>Pairing code <input name="code" autocomplete="off" spellcheck="false" maxlength="19" required placeholder="XXXX-XXXX-XXXX-XXXX" /></label>
            <button type="submit" class="action primary">Approve recorder</button>
          </form>
          <h3>Linked Devices</h3>
          <p id="recorder-devices">Loading devices…</p>
          <button type="button" class="action secondary" id="refresh-recorder-devices">Refresh devices</button>
        </div>
      ` : ''}
      ${context?.staff.canBootstrapAdmin ? `
        <div class="subsection">
          <h3>Initial league setup</h3>
          <p>Your Discord account is authorized to claim the first Zenith League Admin grant.</p>
          <button type="button" class="action primary" id="bootstrap-admin">
            Claim League Admin
          </button>
        </div>
      ` : ''}
      ${assignments.length > 0 ? `
        <div class="subsection">
          <h3>Staff assignments</h3>
          <ul>
            ${assignments.map((assignment) => `
              <li>
                ${escapeHtml(assignment.department)} · ${escapeHtml(assignment.position)}
                ${assignment.is2ic ? ' · 2IC' : ''}
                ${assignment.temporary ? ' · Temp' : ''}
              </li>
            `).join('')}
          </ul>
        </div>
      ` : ''}
    `;
  } else if (view.id === 'registration') {
    body = '<p>Loading registration…</p>';
  } else if (view.id === 'teams') {
    body = '<p>Loading franchises…</p>';
  } else if (view.id === 'gm-dashboard') {
    body = '<p>Loading your franchise…</p>';
  } else if (view.id === 'staff-inbox') {
    body = '<p id="staff-inbox-loading">Loading staff work…</p>';
  } else if (view.id === 'league-admin') {
    body = '<p>Loading league-server configuration…</p>';
  } else if (view.id === 'staff-admin') {
    body = '<p>Loading staff-server configuration…</p>';
  } else if (view.id === 'statistics') {
    body = '';
  } else if (view.id === 'matches') {
    body = '<p>Loading matches…</p>';
  }

  panel.innerHTML = `<h2>${escapeHtml(view.label)}</h2>${body}`;

  if (view.id === 'me') {
    wireBootstrapAdmin();
    wireRecorderPairing();
    wireRecorderDevices();
    if(context?.personalStatisticsExportEnabled && context.player?.membershipStatus==='active' && context.serverScope==='league'){
      const exports=document.createElement('section');exports.className='subsection';panel.append(exports);
      mountPersonalStatisticsExport(exports,api);
    }
    if(context?.playerProfileEnabled && context.player?.membershipStatus==='active' && context.activeSeason && context.serverScope==='league'){
      const profile=document.createElement('section');profile.className='subsection';panel.append(profile);
      mountPlayerSeasonProfile(profile,api,context.activeSeason.seasonId);
    }
    if(context?.player?.tmid&&context.serverScope==='league'){
      const live=document.createElement('section');live.className='subsection';panel.append(live);mountLiveScrimStatus(live,api);
      const scrims=document.createElement('section');scrims.className='subsection';panel.append(scrims);
      mountScrimHistory(scrims,api,context.player.tmid);
    }
    if (context?.serverScope==='league' && context.player?.membershipStatus==='active') {
      const availability=document.createElement('section');availability.className='subsection';panel.append(availability);
      const now=Math.floor(Date.now()/1000);
      const teams=[...new Set((context.franchiseStaff??[]).filter(a=>['gm','agm','captain'].includes(a.position)&&(a.endsAt===null||a.endsAt>now)).map(a=>a.franchiseKey))];
      mountPracticeAvailability(availability,api,teams);
    }
    if (context?.player?.tmid && context.activeSeason) {
      const eligibility = document.createElement('section'); eligibility.className='subsection'; panel.append(eligibility);
      mountEligibilityPanel(eligibility,api,context.activeSeason.seasonId,'player');
    }
  }
  if (view.id === 'registration') {
    mountApplicationPanel(panel, api);
  }
  if (view.id === 'teams') {
    mountTeamsPanel(panel, api);
  }
  if (view.id === 'gm-dashboard') {
    mountGmDashboard(panel,api,refreshContext);
  }
  if (view.id === 'staff-inbox') {
    void loadStaffInbox();
  }
  if (view.id === 'league-admin') {
    mountLeagueAdminPanel(panel, api, refreshContext);
  }
  if (view.id === 'staff-admin') {
    mountStaffAdminPanel(panel, api, refreshContext);
  }
  if (view.id === 'statistics') {
    mountStatisticsPanel(panel,api,context?.playerProfileEnabled===true);
  }
  if (view.id === 'matches') {
    mountMatchesPanel(
      panel,
      api,
      context?.activeSeason?.seasonId ?? null,
      refreshContext,
      undefined,
      !!context?.availabilityEnabled,
    );
  }

  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((button) => {
    const active = button.dataset.view === view.id;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function renderShell(): void {
  const views = availableViews();

  app.innerHTML = `
    <section class="shell">
      <header class="hero">
        <div>
          <p class="eyebrow">ZENITH TRACKMANIA LEAGUE</p>
          <h1>Beta Operations</h1>
        </div>
        <div class="identity">
          <strong>${escapeHtml(context?.displayName ?? 'Zenith Member')}</strong>
          <span>${escapeHtml(context?.player?.tmid ?? 'Unregistered')}</span>
        </div>
      </header>

      <nav class="tabs" aria-label="Zenith beta sections">
        ${views.map((view, index) => `
          <button
            type="button"
            class="tab${index === 0 ? ' active' : ''}"
            data-view="${view.id}"
            aria-pressed="${index === 0 ? 'true' : 'false'}"
          >${escapeHtml(view.label)}</button>
        `).join('')}
      </nav>

      <section id="view-panel" class="panel" aria-live="polite"></section>
    </section>
  `;

  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((button) => {
    button.addEventListener('click', () => renderView(button.dataset.view ?? 'me'));
  });

  renderView(views[0]?.id ?? 'me');
}

async function setupDiscord(): Promise<void> {
  if (!clientId) throw new Error('VITE_DISCORD_CLIENT_ID is not configured.');

  discord = new DiscordSDK(clientId);
  await discord.ready();

  const authorization = await discord.commands.authorize({
    client_id: clientId,
    response_type: 'code',
    state: '',
    prompt: 'none',
    scope: ['identify', 'applications.commands'],
  });

  const tokenResponse = await fetch('/api/activity/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: authorization.code }),
  });

  const tokenBody = await tokenResponse.json() as {
    access_token?: string;
    error?: string;
  };

  if (!tokenResponse.ok || !tokenBody.access_token) {
    throw new Error(tokenBody.error ?? 'Discord authorization failed.');
  }

  accessToken = tokenBody.access_token;

  const authenticated = await discord.commands.authenticate({
    access_token: accessToken,
  });
  if (!authenticated) throw new Error('Discord authentication failed.');

  guildId = discord.guildId ?? '';
  if (!guildId) throw new Error('Open Zenith from inside a configured Zenith Discord server.');

  await refreshContext();
}

async function refreshContext(): Promise<void> {
  context = await api<ActivityContext>('/api/activity/context');
}

async function start(): Promise<void> {
  app.innerHTML = `
    <section class="shell">
      <div class="panel startup">
        <p class="eyebrow">ZENITH TRACKMANIA LEAGUE</p>
        <h1>Connecting…</h1>
        <p>Verifying your Discord session.</p>
      </div>
    </section>
  `;

  try {
    await setupDiscord();
    renderShell();
  } catch (error) {
    const message = readableError(error);
    app.innerHTML = `
      <section class="shell">
        <div class="panel startup">
          <p class="eyebrow">ZENITH TRACKMANIA LEAGUE</p>
          <h1>Could not start Zenith</h1>
          <p>${escapeHtml(message)}</p>
        </div>
      </section>
    `;
  }
}

void start();

function wireRecorderPairing(): void {
  const form=document.querySelector<HTMLFormElement>('#recorder-pairing-form');
  form?.addEventListener('submit',async event=>{
    event.preventDefault();
    const button=event.submitter as HTMLButtonElement|null;
    if(!button)return;
    const code=String(new FormData(form).get('code')??'').trim().toUpperCase().replace(/-/g,'');
    if(!/^[0-9A-F]{16}$/.test(code)){
      showActionMessage(form,'Enter the 16-character code shown in your recorder.','error');
      return;
    }
    if(!requireSecondClick(button,'Click again to authorize your recorder'))return;
    await runButtonAction(button,'Authorizing…',async()=>{
      await api('/api/activity/recorder/pairing/approve',{method:'POST',headers:{'X-Zenith-Pairing-Code':code}});
      form.reset();
      void loadRecorderDevices();
      showActionMessage(form,'Recorder approved. Return to Trackmania to finish linking.');
    },{scope:form});
  });
}

type RecorderDevice={deviceId:string;createdAt:number;lastUsedAt:number|null;revokedAt:number|null};
async function loadRecorderDevices():Promise<void>{
 const host=document.querySelector<HTMLElement>('#recorder-devices');
 if(!host)return;
 try{
  const {devices}=await api<{devices:RecorderDevice[]}>('/api/activity/recorder/devices');
  if(!host.isConnected)return;
  host.replaceChildren();
  const date=(t:number|null)=>t===null?'Never':new Date(t*1000).toLocaleString();
  if(!devices.length){host.textContent='No linked recorder installations.';return;}
  for(const device of devices){
   const row=document.createElement('span');
   row.style.display='block';
   row.textContent='Device '+device.deviceId.slice(0,8)+' · Authorized '+date(device.createdAt)+' · Last used '+date(device.lastUsedAt)+' · '+(device.revokedAt===null?'Active':'Revoked');
   host.append(row);
   if(device.revokedAt!==null)continue;
   const button=document.createElement('button');
   button.type='button';button.className='action secondary';button.textContent='Revoke device';
   row.append(' ',button);
   button.addEventListener('click',async()=>{
    if(!requireSecondClick(button,'Confirm revocation'))return;
    await runButtonAction(button,'Revoking…',async()=>{
     await api('/api/activity/recorder/devices/'+encodeURIComponent(device.deviceId)+'/revoke',{method:'POST'});
     await loadRecorderDevices();
     showActionMessage(host,'Recorder authorization revoked.','success');
    },{scope:host});
   });
  }
 }catch(error){if(host.isConnected)host.textContent='Could not load devices: '+readableError(error);}
}
function wireRecorderDevices():void{
 document.querySelector('#refresh-recorder-devices')?.addEventListener('click',()=>void loadRecorderDevices());
 void loadRecorderDevices();
}
