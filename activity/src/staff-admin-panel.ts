import {
  runButtonAction,
  showActionMessage,
} from './ui-actions';

import {
  staffAdminMarkup,
  wireStaffAdmin,
  type ActivityApi,
  type StaffAdminData,
} from './staff-admin';

type RuntimeSettingDefinition = {
  label: string;
  type: string;
  defaultValue: unknown;
  serverScope?: 'league' | 'staff';
};

type StaffPresentationConfig = {
  labels: Record<string, string>;
  settings: Record<string, unknown>;
  settingDefinitions: Record<string, RuntimeSettingDefinition>;
};

const staffLabelKeys = [
  ['staff.position.member', 'Department Member title'],
  ['staff.position.lead', 'Department Lead title'],
  ['staff.position.head', 'Department Head title'],
  ['staff.designation.2ic', '2IC designation'],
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

function runtimeSettingsMarkup(config: StaffPresentationConfig): string {
  return Object.entries(config.settingDefinitions)
    .filter(([, definition]) => definition.serverScope === 'staff')
    .map(([key, definition]) => {
      const value = config.settings[key] ?? definition.defaultValue ?? '';
      return `
        <label class="config-row" data-setting-key="${escapeHtml(key)}">
          <span>
            <strong>${escapeHtml(definition.label)}</strong>
            <small>${escapeHtml(key)}</small>
          </span>
          <input
            type="text"
            value="${escapeHtml(String(value ?? ''))}"
            placeholder="Not configured"
            data-setting-value
          />
          <button type="button" class="mini-action resolve" data-save-setting>Save</button>
        </label>
      `;
    })
    .join('');
}

function labelEditorMarkup(labels: Record<string, string>): string {
  return staffLabelKeys.map(([key, description]) => `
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

export function mountStaffAdminPanel(
  panel: HTMLElement,
  api: ActivityApi,
  onChanged: () => Promise<void>,
): void {
  const load = async (): Promise<void> => {
    panel.innerHTML = '<h2>Staff Admin</h2><p>Loading staff-server configuration…</p>';

    try {
      const [presentation, staffAdmin] = await Promise.all([
        api<StaffPresentationConfig>('/api/activity/admin/presentation'),
        api<StaffAdminData>('/api/activity/admin/staff'),
      ]);

      panel.innerHTML = `
        <h2>Staff Admin</h2>

        <section class="admin-section">
          <div class="admin-section-heading">
            <div>
              <h3>Staff server Discord mappings</h3>
              <p>These role IDs belong to the staff server only. They are never applied to the league server.</p>
            </div>
          </div>

          <div class="config-list">
            ${runtimeSettingsMarkup(presentation)}
          </div>

          <div class="admin-actions">
            <button type="button" class="action secondary" id="resync-staff-discord">
              Resync Staff Discord
            </button>
          </div>

          <p class="hint">
            Staff must still be members of the league server, but staff-server roles remain isolated here.
          </p>
        </section>

        <section class="admin-section">
          <div class="admin-section-heading">
            <div>
              <h3>Staff terminology</h3>
              <p>Change staff-facing labels without changing internal permission keys.</p>
            </div>
          </div>

          <div class="config-list">
            ${labelEditorMarkup(presentation.labels)}
          </div>
        </section>

        ${staffAdminMarkup(
          staffAdmin,
          presentation.labels,
        )}
      `;

      panel.querySelector<HTMLButtonElement>('#resync-staff-discord')?.addEventListener(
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
                failures: number;
                leaguePresence?: {
                  checked: number;
                  missing: string[];
                  errors: Array<{
                    tmid: string;
                    status?: number;
                    message: string;
                  }>;
                };
              }>(
                '/api/activity/admin/role-sync/staff',
                { method: 'POST' },
              );

              const presence = result.leaguePresence;
              const details = [
                ...(presence?.missing ?? []).map(
                  (tmid) => `Warning · ${tmid} is not in the league server.`,
                ),
                ...(presence?.errors ?? []).map(
                  (error) =>
                    `Warning · ${error.tmid} league-server check${error.status ? ` HTTP ${error.status}` : ''} · ${error.message}`,
                ),
              ];

              showActionMessage(
                button,
                [
                  'Staff Discord sync completed.',
                  `${result.targets} role target${result.targets === 1 ? '' : 's'} checked.`,
                  `${result.added} role assignment${result.added === 1 ? '' : 's'} applied.`,
                  presence
                    ? `${presence.checked} active staff/admin account${presence.checked === 1 ? '' : 's'} checked for league-server membership.`
                    : '',
                  result.failures > 0
                    ? `${result.failures} Discord action${result.failures === 1 ? '' : 's'} failed.`
                    : '',
                  details.length > 0 ? `\n${details.join('\n')}` : '',
                ].filter(Boolean).join(' '),
                result.failures > 0 ? 'error' : 'success',
              );
            },
            { scope: button },
          );
        },
      );

      panel.querySelectorAll<HTMLElement>('[data-setting-key]').forEach((row) => {
        const key = row.dataset.settingKey;
        if (!key) return;

        row.querySelector<HTMLButtonElement>('[data-save-setting]')?.addEventListener(
          'click',
          async () => {
            const button = row.querySelector<HTMLButtonElement>('[data-save-setting]');
            const value =
              row.querySelector<HTMLInputElement>('[data-setting-value]')?.value.trim() ?? '';
            if (!button) return;

            await runButtonAction(
              button,
              'Saving…',
              async () => {
                await api(
                  `/api/activity/admin/settings/${encodeURIComponent(key)}`,
                  {
                    method: 'PUT',
                    body: JSON.stringify({ value }),
                  },
                );
                await load();
              },
              { scope: row },
            );
          },
        );
      });

      panel.querySelectorAll<HTMLElement>('[data-label-key]').forEach((row) => {
        const key = row.dataset.labelKey;
        if (!key) return;

        row.querySelector<HTMLButtonElement>('[data-save-label]')?.addEventListener(
          'click',
          async () => {
            const button = row.querySelector<HTMLButtonElement>('[data-save-label]');
            const value =
              row.querySelector<HTMLInputElement>('[data-label-value]')?.value.trim() ?? '';
            if (!button || !value) return;

            await runButtonAction(
              button,
              'Saving…',
              async () => {
                await api(
                  `/api/activity/admin/labels/${encodeURIComponent(key)}`,
                  {
                    method: 'PUT',
                    body: JSON.stringify({ value }),
                  },
                );
                await onChanged();
                await load();
              },
              { scope: row },
            );
          },
        );

        row.querySelector<HTMLButtonElement>('[data-reset-label]')?.addEventListener(
          'click',
          async () => {
            const button = row.querySelector<HTMLButtonElement>('[data-reset-label]');
            if (!button) return;

            await runButtonAction(
              button,
              'Resetting…',
              async () => {
                await api(
                  `/api/activity/admin/labels/${encodeURIComponent(key)}`,
                  { method: 'DELETE' },
                );
                await onChanged();
                await load();
              },
              { scope: row },
            );
          },
        );
      });

      wireStaffAdmin(
        panel,
        api,
        load,
      );
    } catch (error) {
      panel.innerHTML = `
        <h2>Staff Admin</h2>
        <p>
          Could not load staff-server configuration:
          ${escapeHtml(error instanceof Error ? error.message : String(error))}
        </p>
      `;
    }
  };

  void load();
}
