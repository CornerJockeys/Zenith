import {
  requireSecondClick,
  runButtonAction,
  showActionMessage,
} from './ui-actions';

export type ActivityApi = <T>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

type ApplicationQuestion = {
  questionKey: string;
  prompt: string;
  inputType: 'text' | 'textarea' | 'number' | 'yes_no';
  required: boolean;
  enabled: boolean;
  displayOrder: number;
};

type ApplicationRecord = {
  applicationId: string;
  status: string;
  submittedAt: number | null;
  reviewedAt: number | null;
  updatedAt: number;
  acceptedTmid: string | null;
  decision?: string;
  reapplyAfter?: number;
  age?: number | null;
  tmioLink?: string;
  tmName?: string;
  answers?: Record<string, unknown>;
  questionSchema?: ApplicationQuestion[];
};

type ApplicationResponse = {
  application: ApplicationRecord | null;
  questions: ApplicationQuestion[];
  registration: { status: string; tmid: string; signed: boolean; registeredAt: number; withdrawnAt: number | null } | null;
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

function formatDate(timestamp: number): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
  }).format(new Date(timestamp * 1000));
}

function fieldValue(application: ApplicationRecord | null, questionKey: string): unknown {
  return application?.answers?.[questionKey];
}

function questionField(
  question: ApplicationQuestion,
  application: ApplicationRecord | null,
): string {
  const value = fieldValue(application, question.questionKey);
  const required = question.required ? 'required' : '';

  if (question.inputType === 'textarea') {
    return `
      <label class="form-field">
        <span>${escapeHtml(question.prompt)}${question.required ? ' *' : ''}</span>
        <textarea
          name="${escapeHtml(question.questionKey)}"
          rows="5"
          maxlength="4000"
          ${required}
        >${escapeHtml(typeof value === 'string' ? value : '')}</textarea>
      </label>
    `;
  }

  if (question.inputType === 'number') {
    return `
      <label class="form-field">
        <span>${escapeHtml(question.prompt)}${question.required ? ' *' : ''}</span>
        <input
          type="number"
          name="${escapeHtml(question.questionKey)}"
          value="${value == null ? '' : escapeHtml(String(value))}"
          ${required}
        />
      </label>
    `;
  }

  if (question.inputType === 'yes_no') {
    const normalized = typeof value === 'boolean' ? String(value) : '';
    return `
      <label class="form-field">
        <span>${escapeHtml(question.prompt)}${question.required ? ' *' : ''}</span>
        <select name="${escapeHtml(question.questionKey)}" ${required}>
          <option value="">Choose…</option>
          <option value="true" ${normalized === 'true' ? 'selected' : ''}>Yes</option>
          <option value="false" ${normalized === 'false' ? 'selected' : ''}>No</option>
        </select>
      </label>
    `;
  }

  return `
    <label class="form-field">
      <span>${escapeHtml(question.prompt)}${question.required ? ' *' : ''}</span>
      <input
        type="text"
        name="${escapeHtml(question.questionKey)}"
        maxlength="4000"
        value="${escapeHtml(typeof value === 'string' ? value : '')}"
        ${required}
      />
    </label>
  `;
}

function applicationForm(
  application: ApplicationRecord | null,
  questions: ApplicationQuestion[],
): string {
  return `
    <form id="zenith-application-form" class="application-form">
      <label class="form-field">
        <span>Trackmania.io player profile *</span>
        <input
          type="url"
          name="tmioLink"
          maxlength="300"
          placeholder="https://trackmania.io/#/player/..."
          value="${escapeHtml(application?.tmioLink ?? '')}"
          required
        />
      </label>

      <label class="form-field">
        <span>Age *</span>
        <input
          type="number"
          name="age"
          min="0"
          max="120"
          value="${application?.age == null ? '' : escapeHtml(String(application.age))}"
          required
        />
      </label>

      ${questions.map((question) => questionField(question, application)).join('')}

      <div class="application-actions">
        <button type="button" class="action secondary" id="save-application">
          Save draft
        </button>
        <button type="submit" class="action primary">
          Submit registration
        </button>
      </div>

      <p class="hint">Required questions are marked with an asterisk.</p>
    </form>
  `;
}

