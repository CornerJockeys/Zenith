import {mountTransactionWindowAdmin} from './transaction-window-admin';
import {mountDiscordDestinationDrafts} from './discord-destinations';
import {mountCorrectionAdmin} from './correction-admin';
import {mountCompetitionControls} from './competition-controls';
import {mountScrimRoomAdmin} from './scrim-room-admin';
import {mountFfaScrimAdmin} from './ffa-scrim-admin';
import {mountScrimEconomyAdmin} from './scrim-economy-admin';
import {mountVerificationAdmin} from './verification-admin';
import {mountFixtureManagement} from './fixture-management';
import {mountRecorderWhitelistAdmin} from './recorder-whitelist-admin';
import { mountFixtureDrafts } from './fixture-drafts';
import { mountCalendarAdmin } from './calendar-admin';
import {
  requireSecondClick,
  runButtonAction,
  showActionMessage,
} from './ui-actions';

import {
  franchiseAdminMarkup,
  wireFranchiseAdmin,
  type FranchiseAdminData,
} from './franchise-admin';

export type ActivityApi = <T>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

type Season = {
  seasonId: string;
  name: string;
  status: string;
  startsAt: number | null;
  endsAt: number | null;
  registrationOpensAt: number | null;
  registrationClosesAt: number | null;
  updatedAt: number;
};

type LeagueMap = {
  mapId: string;
  mapUid: string | null;
  name: string;
  status: string;
  updatedAt: number;
};

type SeasonMap = {
  seasonId: string;
  mapId: string;
  mapUid: string | null;
  name: string;
  roundKey: string;
  slotOrder: number;
  status: string;
};

type ApplicationQuestion = {
  questionKey: string;
  prompt: string;
  inputType: 'text' | 'textarea' | 'number' | 'yes_no';
  required: boolean;
  enabled: boolean;
  displayOrder: number;
};

type RuntimeSettingDefinition = {
  label: string;
  type: string;
  defaultValue: unknown;
  options?: Array<{value:string;label:string}>;
  serverScope?: 'league' | 'staff';
};

type LeaguePresentationConfig = {
  labels: Record<string, string>;
  applicationQuestions: ApplicationQuestion[];
  settings: Record<string, unknown>;
  settingDefinitions: Record<string, RuntimeSettingDefinition>;
};

type AdminConfig = {
  seasons: Season[];
  maps: LeagueMap[];
  seasonMaps: SeasonMap[];
};


type SeasonRegistrationAdminData = {
  activeSeason: Season | null;
  registrations: Array<{
    tmid: string;
    tmidNumber: number;
    tmName: string;
    status: string;
    registeredAt: number;
    updatedAt: number;
    franchiseKey: string | null;
    franchiseName: string | null;
    franchiseShortName: string | null;
  }>;
};

const configurableLabelKeys = [
  ['franchise.position.gm', 'Franchise GM title'],
  ['franchise.position.agm', 'Franchise AGM title'],
  ['franchise.position.captain', 'Franchise Captain title'],
  ['roster.role.player', 'Roster player title'],
] as const;

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;',
  })[character] ?? character);
}

function localInput(timestamp: number | null): string {
  if (timestamp == null) return '';
  const date = new Date(timestamp * 1000);
  const pad = (value: number) => String(value).padStart(2, '0');
  return [
    date.getFullYear(),
    '-',
    pad(date.getMonth() + 1),
    '-',
    pad(date.getDate()),
    'T',
    pad(date.getHours()),
    ':',
    pad(date.getMinutes()),
  ].join('');
}

function unixFromLocal(value: string): number | null {
  const normalized = value.trim();
  if (!normalized) return null;
  const milliseconds = new Date(normalized).getTime();
  if (!Number.isFinite(milliseconds)) return null;
  return Math.floor(milliseconds / 1000);
}


function formatRegisteredAt(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp * 1000));
}

function registrationListMarkup(data: SeasonRegistrationAdminData): string {
  if (!data.activeSeason) {
    return '<p>No active season is available for registrations.</p>';
  }

  return `
    <div class="admin-subsection">
      <div class="admin-section-heading">
        <div>
          <h4>Registered Players — ${escapeHtml(data.activeSeason.name)}</h4>
          <p>${data.registrations.length} player${data.registrations.length === 1 ? '' : 's'} currently registered.</p>
        </div>
      </div>
      <div class="map-list">
        ${data.registrations.length > 0
          ? data.registrations.map((registration) => `
            <article class="map-row">
              <div>
                <strong>
                  ${escapeHtml(registration.tmid)} ·
                  ${escapeHtml(registration.tmName || 'Unknown Trackmania player')}
                </strong>
                <span>
                  Registered ${escapeHtml(formatRegisteredAt(registration.registeredAt))}
                  ${registration.franchiseName
                    ? ` · ${escapeHtml(registration.franchiseName)}`
                    : ' · Unrostered'}
                </span>
              </div>
            </article>
          `).join('')
          : '<p>No players have registered for the active season yet.</p>'}
      </div>
    </div>
  `;
}

