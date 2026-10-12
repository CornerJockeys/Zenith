import {
  requireSecondClick,
  runButtonAction,
  showActionMessage,
} from './ui-actions';

export type ActivityApi = <T>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

export type StaffAdminData = {
  departments: Array<{
    departmentKey: string;
    displayName: string;
    discordRoleId: string | null;
    status: string;
  }>;
  assignments: Array<{
    assignmentId: string;
    tmid: string;
    tmidNumber: number;
    tmName: string;
    discordName: string;
    department: string;
    position: 'member' | 'lead' | 'head';
    is2ic: boolean;
    temporary: boolean;
    startsAt: number;
    endsAt: number | null;
    status: string;
  }>;
  admins: Array<{
    tmid: string;
    tmidNumber: number;
    tmName: string;
    discordName: string;
    status: string;
    reason: string;
    grantedAt: number;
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

function staffPositionLabel(
  labels: Record<string, string>,
  position: 'member' | 'lead' | 'head',
): string {
  return labels[`staff.position.${position}`] ??
    (position === 'member' ? 'Member' : position === 'lead' ? 'Lead' : 'Head');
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

function departmentCard(
  department: StaffAdminData['departments'][number],
  data: StaffAdminData,
  labels: Record<string, string>,
): string {
  const assignments = data.assignments.filter(
    (assignment) => assignment.department === department.departmentKey,
  );

  return `
    <article class="admin-card" data-department-key="${escapeHtml(department.departmentKey)}">
      <div class="admin-card-heading">
        <div>
          <span class="queue-meta">${escapeHtml(department.departmentKey)}</span>
          <h3>${escapeHtml(department.displayName)}</h3>
        </div>
        <span class="queue-status">${escapeHtml(department.status)}</span>
      </div>

      <div class="assignment-list">
        ${assignments.length > 0
          ? assignments.map((assignment) => `
            <div class="map-row" data-staff-assignment-id="${escapeHtml(assignment.assignmentId)}">
              <div>
                <strong>
                  ${escapeHtml(staffPositionLabel(labels, assignment.position))}
                  ${assignment.is2ic ? ` · ${escapeHtml(labels['staff.designation.2ic'] ?? '2IC')}` : ''}
                  · ${escapeHtml(assignment.tmid)}
                </strong>
                <span>${escapeHtml(assignment.tmName || assignment.discordName || 'Unknown player')}${assignment.temporary ? ' · Temp' : ''}</span>
              </div>
              <button type="button" class="mini-action" data-end-staff-assignment>End</button>
            </div>
          `).join('')
          : '<p>No active staff assignments.</p>'}
      </div>

      <form class="inline-form" data-assign-department-staff>
        <label>
          Zenith ID
          <input name="tmid" required placeholder="TM17" />
        </label>
        <label>
          Position
          <select name="position" data-staff-position>
            <option value="member">${escapeHtml(staffPositionLabel(labels, 'member'))}</option>
            <option value="lead">${escapeHtml(staffPositionLabel(labels, 'lead'))}</option>
            <option value="head">${escapeHtml(staffPositionLabel(labels, 'head'))}</option>
          </select>
        </label>
        <label class="check-row">
          <input type="checkbox" name="is2ic" data-staff-2ic disabled />
          ${escapeHtml(labels['staff.designation.2ic'] ?? '2IC')}
        </label>
        <label class="check-row">
          <input type="checkbox" name="temporary" data-staff-temp />
          Temp
        </label>
        <label data-temp-end-field hidden>
          Ends
          <input type="datetime-local" name="endsAt" data-staff-temp-end disabled />
        </label>
        <button type="submit" class="action primary">Assign</button>
      </form>
    </article>
  `;
}

export function staffAdminMarkup(
  data: StaffAdminData,
  labels: Record<string, string>,
): string {
  return `
    <section class="admin-section">
      <div class="admin-section-heading">
        <div>
          <h3>League Admins</h3>
          <p>League Admin is explicit backend authority and is not inherited from an ordinary department title.</p>
        </div>
      </div>

      <form id="grant-admin-form" class="inline-form">
        <label>
          Zenith ID
          <input name="tmid" required placeholder="TM17" />
        </label>
        <label>
          Reason
          <input name="reason" maxlength="500" placeholder="Optional" />
        </label>
        <button type="submit" class="action primary">Grant Admin</button>
      </form>

      <div class="map-list">
        ${data.admins.map((admin) => `
          <article class="map-row" data-admin-tmid="${admin.tmidNumber}">
            <div>
              <strong>${escapeHtml(admin.tmid)} · ${escapeHtml(admin.tmName || admin.discordName || 'Unknown player')}</strong>
              <span>${escapeHtml(admin.reason || 'League Admin')}</span>
            </div>
            <button type="button" class="mini-action" data-revoke-admin>Revoke</button>
          </article>
        `).join('')}
      </div>
    </section>

    <section class="admin-section">
      <div class="admin-section-heading">
        <div>
          <h3>Staff Departments</h3>
          <p>Create departments and assign TMID-backed staff positions. Discord department roles are optional mappings.</p>
        </div>
      </div>

      <form id="create-department-form" class="inline-form">
        <label>
          Department key
          <input name="departmentKey" required maxlength="64" placeholder="ops" />
        </label>
        <label>
          Display name
          <input name="displayName" required maxlength="100" placeholder="Operations" />
        </label>
        <label>
          Discord role ID
          <input name="discordRoleId" maxlength="25" placeholder="Optional" />
        </label>
        <button type="submit" class="action primary">Save department</button>
      </form>

      <div class="admin-grid">
        ${data.departments.length > 0
          ? data.departments.map((department) => departmentCard(department, data, labels)).join('')
          : '<p>No departments are configured yet.</p>'}
      </div>
    </section>
  `;
}

export function wireStaffAdmin(
  panel: HTMLElement,
  api: ActivityApi,
  reload: () => Promise<void>,
): void {
  panel.querySelector<HTMLFormElement>('#grant-admin-form')?.addEventListener(
    'submit',
    async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const values = new FormData(form);
      const tmidNumber = parseTmid(values.get('tmid'));
      if (!tmidNumber) {
        showActionMessage(form, 'Enter a valid TMID.', 'error');
        return;
      }

      const submitter = event.submitter as HTMLButtonElement | null;
      if (!submitter) return;

      await runButtonAction(
        submitter,
        'Granting…',
        async () => {
          await api('/api/activity/admin/league-admins', {
            method: 'POST',
            body: JSON.stringify({
              tmidNumber,
              reason: String(values.get('reason') ?? '').trim(),
            }),
          });
          await reload();
        },
        { scope: form },
      );
    },
  );

  panel.querySelectorAll<HTMLButtonElement>('[data-revoke-admin]').forEach((button) => {
    button.addEventListener('click', async () => {
      const row = button.closest<HTMLElement>('[data-admin-tmid]');
      const tmidNumber = row?.dataset.adminTmid;
      if (!tmidNumber) return;
      if (!requireSecondClick(button, 'Click again to revoke')) return;

      await runButtonAction(
        button,
        'Revoking…',
        async () => {
          await api(
            `/api/activity/admin/league-admins/${encodeURIComponent(tmidNumber)}`,
            { method: 'DELETE' },
          );
          await reload();
        },
        { scope: row ?? button },
      );
    });
  });

  panel.querySelector<HTMLFormElement>('#create-department-form')?.addEventListener(
    'submit',
    async (event) => {
      event.preventDefault();
      const form = event.currentTarget as HTMLFormElement;
      const values = new FormData(form);

      const submitter = event.submitter as HTMLButtonElement | null;
      if (!submitter) return;

      await runButtonAction(
        submitter,
        'Saving…',
        async () => {
          await api('/api/activity/admin/departments', {
            method: 'POST',
            body: JSON.stringify({
              departmentKey: String(values.get('departmentKey') ?? '').trim(),
              displayName: String(values.get('displayName') ?? '').trim(),
              discordRoleId: String(values.get('discordRoleId') ?? '').trim(),
            }),
          });
          await reload();
        },
        { scope: form },
      );
    },
  );

  panel.querySelectorAll<HTMLElement>('[data-department-key]').forEach((card) => {
    const departmentKey = card.dataset.departmentKey;
    if (!departmentKey) return;

    const position = card.querySelector<HTMLSelectElement>('[data-staff-position]');
    const is2ic = card.querySelector<HTMLInputElement>('[data-staff-2ic]');
    const temp = card.querySelector<HTMLInputElement>('[data-staff-temp]');
    const tempEnd = card.querySelector<HTMLInputElement>('[data-staff-temp-end]');
    const tempEndField = card.querySelector<HTMLElement>('[data-temp-end-field]');

    const sync2ic = () => {
      if (!is2ic || !position) return;
      is2ic.disabled = position.value !== 'lead';
      if (is2ic.disabled) is2ic.checked = false;
    };
    position?.addEventListener('change', sync2ic);
    sync2ic();

    temp?.addEventListener('change', () => {
      if (tempEnd) {
        tempEnd.disabled = !temp.checked;
        if (!temp.checked) tempEnd.value = '';
      }
      if (tempEndField) {
        tempEndField.hidden = !temp.checked;
      }
    });

    card.querySelector<HTMLFormElement>('[data-assign-department-staff]')?.addEventListener(
      'submit',
      async (event) => {
        event.preventDefault();
        const form = event.currentTarget as HTMLFormElement;
        const values = new FormData(form);
        const tmidNumber = parseTmid(values.get('tmid'));
        if (!tmidNumber) {
          showActionMessage(form, 'Enter a valid TMID.', 'error');
          return;
        }

        const temporary = values.get('temporary') === 'on';
        const endsAt = temporary
          ? unixFromLocal(String(values.get('endsAt') ?? ''))
          : null;
        if (temporary && endsAt == null) {
          showActionMessage(form, 'Choose an end time for the temporary assignment.', 'error');
          return;
        }

        const submitter = event.submitter as HTMLButtonElement | null;
        if (!submitter) return;

        await runButtonAction(
          submitter,
          'Assigning…',
          async () => {
            await api(
              `/api/activity/admin/departments/${encodeURIComponent(departmentKey)}/staff`,
              {
                method: 'POST',
                body: JSON.stringify({
                  tmidNumber,
                  position: String(values.get('position') ?? ''),
                  is2ic: values.get('is2ic') === 'on',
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

  panel.querySelectorAll<HTMLButtonElement>('[data-end-staff-assignment]').forEach((button) => {
    button.addEventListener('click', async () => {
      const row = button.closest<HTMLElement>('[data-staff-assignment-id]');
      const assignmentId = row?.dataset.staffAssignmentId;
      if (!assignmentId) return;

      await runButtonAction(
        button,
        'Ending…',
        async () => {
          await api(
            `/api/activity/admin/staff-assignments/${encodeURIComponent(assignmentId)}`,
            { method: 'DELETE' },
          );
          await reload();
        },
        { scope: row ?? button },
      );
    });
  });
}