function statusMarkup(application: ApplicationRecord): string {
  if (application.status === 'accepted') {
    return `
      <div class="status-card success">
        <h3>Registration approved</h3>
        <p>This application was approved. Your current season registration status is shown separately.</p>
        ${application.acceptedTmid
          ? `<p>Zenith ID: <strong>${escapeHtml(application.acceptedTmid)}</strong></p>`
          : ''}
      </div>
    `;
  }

  if (application.status === 'declined') {
    const eligibilityMessage =
      application.decision === 'eligibility_requirements_not_met'
        ? `
          <p>Your application does not currently meet Zenith eligibility requirements.</p>
          ${application.reapplyAfter
            ? `<p>You may be eligible to reapply around <strong>${escapeHtml(formatDate(application.reapplyAfter))}</strong>.</p>`
            : ''}
        `
        : '<p>Your application was not accepted.</p>';

    return `
      <div class="status-card">
        <h3>Application closed</h3>
        ${eligibilityMessage}
      </div>
    `;
  }

  if (application.status === 'withdrawn') {
    return `
      <div class="status-card">
        <h3>Application withdrawn</h3>
        <p>This application is closed. You can start a new application when appropriate.</p>
      </div>
    `;
  }

  return `
    <div class="status-card">
      <h3>Application ${escapeHtml(application.status.replaceAll('_', ' '))}</h3>
      <p>Your application has been submitted. You can check this page for status updates.</p>
      <button type="button" class="action secondary" id="withdraw-application">
        Withdraw application
      </button>
    </div>
  `;
}

function collectAnswers(
  form: HTMLFormElement,
  questions: ApplicationQuestion[],
): { age: number; tmioLink: string; answers: Record<string, unknown> } | null {
  const values = new FormData(form);
  const tmioLink = String(values.get('tmioLink') ?? '').trim();
  if (!tmioLink) {
    showActionMessage(form, 'Enter your Trackmania.io player profile link.', 'error');
    return null;
  }

  const age = Number(values.get('age'));
  if (!Number.isInteger(age) || age < 0 || age > 120) {
    showActionMessage(form, 'Enter a valid age.', 'error');
    return null;
  }

  const answers: Record<string, unknown> = {};
  for (const question of questions) {
    const raw = values.get(question.questionKey);

    if (question.inputType === 'yes_no') {
      if (raw === 'true') answers[question.questionKey] = true;
      else if (raw === 'false') answers[question.questionKey] = false;
      continue;
    }

    if (question.inputType === 'number') {
      if (raw == null || String(raw).trim() === '') continue;
      const number = Number(raw);
      if (!Number.isFinite(number)) {
        showActionMessage(form, `${question.prompt}: enter a valid number.`, 'error');
        return null;
      }
      answers[question.questionKey] = number;
      continue;
    }

    const text = String(raw ?? '').trim();
    if (text) answers[question.questionKey] = text;
  }

  return { age, tmioLink, answers };
}