function seasonCard(season: Season): string {
  return `
    <article class="admin-card" data-season-id="${escapeHtml(season.seasonId)}">
      <div class="admin-card-heading">
        <div>
          <span class="queue-meta">${escapeHtml(season.seasonId)}</span>
          <h3>${escapeHtml(season.name)}</h3>
        </div>
        <span class="queue-status">${escapeHtml(season.status)}</span>
      </div>

      <div class="admin-fields">
        <label>
          Registration opens
          <input
            type="datetime-local"
            data-registration-opens
            value="${escapeHtml(localInput(season.registrationOpensAt))}"
          />
        </label>
        <label>
          Registration closes
          <input
            type="datetime-local"
            data-registration-closes
            value="${escapeHtml(localInput(season.registrationClosesAt))}"
          />
        </label>
      </div>

      <div class="admin-actions">
        <button type="button" class="mini-action" data-save-registration-window>
          Save registration window
        </button>
        ${season.status !== 'active' ? `
          <button type="button" class="mini-action resolve" data-activate-season>
            Make active
          </button>
        ` : ''}
      </div>
    </article>
  `;
}

function mapAssignmentCard(assignment: SeasonMap): string {
  return `
    <article class="map-row"
      data-season-id="${escapeHtml(assignment.seasonId)}"
      data-map-id="${escapeHtml(assignment.mapId)}"
      data-round-key="${escapeHtml(assignment.roundKey)}">
      <div>
        <strong>${escapeHtml(assignment.name)}</strong>
        <span>
          ${assignment.roundKey ? `Round: ${escapeHtml(assignment.roundKey)} · ` : ''}
          Slot ${assignment.slotOrder}
        </span>
      </div>
      <button type="button" class="mini-action" data-remove-season-map>Remove</button>
    </article>
  `;
}


function runtimeSettingsMarkup(config: LeaguePresentationConfig): string {
  return Object.entries(config.settingDefinitions)
    .filter(([key, definition]) => definition.serverScope === 'league' && key !== 'discord.channel.scheduling')
    .map(([key, definition]) => {
    const value = config.settings[key] ?? definition.defaultValue ?? '';
    const unavailable = key === 'scrim.beta_operational_state' && value === 'unavailable';
    return `
      <label class="config-row" data-setting-key="${escapeHtml(key)}">
        <span>
          <strong>${escapeHtml(definition.label)}</strong>
          <small>${escapeHtml(key)}</small>
        </span>
        ${definition.type === 'boolean'
          ? `<input type="checkbox" data-setting-value ${value === true ? 'checked' : ''} />`
          : definition.type === 'choice'
          ? `<select data-setting-value ${unavailable ? 'disabled' : ''}>${(definition.options??[]).map(option=>`<option value="${escapeHtml(option.value)}" ${value===option.value?'selected':''}>${escapeHtml(option.label)}</option>`).join('')}</select>`
          : `<input
          type="${definition.type === 'map_count' ? 'number' : 'text'}"
          value="${escapeHtml(String(value ?? ''))}"
          placeholder="Not configured"
          data-setting-value
        />`}
        <button type="button" class="mini-action resolve" data-save-setting ${unavailable ? 'disabled' : ''}>Save</button>
      </label>
    `;
    }).join('');
}

function labelEditorMarkup(labels: Record<string, string>): string {
  return configurableLabelKeys.map(([key, description]) => `
    <label class="config-row" data-label-key="${escapeHtml(key)}">
      <span>
        <strong>${escapeHtml(description)}</strong>
        <small>${escapeHtml(key)}</small>
      </span>
      <input
        type="text"
        maxlength="120"
        value="${escapeHtml(labels[key] ?? '')}"
        data-label-value
      />
      <button type="button" class="mini-action" data-save-label>Save</button>
      <button type="button" class="mini-action" data-reset-label>Default</button>
    </label>
  `).join('');
}

