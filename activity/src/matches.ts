export type ActivityApi = <T>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

type Acknowledgement = {
  teamKey: string;
  discordUserId: string;
  response: 'accepted' | 'rejected';
  respondedAt: number;
};

type ScheduleProposal = {
  proposalId: string;
  matchId: string;
  proposedStartAt: number;
  proposedByDiscordUserId: string;
  proposerTeamKey: string;
  status: string;
  createdAt: number;
  resolvedAt: number | null;
  resolutionNote: string | null;
  acknowledgements: Acknowledgement[];
};

type MatchRecord = {
  matchId: string;
  seasonId: string;
  stage: string;
  roundKey: string;
  division: string | null;
  homeTeamKey: string;
  awayTeamKey: string;
  status: string;
  scheduledStartAt: number | null;
  scheduledByDiscordUserId: string | null;
  proposals: ScheduleProposal[];
  access: {
    canPropose: boolean;
    canForce: boolean;
    actingFranchises: string[];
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

function responseTeamControl(match: MatchRecord): string {
  if (match.access.actingFranchises.length === 1) {
    return `<input type="hidden" data-response-team value="${escapeHtml(match.access.actingFranchises[0])}" />`;
  }

  return `
    <label class="compact-label">
      Acting for
      <select data-response-team>
        <option value="${escapeHtml(match.homeTeamKey)}">${escapeHtml(match.homeTeamKey)}</option>
        <option value="${escapeHtml(match.awayTeamKey)}">${escapeHtml(match.awayTeamKey)}</option>
      </select>
    </label>
  `;
}

function proposalMarkup(match: MatchRecord, proposal: ScheduleProposal): string {
  const acknowledgements = proposal.acknowledgements.length > 0
    ? proposal.acknowledgements
        .map((ack) => `${escapeHtml(ack.teamKey)}: ${escapeHtml(ack.response)}`)
        .join(' · ')
    : 'No responses yet';

  return `
    <article class="proposal-row" data-proposal-id="${escapeHtml(proposal.proposalId)}">
      <div class="proposal-main">
        <strong>${escapeHtml(formatDateTime(proposal.proposedStartAt))}</strong>
        <span>Proposed by ${escapeHtml(proposal.proposerTeamKey)} · ${escapeHtml(proposal.status)}</span>
        <span>${acknowledgements}</span>
      </div>
      ${proposal.status === 'open' && match.access.canPropose ? `
        <div class="proposal-actions">
          ${responseTeamControl(match)}
          <button type="button" class="mini-action resolve" data-proposal-response="accepted">Accept</button>
          <button type="button" class="mini-action" data-proposal-response="rejected">Reject</button>
        </div>
      ` : ''}
    </article>
  `;
}

function matchMarkup(match: MatchRecord): string {
  const proposals = match.proposals.filter((proposal) =>
    ['open', 'accepted', 'rejected'].includes(proposal.status),
  );

  return `
    <article class="match-card" data-match-id="${escapeHtml(match.matchId)}">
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
      </div>

      ${match.access.canPropose ? `
        <form class="schedule-form" data-propose-time>
          <label>
            Propose a time
            <input type="datetime-local" name="time" required />
          </label>
          ${match.access.actingFranchises.length > 1 ? `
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
        <button type="button" class="mini-action" data-force-schedule>Staff override time</button>
      ` : ''}

      <div class="proposal-list">
        ${proposals.length > 0
          ? proposals.map((proposal) => proposalMarkup(match, proposal)).join('')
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

      panel.innerHTML = `
        <h2>Matches</h2>
        <p>Times shown here use your local timezone. Zenith stores the official time in UTC.</p>
        <div class="match-list">
          ${response.matches.length > 0
            ? response.matches.map(matchMarkup).join('')
            : '<p>No matches are configured for this season yet.</p>'}
        </div>
      `;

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
            window.alert('Choose a valid match time.');
            return;
          }

          try {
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
          } catch (error) {
            window.alert(error instanceof Error ? error.message : String(error));
          }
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

          try {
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
          } catch (error) {
            window.alert(error instanceof Error ? error.message : String(error));
          }
        });
      });

      panel.querySelectorAll<HTMLButtonElement>('[data-force-schedule]').forEach((button) => {
        button.addEventListener('click', async () => {
          const card = button.closest<HTMLElement>('[data-match-id]');
          const matchId = card?.dataset.matchId;
          if (!matchId) return;

          const time = window.prompt('Enter local date/time (YYYY-MM-DD HH:MM):')?.trim();
          if (!time) return;
          const scheduledStartAt = localInputToUnix(time.replace(' ', 'T'));
          if (scheduledStartAt == null) {
            window.alert('That time is invalid.');
            return;
          }

          const reason = window.prompt('Reason for the scheduling override:')?.trim();
          if (!reason) return;

          try {
            await api(
              `/api/activity/matches/${encodeURIComponent(matchId)}/force-schedule`,
              {
                method: 'POST',
                body: JSON.stringify({ scheduledStartAt, reason }),
              },
            );
            await onChanged();
            await load();
          } catch (error) {
            window.alert(error instanceof Error ? error.message : String(error));
          }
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
