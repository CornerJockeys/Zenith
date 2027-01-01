import {
  runButtonAction,
  showActionMessage,
} from './ui-actions';

export type ActivityApi = <T>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

export type AdminSeasonOption = {
  seasonId: string;
  name: string;
  status: string;
};

export type FranchiseAdminData = {
  captainScopes?: Array<{seasonId:string;seasonName:string;divisions:string[]}>;
  franchises: Array<{
    franchiseKey: string;
    displayName: string;
    shortName: string;
    status: string;
    discordRoleId: string;
  }>;
  assignments: Array<{
    assignmentId: string;
    tmid: string;
    tmidNumber: number;
    tmName: string;
    discordName: string;
    franchiseKey: string;
    position: 'gm' | 'agm' | 'captain';
    captainSeasonId?:string|null;
    captainDivision?:string|null;
    temporary: boolean;
    startsAt: number;
    endsAt: number | null;
    status: string;
  }>;
  rosters: Array<{
    membershipId: string;
    seasonId: string;
    franchiseKey: string;
    tmid: string;
    tmidNumber: number;
    tmName: string;
    discordName: string;
    roleKey: string;
    status: string;
    joinedAt: number;
    leftAt: number | null;
  }>;
  matches: Array<{
    matchId: string;
    seasonId: string;
    stage: string;
    roundKey: string;
    division: string | null;
    homeTeamKey: string;
    awayTeamKey: string;
    status: string;
    scheduledStartAt: number | null;
  }>;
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

function labelForPosition(
  labels: Record<string, string>,
  position: 'gm' | 'agm' | 'captain',
): string {
  return labels[`franchise.position.${position}`] ??
    (position === 'gm' ? 'GM' : position === 'agm' ? 'AGM' : 'Captain');
}

function franchiseCard(
  franchise: FranchiseAdminData['franchises'][number],
  data: FranchiseAdminData,
  labels: Record<string, string>,
  seasons: AdminSeasonOption[],
): string {
  const assignments = data.assignments.filter(
    (assignment) => assignment.franchiseKey === franchise.franchiseKey,
  );
  const activeSeason =
    seasons.find((season) => season.status === 'active') ?? seasons[0] ?? null;
  const roster = activeSeason
    ? data.rosters.filter(
        (membership) =>
          membership.franchiseKey === franchise.franchiseKey &&
          membership.seasonId === activeSeason.seasonId &&
          membership.status === 'active',
      )
    : [];

  return `
    <article class="admin-card" data-franchise-key="${escapeHtml(franchise.franchiseKey)}">
      <div class="admin-card-heading">
        <div>
          <span class="queue-meta">${escapeHtml(franchise.franchiseKey)}</span>
          <h3>${escapeHtml(franchise.displayName)}</h3>
        </div>
        <span class="queue-status">${escapeHtml(franchise.status)}</span>
      </div>

      <div class="admin-subsection">
        <h4>Team details</h4>
        <form class="inline-form" data-edit-franchise>
          <label>
            Franchise key
            <input value="${escapeHtml(franchise.franchiseKey)}" disabled />
          </label>
          <label>
            Display name
            <input
              name="displayName"
              required
              maxlength="100"
              value="${escapeHtml(franchise.displayName)}"
            />
          </label>
          <label>
            Short name
            <input
              name="shortName"
              required
              maxlength="20"
              value="${escapeHtml(franchise.shortName)}"
            />
          </label>
          <label>
            Discord role ID
            <input
              name="discordRoleId"
              inputmode="numeric"
              maxlength="25"
              placeholder="Discord role ID"
              value="${escapeHtml(franchise.discordRoleId)}"
            />
          </label>
          <button type="submit" class="action secondary">Save team details</button>
        </form>
        <div class="admin-actions">
          <button type="button" class="mini-action resolve" data-sync-franchise-discord>
            Sync Discord
          </button>
          <span class="queue-meta">
            ${franchise.discordRoleId
              ? 'Discord role linked'
              : 'Discord role ID not configured'}
          </span>
        </div>
      </div>

      <div class="admin-subsection">
        <h4>Roster${activeSeason ? ` — ${escapeHtml(activeSeason.name)}` : ''}</h4>
        <div class="assignment-list">
          ${roster.length > 0
            ? roster.map((membership) => `
              <div class="map-row" data-roster-membership-id="${escapeHtml(membership.membershipId)}">
                <div>
                  <strong>${escapeHtml(membership.tmid)} · ${escapeHtml(membership.tmName || membership.discordName || 'Unknown player')}</strong>
                  <span>${escapeHtml(membership.roleKey)}</span>
                </div>
                <button type="button" class="mini-action" data-end-roster-membership>Remove</button>
              </div>
            `).join('')
            : '<p>No active roster members for this season.</p>'}
        </div>

        ${seasons.length > 0 ? `
          <form class="inline-form" data-assign-roster>
            <label>
              Season
              <select name="seasonId" required>
                ${seasons.map((season) => `
                  <option
                    value="${escapeHtml(season.seasonId)}"
                    ${season.status === 'active' ? 'selected' : ''}
                  >${escapeHtml(season.name)}</option>
                `).join('')}
              </select>
            </label>
            <label>
              Zenith ID
              <input name="tmid" placeholder="TM17" required />
            </label>
            <label>
              Roster role
              <input name="roleKey" value="player" maxlength="64" />
            </label>
            <button type="submit" class="action primary">Add to roster</button>
          </form>
        ` : '<p>Create a season before assigning a roster.</p>'}
      </div>

      <div class="admin-subsection">
        <h4>Franchise staff</h4>
        <div class="assignment-list">
        ${assignments.length > 0
          ? assignments.map((assignment) => `
            <div class="map-row" data-assignment-id="${escapeHtml(assignment.assignmentId)}">
              <div>
                <strong>${escapeHtml(labelForPosition(labels, assignment.position))} · ${escapeHtml(assignment.tmid)}</strong>
                <span>${escapeHtml(assignment.tmName || assignment.discordName || 'Unknown player')}${assignment.position==='captain' ? ' · '+escapeHtml(assignment.captainDivision && assignment.captainSeasonId ? assignment.captainDivision+' ('+assignment.captainSeasonId+')' : 'Unscoped — reassign before scheduling') : ''}${assignment.temporary ? ' · Temp' : ''}</span>
              </div>
              <button type="button" class="mini-action" data-end-franchise-assignment>End</button>
            </div>
          `).join('')
          : '<p>No franchise staff assignments yet.</p>'}
        </div>

      <form class="inline-form" data-assign-franchise-staff>
        <label>
          Zenith ID
          <input name="tmid" placeholder="TM17" required />
        </label>
        <label>
          Position
          <select name="position">
            <option value="gm">${escapeHtml(labelForPosition(labels, 'gm'))}</option>
            <option value="agm">${escapeHtml(labelForPosition(labels, 'agm'))}</option>
            <option value="captain">${escapeHtml(labelForPosition(labels, 'captain'))}</option>
          </select>
        </label>
        <label data-captain-scope-field hidden>
          Captain season and tier
          <select name="captainScope" disabled>
            <option value="">Choose season / tier</option>
            ${(data.captainScopes??[]).flatMap(s=>s.divisions.map(d=>`<option value="${escapeHtml(JSON.stringify([s.seasonId,d]))}">${escapeHtml(s.seasonName)} · ${escapeHtml(d)}</option>`)).join('')}
          </select>
        </label>
        <label class="check-row">
          <input type="checkbox" name="temporary" data-temp-toggle />
          Temporary
        </label>
        <label data-temp-end-field hidden>
          Ends
          <input type="datetime-local" name="endsAt" data-temp-end disabled />
        </label>
        <button type="submit" class="action primary">Assign</button>
      </form>
      </div>
    </article>
  `;
}

export function franchiseAdminMarkup(
  data: FranchiseAdminData,
  labels: Record<string, string>,
  seasons: AdminSeasonOption[],
): string {
  const activeFranchises = data.franchises.filter((franchise) => franchise.status === 'active');

  return `
    <section class="admin-section">
      <div class="admin-section-heading">
        <div>
          <h3>Franchises</h3>
          <p>Create teams, manage season rosters by Zenith ID, and assign franchise staff who may schedule for them.</p>
        </div>
      </div>

      <form id="create-franchise-form" class="inline-form">
        <label>
          Franchise key
          <input name="franchiseKey" required maxlength="64" placeholder="summit" />
        </label>
        <label>
          Display name
          <input name="displayName" required maxlength="100" placeholder="Summit" />
        </label>
        <label>
          Short name
          <input name="shortName" required maxlength="20" placeholder="SUM" />
        </label>
        <label>
          Discord role ID
          <input
            name="discordRoleId"
            inputmode="numeric"
            maxlength="25"
            placeholder="Optional"
          />
        </label>
        <button type="submit" class="action primary">Save franchise</button>
      </form>

      <div class="admin-grid">
        ${activeFranchises.length > 0
          ? activeFranchises.map((franchise) =>
              franchiseCard(franchise, data, labels, seasons)
            ).join('')
          : '<p>No franchises are configured yet.</p>'}
      </div>
    </section>

    <section class="admin-section">
      <div class="admin-section-heading">
        <div>
          <h3>Matches</h3>
          <p>Create the match records that franchise staff will schedule through the Matches tab.</p>
        </div>
      </div>

      ${activeFranchises.length >= 2 && seasons.length > 0 ? `
        <form id="create-match-form" class="inline-form">
          <label>
            Season
            <select name="seasonId" required>
              ${seasons.map((season) => `
                <option value="${escapeHtml(season.seasonId)}" ${season.status === 'active' ? 'selected' : ''}>
                  ${escapeHtml(season.name)}
                </option>
              `).join('')}
            </select>
          </label>
          <label>
            Round
            <input name="roundKey" required maxlength="80" placeholder="week-1" />
          </label>
          <label>
            Division / format
            <input name="division" maxlength="80" placeholder="2v2" />
          </label>
          <label>
            Home
            <select name="homeTeamKey" required>
              ${activeFranchises.map((franchise) => `
                <option value="${escapeHtml(franchise.franchiseKey)}">${escapeHtml(franchise.displayName)}</option>
              `).join('')}
            </select>
          </label>
          <label>
            Away
            <select name="awayTeamKey" required>
              ${activeFranchises.map((franchise) => `
                <option value="${escapeHtml(franchise.franchiseKey)}">${escapeHtml(franchise.displayName)}</option>
              `).join('')}
            </select>
          </label>
          <button type="submit" class="action primary">Create match</button>
        </form>
      ` : '<p>Create an active season and at least two franchises before creating matches.</p>'}

      <div class="map-list">
        ${data.matches.length > 0
          ? data.matches.map((match) => `
            <article class="map-row">
              <div>
                <strong>${escapeHtml(match.homeTeamKey)} vs ${escapeHtml(match.awayTeamKey)}</strong>
                <span>${escapeHtml(match.seasonId)} · ${escapeHtml(match.roundKey)}${match.division ? ` · ${escapeHtml(match.division)}` : ''} · ${escapeHtml(match.status)}</span>
              </div>
            </article>
          `).join('')
          : '<p>No matches are configured yet.</p>'}
      </div>
    </section>
  `;
}

function parseTmid(value: FormDataEntryValue | null): number | null {
  const match = String(value ?? '').trim().toUpperCase().match(/^TM([1-9]\d*)$/);
  return match ? Number(match[1]) : null;
}

function unixFromLocal(value: string): number | null {
  if (!value.trim()) return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? Math.floor(timestamp / 1000) : null;
}

export function wireFranchiseAdmin(
  panel: HTMLElement,
  api: ActivityApi,
  reload: () => Promise<void>,
): void {
  panel.querySelector<HTMLFormElement>('#create-franchise-form')?.addEventListener(
    'submit',
    async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const submitter = event.submitter as HTMLButtonElement | null;
      if (!submitter) return;

      const values = new FormData(form);
      const franchiseKey = String(values.get('franchiseKey') ?? '').trim();
      const displayName = String(values.get('displayName') ?? '').trim();
      if (!franchiseKey || !displayName) {
        showActionMessage(form, 'Enter a franchise key and display name.', 'error');
        return;
      }

      await runButtonAction(
        submitter,
        'Saving…',
        async () => {
          await api('/api/activity/admin/franchises', {
            method: 'POST',
            body: JSON.stringify({
              franchiseKey,
              displayName,
              shortName: String(values.get('shortName') ?? '').trim(),
              discordRoleId: String(values.get('discordRoleId') ?? '').trim(),
            }),
          });
          await reload();
        },
        { scope: form },
      );
    },
  );

  panel.querySelectorAll<HTMLElement>('[data-franchise-key]').forEach((card) => {
    const franchiseKey = card.dataset.franchiseKey;
    if (!franchiseKey) return;

    card.querySelector<HTMLFormElement>('[data-edit-franchise]')?.addEventListener(
      'submit',
      async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const submitter = event.submitter as HTMLButtonElement | null;
        if (!submitter) return;

        const values = new FormData(form);
        const displayName = String(values.get('displayName') ?? '').trim();
        if (!displayName) {
          showActionMessage(form, 'Enter a display name.', 'error');
          return;
        }

        await runButtonAction(
          submitter,
          'Saving…',
          async () => {
            await api('/api/activity/admin/franchises', {
              method: 'POST',
              body: JSON.stringify({
                franchiseKey,
                displayName,
                shortName: String(values.get('shortName') ?? '').trim(),
                discordRoleId: String(values.get('discordRoleId') ?? '').trim(),
              }),
            });
            await reload();
          },
          { scope: form },
        );
      },
    );

    card.querySelector<HTMLButtonElement>('[data-sync-franchise-discord]')?.addEventListener(
      'click',
      async (event) => {
        const button = event.currentTarget as HTMLButtonElement;

        await runButtonAction(
          button,
          'Syncing…',
          async () => {
            const result = await api<{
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
            }>(
              `/api/activity/admin/franchises/${encodeURIComponent(franchiseKey)}/discord-sync`,
              { method: 'POST' },
            );

            const details = [
              ...(result.errors ?? []).map((error) =>
                [
                  error.tmid,
                  error.operation,
                  error.status ? `HTTP ${error.status}` : '',
                  error.message,
                ].filter(Boolean).join(' · ')
              ),
              ...(result.warnings ?? []).map((warning) => `Warning · ${warning}`),
            ];

            showActionMessage(
              card,
              [
                `Synced ${result.members} member${result.members === 1 ? '' : 's'}.`,
                `${result.rolesAdded} role${result.rolesAdded === 1 ? '' : 's'} added,`,
                `${result.rolesRemoved} removed,`,
                `${result.nicknamesChanged} nickname${result.nicknamesChanged === 1 ? '' : 's'} updated.`,
                result.failures > 0
                  ? `${result.failures} Discord action${result.failures === 1 ? '' : 's'} failed.`
                  : '',
                details.length > 0 ? `\n${details.join('\n')}` : '',
              ].filter(Boolean).join(' '),
              result.failures > 0 ? 'error' : 'success',
            );
          },
          { scope: card },
        );
      },
    );

    const tempToggle = card.querySelector<HTMLInputElement>('[data-temp-toggle]');
    const tempEnd = card.querySelector<HTMLInputElement>('[data-temp-end]');
    const tempEndField = card.querySelector<HTMLElement>('[data-temp-end-field]');
    tempToggle?.addEventListener('change', () => {
      if (tempEnd) {
        tempEnd.disabled = !tempToggle.checked;
        if (!tempToggle.checked) tempEnd.value = '';
      }
      if (tempEndField) {
        tempEndField.hidden = !tempToggle.checked;
      }
    });

    card.querySelector<HTMLFormElement>('[data-assign-roster]')?.addEventListener(
      'submit',
      async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const values = new FormData(form);
        const tmidNumber = parseTmid(values.get('tmid'));
        if (!tmidNumber) {
          window.alert('Enter a valid TMID.');
          return;
        }

        const submitter = event.submitter as HTMLButtonElement | null;
        if (!submitter) return;

        await runButtonAction(
          submitter,
          'Adding…',
          async () => {
            try {
              await api(
                `/api/activity/admin/franchises/${encodeURIComponent(franchiseKey)}/roster`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    seasonId: String(values.get('seasonId') ?? ''),
                    tmidNumber,
                    roleKey: String(values.get('roleKey') ?? 'player').trim() || 'player',
                  }),
                },
              );
            } catch (error) {
              const code = error instanceof Error ? error.message : '';
              if (code === 'season_registration_required') {
                throw new Error('This player has no active registration for the selected season. Have them register and approve it in the Staff Inbox.');
              }
              if (code === 'membership_reconciliation_required') {
                throw new Error('The season registration is active, but league membership is inactive. A league administrator needs to review the membership record.');
              }
              if (code === 'active_membership_required') {
                throw new Error('This player’s league membership is restricted or inactive. Review their membership before adding them.');
              }
              throw error;
            }
            await reload();
          },
          { scope: form },
        );
      },
    );

    const staffForm=card.querySelector<HTMLFormElement>('[data-assign-franchise-staff]');
    if(staffForm){
      const position=staffForm.querySelector<HTMLSelectElement>('select[name="position"]');
      const field=staffForm.querySelector<HTMLElement>('[data-captain-scope-field]');
      const scope=staffForm.querySelector<HTMLSelectElement>('select[name="captainScope"]');
      const toggle=()=>{const captain=position?.value==='captain';if(field)field.hidden=!captain;if(scope){scope.disabled=!captain;scope.required=captain;}};
      position?.addEventListener('change',toggle);toggle();
    }
    staffForm?.addEventListener(
      'submit',
      async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const values = new FormData(form);
        const tmidNumber = parseTmid(values.get('tmid'));
        if (!tmidNumber) {
          window.alert('Enter a valid TMID.');
          return;
        }

        const position=String(values.get('position')??'');
        let captainScope: string[]|null=null;
        if(position==='captain'){
          try{const parsed=JSON.parse(String(values.get('captainScope')??''));if(Array.isArray(parsed)&&parsed.length===2&&parsed.every(v=>typeof v==='string'&&v))captainScope=parsed;}catch{}
          if(!captainScope){window.alert('Select a configured season and competition tier.');return;}
        }
        const temporary = values.get('temporary') === 'on';
        const endsAt = temporary
          ? unixFromLocal(String(values.get('endsAt') ?? ''))
          : null;
        if (temporary && endsAt == null) {
          window.alert('Choose an end time for the temporary assignment.');
          return;
        }

        const submitter = event.submitter as HTMLButtonElement | null;
        if (!submitter) return;

        await runButtonAction(
          submitter,
          'Assigning…',
          async () => {
            await api(
              `/api/activity/admin/franchises/${encodeURIComponent(franchiseKey)}/staff`,
              {
                method: 'POST',
                body: JSON.stringify({
                  tmidNumber,
                  position,
                  ...(captainScope?{captainSeasonId:captainScope[0],captainDivision:captainScope[1]}:{}),
                  temporary,
                  endsAt,
                }),
              },
            );
            await reload();
          },
          { scope: form },
        );
      },
    );
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-end-roster-membership]').forEach((button) => {
    button.addEventListener('click', async () => {
      const row = button.closest<HTMLElement>('[data-roster-membership-id]');
      const membershipId = row?.dataset.rosterMembershipId;
      if (!membershipId) return;

      await runButtonAction(
        button,
        'Removing…',
        async () => {
          await api(
            `/api/activity/admin/roster-memberships/${encodeURIComponent(membershipId)}`,
            { method: 'DELETE' },
          );
          await reload();
        },
        { scope: row ?? button },
      );
    });
  });

  panel.querySelectorAll<HTMLButtonElement>('[data-end-franchise-assignment]').forEach((button) => {
    button.addEventListener('click', async () => {
      const row = button.closest<HTMLElement>('[data-assignment-id]');
      const assignmentId = row?.dataset.assignmentId;
      if (!assignmentId) return;

      await runButtonAction(
        button,
        'Ending…',
        async () => {
          await api(
            `/api/activity/admin/franchise-staff/${encodeURIComponent(assignmentId)}`,
            { method: 'DELETE' },
          );
          await reload();
        },
        { scope: row ?? button },
      );
    });
  });

  panel.querySelector<HTMLFormElement>('#create-match-form')?.addEventListener(
    'submit',
    async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const values = new FormData(form);

      const homeTeamKey = String(values.get('homeTeamKey') ?? '');
      const awayTeamKey = String(values.get('awayTeamKey') ?? '');
      if (homeTeamKey === awayTeamKey) {
        window.alert('Home and away franchises must be different.');
        return;
      }

      const submitter = event.submitter as HTMLButtonElement | null;
      if (!submitter) return;

      await runButtonAction(
        submitter,
        'Creating…',
        async () => {
          await api('/api/activity/admin/matches', {
            method: 'POST',
            body: JSON.stringify({
              seasonId: String(values.get('seasonId') ?? ''),
              stage: 'regular',
              roundKey: String(values.get('roundKey') ?? '').trim(),
              division: String(values.get('division') ?? '').trim(),
              homeTeamKey,
              awayTeamKey,
            }),
          });
          await reload();
        },
        { scope: form },
      );
    },
  );
}