function questionEditorMarkup(question: ApplicationQuestion): string {
  return `
    <article class="question-editor" data-question-key="${escapeHtml(question.questionKey)}">
      <div class="admin-card-heading">
        <div>
          <span class="queue-meta">${escapeHtml(question.questionKey)}</span>
          <h4>${escapeHtml(question.prompt)}</h4>
        </div>
        <span class="queue-status">${question.enabled ? 'enabled' : 'disabled'}</span>
      </div>
      <div class="question-editor-grid">
        <label>
          Prompt
          <input type="text" maxlength="500" data-question-prompt value="${escapeHtml(question.prompt)}" />
        </label>
        <label>
          Input type
          <select data-question-type>
            ${['text', 'textarea', 'number', 'yes_no'].map((type) =>
              `<option value="${type}" ${question.inputType === type ? 'selected' : ''}>${type}</option>`
            ).join('')}
          </select>
        </label>
        <label>
          Order
          <input type="number" min="0" max="9999" data-question-order value="${question.displayOrder}" />
        </label>
        <label class="check-row">
          <input type="checkbox" data-question-required ${question.required ? 'checked' : ''} />
          Required
        </label>
        <label class="check-row">
          <input type="checkbox" data-question-enabled ${question.enabled ? 'checked' : ''} />
          Enabled
        </label>
      </div>
      <div class="admin-actions">
        <button type="button" class="mini-action resolve" data-save-question>Save question</button>
      </div>
    </article>
  `;
}

