import {mountEligibilityPanel} from './eligibility-panel';
export type ActivityApi = <T>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

type LeagueOverview = {
  activeSeason: {
    seasonId: string;
    name: string;
    status: string;
  } | null;
  franchises: Array<{
    franchiseKey: string;
    displayName: string;
    shortName: string;
    roster: Array<{
      tmid: string;
      tmidNumber: number;
      tmName: string;
      roleKey: string;
    }>;
    staff: Array<{
      tmid: string;
      tmidNumber: number;
      tmName: string;
      position: string;
      temporary: boolean;
    }>;
  }>;
};

type LeagueConfig = {
  labels: Record<string, string>;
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

function staffLabel(
  labels: Record<string, string>,
  position: string,
): string {
  return labels[`franchise.position.${position}`] ??
    position.toUpperCase();
}

function rosterLabel(
  labels: Record<string, string>,
  roleKey: string,
): string {
  return labels[`roster.role.${roleKey}`] ??
    roleKey.replaceAll('_', ' ');
}

export function mountTeamsPanel(
  panel: HTMLElement,
  api: ActivityApi,
): void {
  const load = async (): Promise<void> => {
    panel.innerHTML = '<h2>Teams</h2><p>Loading franchises…</p>';

    try {
      const [overview, config] = await Promise.all([
        api<LeagueOverview>('/api/activity/league'),
        api<LeagueConfig>('/api/activity/config'),
      ]);

      panel.innerHTML = `
        <div class="section-heading">
          <div>
            <h2>Teams</h2>
            <p>${overview.activeSeason
              ? `Active season: <strong>${escapeHtml(overview.activeSeason.name)}</strong>`
              : 'No active season is configured yet.'}</p>
          </div>
        </div>

        <div class="team-grid">
          ${overview.franchises.length > 0
            ? overview.franchises.map((franchise) => `
              <article class="team-card">
                <div class="team-card-heading">
                  <div>
                    <span class="queue-meta">${escapeHtml(franchise.franchiseKey)}</span>
                    <h3>${escapeHtml(franchise.displayName)}</h3>
                  </div>
                  ${franchise.shortName
                    ? `<span class="queue-status">${escapeHtml(franchise.shortName)}</span>`
                    : ''}
                </div>

                <section class="team-card-section">
                  <h4>Roster</h4>
                  ${franchise.roster.length > 0
                    ? `
                      <div class="team-person-list">
                        ${franchise.roster.map((player) => `
                          <div class="team-person">
                            <div>
                              <strong>${escapeHtml(player.tmName)}</strong>
                              <span>${escapeHtml(player.tmid)}</span>
                            </div>
                            <span>${escapeHtml(rosterLabel(config.labels, player.roleKey))}</span>
                          </div>
                        `).join('')}
                      </div>
                    `
                    : '<p>No active roster members.</p>'}
                </section>

                <section class="team-card-section">
                  <h4>Franchise Staff</h4>
                  ${franchise.staff.length > 0
                    ? `
                      <div class="team-person-list">
                        ${franchise.staff.map((staff) => `
                          <div class="team-person">
                            <div>
                              <strong>${escapeHtml(staff.tmName)}</strong>
                              <span>${escapeHtml(staff.tmid)}</span>
                            </div>
                            <span>
                              ${escapeHtml(staffLabel(config.labels, staff.position))}
                              ${staff.temporary ? ' · Temp' : ''}
                            </span>
                          </div>
                        `).join('')}
                      </div>
                    `
                    : '<p>No public franchise staff assignments.</p>'}
                </section>
              </article>
            `).join('')
            : '<p>No franchises are configured yet.</p>'}
        </div>
      `;
      if(overview.activeSeason){const eligibility=document.createElement('section');eligibility.className='subsection';panel.append(eligibility);mountEligibilityPanel(eligibility,api,overview.activeSeason.seasonId,'team');}
    } catch (error) {
      panel.innerHTML = `
        <h2>Teams</h2>
        <p>Could not load league teams: ${escapeHtml(
          error instanceof Error ? error.message : String(error)
        )}</p>
      `;
    }
  };

  void load();
}