export function mountApplicationPanel(
  panel: HTMLElement,
  api: ActivityApi,
): void {
  let selectedSeason = '';
  let generation = 0;
  const load = async (): Promise<void> => {
    const current = ++generation;
    panel.innerHTML = '<h2>Season Registration</h2><p>Loading registration…</p>';

    try {
      const available = await api<{ membership: {ok:boolean; member:boolean}; seasons: {seasonId:string;name:string;status:string;registrationWindow:string}[] }>('/api/activity/registration/seasons');
      if (current !== generation) return;
      if (!available.membership.ok || !available.membership.member) {
        panel.innerHTML = '<h2>Season Registration</h2><p>' + (available.membership.ok ? 'Accept the server rules to receive Member before registering.' : 'Discord membership could not be verified. Please try again.') + '</p>';
        return;
      }
      const seasons = available.seasons;
      if (!seasons.length) { panel.innerHTML = '<h2>Season Registration</h2><p>No seasons available.</p>'; return; }
      if (!seasons.some(s => s.seasonId === selectedSeason)) selectedSeason = (seasons.find(s => s.registrationWindow === 'open') ?? seasons[0]).seasonId;
      const season = seasons.find(s => s.seasonId === selectedSeason)!;
      const endpoint = '/api/activity/application?seasonId=' + encodeURIComponent(selectedSeason);
      const response = await api<ApplicationResponse>(endpoint);
      if (current !== generation) return;
      const application = response.application;
      const registration = response.registration;
      const activeRegistration = registration?.status === 'active';
      const editable = !activeRegistration && (
        !application ||
        application.status === 'draft' ||
        application.status === 'changes_requested' ||
        application.status === 'withdrawn' ||
        (application.status === 'accepted' && registration?.status !== 'active'));

      panel.innerHTML = `
        <h2>Season Registration</h2>
        <label>Season <select id="registration-season">${seasons.map(s => `<option value="${escapeHtml(s.seasonId)}" ${s.seasonId === selectedSeason ? 'selected' : ''}>${escapeHtml(s.name)} — ${escapeHtml(s.registrationWindow.replaceAll('_',' '))}</option>`).join('')}</select></label>
        ${activeRegistration && registration ? `<div class="status-card success"><h3>Registration approved</h3><p>Zenith ID: <strong>${escapeHtml(registration.tmid)}</strong></p><p>${registration.signed ? 'You are signed to a team. Contact staff to arrange a release before withdrawing.' : 'You are registered for this season.'}</p>${registration.signed ? '' : '<button type="button" class="action secondary" id="withdraw-application">Withdraw season registration</button>'}</div>` : editable && season.registrationWindow !== 'open' ? '<p>Registration is not open for this season.</p>' : editable
          ? applicationForm(
              application?.status === 'withdrawn' || application?.status === 'accepted' ? null : application,
              response.questions,
            )
          : application ? statusMarkup(application) : '<p>No registration submitted.</p>'}
      `;

      panel.querySelector<HTMLSelectElement>('#registration-season')?.addEventListener('change', event => { selectedSeason = (event.currentTarget as HTMLSelectElement).value; void load(); });
      const form = panel.querySelector<HTMLFormElement>('#zenith-application-form');
      if (form) {
        const saveButton = panel.querySelector<HTMLButtonElement>('#save-application');

        saveButton?.addEventListener('click', async () => {
          const payload = collectAnswers(form, response.questions);
          if (!payload) return;

          await runButtonAction(
            saveButton,
            'Saving…',
            async () => {
              await api(endpoint, {
                method: 'PUT',
                body: JSON.stringify(payload),
              });
              await load();
            },
            { scope: form },
          );
        });

        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (!form.reportValidity()) return;

          const payload = collectAnswers(form, response.questions);
          if (!payload) return;

          const submitButton =
            event.submitter as HTMLButtonElement | null ??
            form.querySelector<HTMLButtonElement>('button[type="submit"]');
          if (!submitButton) return;

          await runButtonAction(
            submitButton,
            'Submitting…',
            async () => {
              await api(endpoint, {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              await load();
            },
            { scope: form },
          );
        });
      }

      panel.querySelector<HTMLButtonElement>('#withdraw-application')?.addEventListener(
        'click',
        async (event) => {
          const button = event.currentTarget as HTMLButtonElement;
          if (!requireSecondClick(button, 'Click again to withdraw')) return;

          await runButtonAction(
            button,
            'Withdrawing…',
            async () => {
              await api(endpoint, { method: 'DELETE' });
              await load();
            },
            { scope: button },
          );
        },
      );
    } catch (error) {
      panel.innerHTML = `
        <h2>Season Registration</h2>
        <p>Could not load your application: ${escapeHtml(error instanceof Error ? error.message : String(error))}</p>
      `;
    }
  };

  void load();
}