export function mountLeagueAdminPanel(
  panel: HTMLElement,
  api: ActivityApi,
  onChanged: () => Promise<void>,
): void {
  type AdminTab = 'overview' | 'league' | 'teams' | 'competition' | 'scrims' | 'players' | 'admissions' | 'discord';
  let activeTab: AdminTab = 'overview';
  const tabs: Array<{key: AdminTab; label: string}> = [
    {key:'overview',label:'Overview'}, {key:'league',label:'League'},
    {key:'teams',label:'Teams'}, {key:'competition',label:'Competition'},
    {key:'scrims',label:'Scrims'},
    {key:'players',label:'Players'}, {key:'admissions',label:'Admissions'},
    {key:'discord',label:'Discord'},
  ];
  const load = async (): Promise<void> => {
    panel.innerHTML = '<h2>League Admin</h2><p>Loading league-server configuration…</p>';

    try {
      const [
        config,
        presentation,
        franchiseAdmin,
        registrationAdmin,
      ] = await Promise.all([
        api<AdminConfig>('/api/activity/admin/config'),
        api<LeaguePresentationConfig>('/api/activity/admin/presentation'),
        api<FranchiseAdminData>('/api/activity/admin/franchises'),
        api<SeasonRegistrationAdminData>('/api/activity/admin/registrations'),
      ]);
      const activeSeason = config.seasons.find((season) => season.status === 'active') ?? null;
      const activeMaps = config.maps.filter((map) => map.status === 'active');
      const assignments = activeSeason
        ? config.seasonMaps.filter(
            (assignment) =>
              assignment.seasonId === activeSeason.seasonId &&
              assignment.status === 'active',
          )
        : [];

      panel.innerHTML = `
        <h2>League Admin</h2>

        <section class="admin-section">
          <div class="admin-section-heading">
            <div>
              <h3>League server Discord mappings</h3>
              <p>These mappings belong to the league server only. Franchise roles and nickname prefixes are never synced to the staff server.</p>
            </div>
          </div>
          <div class="config-list">
            ${runtimeSettingsMarkup(presentation)}
          </div>
          <div class="admin-actions">
            <button type="button" class="action secondary" id="resync-discord-roles">
              Resync League Discord
            </button>
          </div>
          <p class="hint">Resync checks league-member, quarantine, franchise-position and team roles, plus franchise nickname prefixes.</p>
        </section>

        <section class="admin-section">
          <div class="admin-section-heading">
            <div>
              <h3>League terminology</h3>
              <p>Change what Zenith displays without changing internal permission keys.</p>
            </div>
          </div>
          <div class="config-list">
            ${labelEditorMarkup(presentation.labels)}
          </div>
        </section>

        <section class="admin-section">
          <div class="admin-section-heading">
            <div>
              <h3>Application questions</h3>
              <p>Prompts and presentation are editable; historical submissions keep the exact schema they were submitted against.</p>
            </div>
          </div>
          <form id="add-question-form" class="inline-form">
            <label>
              Question key
              <input name="questionKey" required maxlength="64" placeholder="question_4" />
            </label>
            <label>
              Prompt
              <input name="prompt" required maxlength="500" placeholder="Question 4" />
            </label>
            <label>
              Type
              <select name="inputType">
                <option value="textarea">textarea</option>
                <option value="text">text</option>
                <option value="number">number</option>
                <option value="yes_no">yes/no</option>
              </select>
            </label>
            <label>
              Order
              <input name="displayOrder" type="number" min="0" max="9999" value="40" />
            </label>
            <button type="submit" class="action primary">Add question</button>
          </form>
          <div class="question-editor-list">
            ${presentation.applicationQuestions.map(questionEditorMarkup).join('')}
          </div>
        </section>

        <section class="admin-section">
          <div class="admin-section-heading">
            <div>
              <h3>Seasons</h3>
              <p>Create seasons, change the active season, and set the registration window.</p>
            </div>
          </div>

          <form id="create-season-form" class="inline-form">
            <label>
              Season ID
              <input name="seasonId" required maxlength="64" placeholder="beta" />
            </label>
            <label>
              Display name
              <input name="name" required maxlength="100" placeholder="Zenith Beta Season" />
            </label>
            <button class="action primary" type="submit">Create season</button>
          </form>

          <div class="admin-grid">
            ${config.seasons.length > 0
              ? config.seasons.map(seasonCard).join('')
              : '<p>No seasons have been created yet.</p>'}
          </div>

          ${registrationListMarkup(registrationAdmin)}
        </section>

        ${franchiseAdminMarkup(
          franchiseAdmin,
          presentation.labels,
          config.seasons,
        )}

        <section class="admin-section">
          <div class="admin-section-heading">
            <div>
              <h3>Maps</h3>
              <p>Add maps to Zenith and manage the active season's map pool.</p>
            </div>
          </div>

          <form id="add-map-form" class="inline-form">
            <label>
              Map UID
              <input name="mapUid" required maxlength="128" />
            </label>
            <label>
              Map name
              <input name="name" required maxlength="120" />
            </label>
            <button class="action primary" type="submit">Add map</button>
          </form>

          ${activeSeason ? `
            <div class="admin-subsection">
              <h4>${escapeHtml(activeSeason.name)} map pool</h4>
              <form id="assign-map-form" class="inline-form">
                <label>
                  Map
                  <select name="mapId" required>
                    <option value="">Choose a map</option>
                    ${activeMaps.map((map) => `
                      <option value="${escapeHtml(map.mapId)}">${escapeHtml(map.name)}</option>
                    `).join('')}
                  </select>
                </label>
                <label>
                  Round / group
                  <input name="roundKey" maxlength="80" placeholder="Optional" />
                </label>
                <label>
                  Order
                  <input name="slotOrder" type="number" min="0" max="999" value="0" />
                </label>
                <button class="action primary" type="submit">Assign map</button>
              </form>

              <div class="map-list">
                ${assignments.length > 0
                  ? assignments.map(mapAssignmentCard).join('')
                  : '<p>No maps are assigned to the active season yet.</p>'}
              </div>
            </div>
          ` : '<p>Create and activate a season before assigning its map pool.</p>'}
        </section>
      `;


      // Existing feature forms and handlers are kept intact; tabs only change visibility.
      const sections = Array.from(panel.children).filter(
        (node): node is HTMLElement => node instanceof HTMLElement && node.classList.contains('admin-section'),
      );
      const areaFor = (heading: string): AdminTab => {
        if (heading.includes('Discord')) return 'discord';
        if (heading.includes('terminology') || heading === 'Seasons') return 'league';
        if (heading.includes('Franchises')) return 'teams';
        if (heading === 'Maps' || heading === 'Matches') return 'competition';
        if (heading.includes('Application questions')) return 'admissions';
        return 'overview';
      };
      for (const section of sections) {
        const heading = section.querySelector('h3')?.textContent?.trim() ?? '';
        section.dataset.adminArea = areaFor(heading);
      }
      const transactionWindow=document.createElement('section');
      transactionWindow.className='admin-section';
      transactionWindow.dataset.adminArea='league';
      const firstLeague=sections.find(section=>section.dataset.adminArea==='league');
      if(firstLeague)firstLeague.before(transactionWindow);else panel.append(transactionWindow);
      mountTransactionWindowAdmin(transactionWindow,api,config.seasons);
      const navigation = document.createElement('nav');
      navigation.className = 'admin-tab-nav';
      navigation.setAttribute('aria-label', 'Admin sections');
      navigation.innerHTML = tabs.map(tab =>
        `<button type="button" class="mini-action" data-admin-tab="${tab.key}">${tab.label}</button>`
      ).join('');
      panel.querySelector('h2')?.after(navigation);
      const dashboard = document.createElement('section');
      dashboard.className = 'admin-section';
      dashboard.dataset.adminArea = 'overview';
      dashboard.innerHTML = `
        <div class="admin-section-heading"><div><h3>Overview</h3>
          <p>Current league status and administration shortcuts.</p></div></div>
        <div class="admin-grid">
          <article class="admin-card"><h4>Active season</h4>
            <p>${escapeHtml(activeSeason?.name ?? 'No active season')}</p></article>
          <article class="admin-card"><h4>Teams</h4>
            <p>${franchiseAdmin.franchises.filter(team => team.status === 'active').length} active franchises</p></article>
          <article class="admin-card"><h4>Active maps</h4>
            <p>${activeMaps.length} maps available</p></article>
          <article class="admin-card"><h4>Registered players</h4>
            <p>${registrationAdmin.registrations.length} registrations</p></article>
        </div>`;
      navigation.after(dashboard);
      const players = document.createElement('section');
      players.className = 'admin-section';
      players.dataset.adminArea = 'players';
      players.innerHTML = `<div class="admin-section-heading"><div><h3>Players</h3>
        <p>Season registration records are managed from the League section. Detailed player identity, eligibility, and roster management will be connected here as those Admin endpoints become available.</p></div></div>`;
      panel.append(players);
      const admissions = document.createElement('section');
      admissions.className = 'admin-section';
      admissions.dataset.adminArea = 'admissions';
      admissions.innerHTML = `<div class="admin-section-heading"><div><h3>Admission decisions</h3>
        <p>Question configuration is available below. Applicant review, Discord username, submitted answers, and Approve / Deny / Defer actions require a dedicated authorized application queue before they can be enabled.</p></div></div>`;
      panel.append(admissions);
      const competition = document.createElement('section');
      competition.className = 'admin-section';
      competition.dataset.adminArea = 'competition';
      competition.innerHTML = `<div class="admin-section-heading"><div><h3>Match verification and publication</h3>
        <p>Match-specific evidence and publication controls will appear here once the verifier integration and publication projections are tested. No unverified match can be published from this interface.</p></div></div>`;
      panel.append(competition);
      mountVerificationAdmin(competition,api,onChanged);
      const controls=document.createElement('section');controls.className='admin-section';controls.dataset.adminArea='competition';panel.append(controls);mountCompetitionControls(controls,api);
      const sharedEconomy=document.createElement('section');sharedEconomy.className='admin-section';sharedEconomy.dataset.adminArea='competition';panel.append(sharedEconomy);mountScrimEconomyAdmin(sharedEconomy,api,'competition');
      const corrections=document.createElement('section');corrections.className='admin-section';corrections.dataset.adminArea='competition';panel.append(corrections);mountCorrectionAdmin(corrections,api);
      const scrimSettings=document.createElement('section');
      scrimSettings.className='admin-section';
      scrimSettings.dataset.adminArea='scrims';
      scrimSettings.innerHTML=`<div class="admin-section-heading"><div><h3>Scrim operations</h3>
        <p>The closed beta controls the isolated testing queue only. Production scrim operations are separate. Save the intended environment's setting and verify the returned state. Disabling admission does not cancel active sessions.</p></div></div><div class="config-list"></div>`;
      panel.append(scrimSettings);
      const roomConfig=document.createElement('section');roomConfig.className='admin-section';roomConfig.dataset.adminArea='scrims';panel.append(roomConfig);mountScrimRoomAdmin(roomConfig,api);
      const ffaConfig=document.createElement('section');ffaConfig.className='admin-section';ffaConfig.dataset.adminArea='scrims';panel.append(ffaConfig);mountFfaScrimAdmin(ffaConfig,api);
      const scrimEconomy=document.createElement('section');scrimEconomy.className='admin-section';scrimEconomy.dataset.adminArea='scrims';panel.append(scrimEconomy);mountScrimEconomyAdmin(scrimEconomy,api,'scrims',config.seasons);
      const calendarSection=document.createElement("section");
      calendarSection.className="admin-section";
      calendarSection.dataset.adminArea="competition";
      panel.append(calendarSection);
      mountCalendarAdmin(calendarSection,api,config.seasons,onChanged);
      const draftSection=document.createElement("section");
      draftSection.className="admin-section";draftSection.dataset.adminArea="competition";panel.append(draftSection);
      mountFixtureDrafts(draftSection,api,config.seasons,franchiseAdmin.franchises,onChanged);
      const managementSection=document.createElement("section");managementSection.className="admin-section";managementSection.dataset.adminArea="competition";panel.append(managementSection);
      mountFixtureManagement(managementSection,api,config.seasons,onChanged);
      const recorderApprovals=document.createElement('section');recorderApprovals.className='admin-section';recorderApprovals.dataset.adminArea='competition';panel.append(recorderApprovals);
      mountRecorderWhitelistAdmin(recorderApprovals,api,config.maps);
      // Move existing settings into their own admin sections before wiring the save handlers.
      const discordSettings = sections.find(section =>
        section.querySelector('h3')?.textContent?.includes('Discord mappings'));
      if (discordSettings) {
        const destinations=document.createElement('section');
        destinations.className='admin-section';destinations.dataset.adminArea='discord';panel.append(destinations);
        mountDiscordDestinationDrafts(destinations,api);
        const verificationSettings = document.createElement('section');
        verificationSettings.className = 'admin-section';
        verificationSettings.dataset.adminArea = 'competition';
        verificationSettings.innerHTML = `<div class="admin-section-heading"><div>
          <h3>Competition format & verification rules</h3>
          <p>Configurable Cup mode, map count, finalist settings and verification enforcement. Slot inheritance choices are defaults for future season policy revisions, not changes to existing slots or historical results. Other settings apply to legacy snapshot workflows.</p>
          </div></div><div class="config-list"></div>`;
        const target = verificationSettings.querySelector('.config-list');
        const scrimTarget = scrimSettings.querySelector('.config-list');
        discordSettings.querySelectorAll<HTMLElement>('[data-setting-key]').forEach(row => {
          const key = row.dataset.settingKey ?? '';
          if (key.startsWith('scrim.')) scrimTarget?.append(row);
          else if (key.startsWith('match.') || key.startsWith('verification.') || key.startsWith('competition.')) target?.append(row);
        });
        panel.append(verificationSettings);
      }
      const applyTab = () => {
        panel.querySelectorAll<HTMLElement>('[data-admin-area]').forEach(section => {
          section.hidden = section.dataset.adminArea !== activeTab;
          section.style.display = section.hidden ? 'none' : '';
        });
        navigation.querySelectorAll<HTMLButtonElement>('[data-admin-tab]').forEach(button => {
          const selected = button.dataset.adminTab === activeTab;
          button.setAttribute('aria-pressed', String(selected));
          button.classList.toggle('resolve', selected);
        });
      };
      navigation.querySelectorAll<HTMLButtonElement>('[data-admin-tab]').forEach(button => {
        button.addEventListener('click', () => {
          activeTab = button.dataset.adminTab as AdminTab;
          applyTab();
        });
      });
      applyTab();

      panel.querySelector<HTMLButtonElement>('#resync-discord-roles')?.addEventListener(
        'click',
        async (event) => {
          const button = event.currentTarget as HTMLButtonElement;
          await runButtonAction(
            button,
            'Resyncing…',
            async () => {
              const result = await api<{
                targets: number;
                added: number;
                franchise?: {
                  members: number;
                  rolesCreated: number;
                  rolesAdded: number;
                  rolesRemoved: number;
                  nicknamesChanged: number;
                  failures: number;
                  errors?: Array<{
                    tmid?: string;
                    operation?: string;
                    status?: number;
                    message: string;
                  }>;
                  warnings?: string[];
                };
                failures?: number;
              }>(
                '/api/activity/admin/role-sync/league',
                { method: 'POST' },
              );

              const franchise = result.franchise;
              const details = franchise
                ? [
                    ...(franchise.errors ?? []).map((error) =>
                      [
                        error.tmid,
                        error.operation,
                        error.status ? `HTTP ${error.status}` : '',
                        error.message,
                      ].filter(Boolean).join(' · ')
                    ),
                    ...(franchise.warnings ?? []).map((warning) => `Warning · ${warning}`),
                  ]
                : [];

              const totalFailures =
                Number(result.failures ?? 0) +
                Number(franchise?.failures ?? 0);

              showActionMessage(
                button,
                franchise
                  ? [
                      `League Discord sync completed.`,
                      `${result.targets} role targets checked.`,
                      `${franchise.members} franchise member${franchise.members === 1 ? '' : 's'} reconciled.`,
                      `${franchise.nicknamesChanged} nickname${franchise.nicknamesChanged === 1 ? '' : 's'} updated.`,
                      totalFailures > 0
                        ? `${totalFailures} Discord action${totalFailures === 1 ? '' : 's'} failed.`
                        : '',
                      details.length > 0 ? `\n${details.join('\n')}` : '',
                    ].filter(Boolean).join(' ')
                  : `Discord sync completed for ${result.targets} role assignments.`,
                totalFailures > 0 ? 'error' : 'success',
              );
            },
            { scope: button },
          );
        },
      );

      panel.querySelectorAll<HTMLElement>('[data-setting-key]').forEach((row) => {
        const key = row.dataset.settingKey;
        if (!key) return;

        row.querySelector<HTMLButtonElement>('[data-save-setting]')?.addEventListener('click', async () => {
          const settingInput = row.querySelector<HTMLInputElement | HTMLSelectElement>('[data-setting-value]');
          const value = settingInput instanceof HTMLInputElement && settingInput.type === 'checkbox' ? settingInput.checked : settingInput?.type === 'number' ? Number(settingInput.value) : settingInput?.value.trim() ?? '';
          const button = row.querySelector<HTMLButtonElement>('[data-save-setting]');
          if (!button) return;
          await runButtonAction(
            button,
            'Saving…',
            async () => {
              await api(`/api/activity/admin/settings/${encodeURIComponent(key)}`, {
                method: 'PUT',
                body: JSON.stringify({ value }),
              });
              await load();
            },
            { scope: row },
          );
        });
      });

      panel.querySelectorAll<HTMLElement>('[data-label-key]').forEach((row) => {
        const key = row.dataset.labelKey;
        if (!key) return;

        row.querySelector<HTMLButtonElement>('[data-save-label]')?.addEventListener('click', async () => {
          const value = row.querySelector<HTMLInputElement>('[data-label-value]')?.value.trim() ?? '';
          if (!value) return;
          const button = row.querySelector<HTMLButtonElement>('[data-save-label]');
          if (!button) return;
          await runButtonAction(
            button,
            'Saving…',
            async () => {
              await api(`/api/activity/admin/labels/${encodeURIComponent(key)}`, {
                method: 'PUT',
                body: JSON.stringify({ value }),
              });
              await onChanged();
              await load();
            },
            { scope: row },
          );
        });

        row.querySelector<HTMLButtonElement>('[data-reset-label]')?.addEventListener('click', async () => {
          const button = row.querySelector<HTMLButtonElement>('[data-reset-label]');
          if (!button) return;
          await runButtonAction(
            button,
            'Resetting…',
            async () => {
              await api(`/api/activity/admin/labels/${encodeURIComponent(key)}`, {
                method: 'DELETE',
              });
              await onChanged();
              await load();
            },
            { scope: row },
          );
        });
      });

      const addQuestion = panel.querySelector<HTMLFormElement>('#add-question-form');
      addQuestion?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const values = new FormData(addQuestion);
        const questionKey = String(values.get('questionKey') ?? '').trim().toLowerCase();
        const prompt = String(values.get('prompt') ?? '').trim();
        const inputType = String(values.get('inputType') ?? 'textarea');
        const displayOrder = Number(values.get('displayOrder') ?? 0);
        if (!questionKey || !prompt || !Number.isSafeInteger(displayOrder)) return;

        try {
          await api(
            `/api/activity/admin/application-questions/${encodeURIComponent(questionKey)}`,
            {
              method: 'PUT',
              body: JSON.stringify({
                prompt,
                inputType,
                displayOrder,
                required: true,
                enabled: true,
              }),
            },
          );
          await load();
        } catch (error) {
          window.alert(error instanceof Error ? error.message : String(error));
        }
      });

      panel.querySelectorAll<HTMLElement>('[data-question-key]').forEach((row) => {
        const key = row.dataset.questionKey;
        if (!key) return;

        row.querySelector<HTMLButtonElement>('[data-save-question]')?.addEventListener('click', async () => {
          const prompt = row.querySelector<HTMLInputElement>('[data-question-prompt]')?.value.trim() ?? '';
          const inputType = row.querySelector<HTMLSelectElement>('[data-question-type]')?.value ?? '';
          const displayOrder = Number(
            row.querySelector<HTMLInputElement>('[data-question-order]')?.value ?? 0,
          );
          const required =
            row.querySelector<HTMLInputElement>('[data-question-required]')?.checked ?? false;
          const enabled =
            row.querySelector<HTMLInputElement>('[data-question-enabled]')?.checked ?? false;

          if (!prompt || !Number.isSafeInteger(displayOrder)) return;

          const button = row.querySelector<HTMLButtonElement>('[data-save-question]');
          if (!button) return;
          await runButtonAction(
            button,
            'Saving…',
            async () => {
              await api(
                `/api/activity/admin/application-questions/${encodeURIComponent(key)}`,
                {
                  method: 'PUT',
                  body: JSON.stringify({
                    prompt,
                    inputType,
                    displayOrder,
                    required,
                    enabled,
                  }),
                },
              );
              await load();
            },
            { scope: row },
          );
        });
      });

      wireFranchiseAdmin(
        panel,
        api,
        load,
      );

      const createSeason = panel.querySelector<HTMLFormElement>('#create-season-form');
      createSeason?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = new FormData(createSeason);
        const seasonId = String(form.get('seasonId') ?? '').trim();
        const name = String(form.get('name') ?? '').trim();
        if (!seasonId || !name) return;

        try {
          await api('/api/activity/admin/seasons', {
            method: 'POST',
            body: JSON.stringify({ seasonId, name }),
          });
          await onChanged();
          await load();
        } catch (error) {
          window.alert(error instanceof Error ? error.message : String(error));
        }
      });

      panel.querySelectorAll<HTMLElement>('[data-season-id]').forEach((card) => {
        const seasonId = card.dataset.seasonId;
        if (!seasonId) return;

        card.querySelector<HTMLButtonElement>('[data-activate-season]')?.addEventListener(
          'click',
          async (event) => {
            const button = event.currentTarget as HTMLButtonElement;
            if (!requireSecondClick(button, 'Click again to make active')) return;

            await runButtonAction(
              button,
              'Activating…',
              async () => {
                await api(
                  `/api/activity/admin/seasons/${encodeURIComponent(seasonId)}/activate`,
                  { method: 'POST' },
                );
                await onChanged();
                await load();
              },
              { scope: card },
            );
          },
        );

        card.querySelector<HTMLButtonElement>('[data-save-registration-window]')?.addEventListener(
          'click',
          async () => {
            const opensValue =
              card.querySelector<HTMLInputElement>('[data-registration-opens]')?.value ?? '';
            const closesValue =
              card.querySelector<HTMLInputElement>('[data-registration-closes]')?.value ?? '';

            const opensAt = unixFromLocal(opensValue);
            const closesAt = unixFromLocal(closesValue);

            if (opensValue && opensAt == null) {
              window.alert('Registration open time is invalid.');
              return;
            }
            if (closesValue && closesAt == null) {
              window.alert('Registration close time is invalid.');
              return;
            }

            const button = card.querySelector<HTMLButtonElement>('[data-save-registration-window]');
            if (!button) return;

            await runButtonAction(
              button,
              'Saving…',
              async () => {
                await api(
                  `/api/activity/admin/seasons/${encodeURIComponent(seasonId)}/registration-window`,
                  {
                    method: 'PUT',
                    body: JSON.stringify({ opensAt, closesAt }),
                  },
                );
                await onChanged();
                await load();
              },
              { scope: card },
            );
          },
        );
      });

      const addMap = panel.querySelector<HTMLFormElement>('#add-map-form');
      addMap?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const form = new FormData(addMap);
        const mapUid = String(form.get('mapUid') ?? '').trim();
        const name = String(form.get('name') ?? '').trim();
        if (!mapUid || !name) return;

        try {
          await api('/api/activity/admin/maps', {
            method: 'POST',
            body: JSON.stringify({ mapUid, name }),
          });
          addMap.reset();
          await load();
        } catch (error) {
          window.alert(error instanceof Error ? error.message : String(error));
        }
      });

      const assignMap = panel.querySelector<HTMLFormElement>('#assign-map-form');
      assignMap?.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!activeSeason) return;

        const form = new FormData(assignMap);
        const mapId = String(form.get('mapId') ?? '').trim();
        const roundKey = String(form.get('roundKey') ?? '').trim();
        const slotOrder = Number(form.get('slotOrder') ?? 0);
        if (!mapId || !Number.isSafeInteger(slotOrder)) return;

        try {
          await api(
            `/api/activity/admin/seasons/${encodeURIComponent(activeSeason.seasonId)}/maps/${encodeURIComponent(mapId)}`,
            {
              method: 'PUT',
              body: JSON.stringify({ roundKey, slotOrder }),
            },
          );
          await load();
        } catch (error) {
          window.alert(error instanceof Error ? error.message : String(error));
        }
      });

      panel.querySelectorAll<HTMLButtonElement>('[data-remove-season-map]').forEach((button) => {
        button.addEventListener('click', async () => {
          const row = button.closest<HTMLElement>('[data-map-id]');
          const seasonId = row?.dataset.seasonId;
          const mapId = row?.dataset.mapId;
          const roundKey = row?.dataset.roundKey ?? '';
          if (!seasonId || !mapId) return;

          await runButtonAction(
            button,
            'Removing…',
            async () => {
              await api(
                `/api/activity/admin/seasons/${encodeURIComponent(seasonId)}/maps/${encodeURIComponent(mapId)}?round=${encodeURIComponent(roundKey)}`,
                { method: 'DELETE' },
              );
              await load();
            },
            { scope: row ?? button },
          );
        });
      });
    } catch (error) {
      panel.innerHTML = `
        <h2>League Admin</h2>
        <p>Could not load league-server configuration: ${escapeHtml(error instanceof Error ? error.message : String(error))}</p>
      `;
    }
  };

  void load();
}
