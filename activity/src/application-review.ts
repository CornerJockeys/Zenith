import {
  requireSecondClick,
  runButtonAction,
  showActionMessage,
} from './ui-actions';

export type ActivityApi = <T>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

type Question = {
  questionKey: string;
  prompt: string;
  inputType: string;
  required: boolean;
  enabled: boolean;
  displayOrder: number;
};

type ReviewApplication = {
  applicationId: string;
  seasonId: string | null;
  status: string;
  discordName: string;
  tmioLink: string;
  tmName: string;
  ageEligibility: 'under_16' | '16_plus' | 'unknown';
  answers: Record<string, unknown>;
  questionSchema: Question[];
  submittedAt: number | null;
  acceptedTmid: string | null;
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

function answerText(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (value == null || value === '') return '—';
  return String(value);
}

export function mountApplicationReview(
  panel: HTMLElement,
  api: ActivityApi,
  applicationId: string,
  back: () => Promise<void>,
): void {
  const load = async (): Promise<void> => {
    panel.innerHTML = '<h2>Application Review</h2><p>Loading application…</p>';

    try {
      const response = await api<{ application: ReviewApplication }>(
        `/api/activity/staff/applications/${encodeURIComponent(applicationId)}`,
      );
      const application = response.application;
      const seasonal = application.seasonId != null;
      const reviewTitle = seasonal ? 'Season Registration Review' : 'Application Review';
      const canAccept = !seasonal || application.status === 'submitted';

      panel.innerHTML = `
        <div class="review-heading">
          <div>
            <button type="button" class="mini-action" id="application-review-back">← Staff Inbox</button>
            <h2>${reviewTitle}</h2>
          </div>
          <span class="queue-status">${escapeHtml(application.status)}</span>
        </div>

        <dl class="summary-grid">
          ${seasonal ? `<div><dt>Season</dt><dd>${escapeHtml(application.seasonId ?? '')}</dd></div>` : ''}
          <div>
            <dt>Discord</dt>
            <dd>${escapeHtml(application.discordName || 'Applicant')}</dd>
          </div>
          <div>
            <dt>Trackmania</dt>
            <dd>${escapeHtml(application.tmName || 'Unverified')}</dd>
          </div>
          <div>
            <dt>Age requirement (16+)</dt>
            <dd>${application.ageEligibility === '16_plus' ? '<span aria-label="Meets age requirement">✓ 16+</span>' : application.ageEligibility === 'under_16' ? '<span aria-label="Under 16">✕ Under 16</span>' : '— Unknown'}</dd>
          </div>
          <div>
            <dt>TMIO</dt>
            <dd>${escapeHtml(application.tmioLink || '—')}</dd>
          </div>
        </dl>

        <section class="review-answers">
          <h3>Answers</h3>
          ${application.questionSchema.map((question) => `
            <article class="answer-card">
              <strong>${escapeHtml(question.prompt)}</strong>
              <p>${escapeHtml(answerText(application.answers[question.questionKey]))}</p>
            </article>
          `).join('')}
        </section>

        ${['accepted', 'declined', 'withdrawn'].includes(application.status) ? `
          <section class="review-actions"><p>Close the completed inbox entry without changing the application.</p>
            <button type="button" class="action secondary" id="close-completed-review">Close completed review</button></section>` : ''}

        ${['submitted', 'changes_requested'].includes(application.status) ? `
          <section class="review-actions">
            <label class="form-field">
              <span>Review note</span>
              <textarea id="application-review-note" rows="4" maxlength="1000"></textarea>
            </label>
            <div class="application-actions">
              ${canAccept ? `<button type="button" class="action primary" data-review-action="accept">${seasonal ? 'Approve registration' : 'Accept'}</button>` : ''}
              <button type="button" class="action secondary" data-review-action="request_changes">Request changes</button>
              <button type="button" class="action secondary" data-review-action="decline">Decline</button>
            </div>
          </section>
        ` : ''}
      `;

      panel.querySelector<HTMLButtonElement>('#application-review-back')?.addEventListener(
        'click',
        () => { void back(); },
      );

      panel.querySelector<HTMLButtonElement>('#close-completed-review')?.addEventListener('click', async (event) => {
        const button = event.currentTarget as HTMLButtonElement;
        if (!requireSecondClick(button, 'Confirm close review')) return;
        await runButtonAction(button, 'Closing…', async () => {
          await api('/api/activity/staff/inbox/' + encodeURIComponent('application:' + applicationId) + '/resolve', {
            method: 'POST', body: JSON.stringify({ note: 'Closed completed review (' + application.status + ').' }),
          });
          await back();
        }, { scope: button });
      });

      panel.querySelectorAll<HTMLButtonElement>('[data-review-action]').forEach((button) => {
        button.addEventListener('click', async () => {
          const action = button.dataset.reviewAction;
          if (!action) return;

          const note =
            panel.querySelector<HTMLTextAreaElement>('#application-review-note')?.value.trim() ?? '';

          if (action !== 'accept' && !note) {
            showActionMessage(button, 'Enter a review note.', 'error');
            return;
          }

          if (
            action === 'accept' &&
            !requireSecondClick(button, seasonal ? 'Click again to approve registration' : 'Click again to accept')
          ) {
            return;
          }

          await runButtonAction(
            button,
            action === 'accept'
              ? 'Accepting…'
              : action === 'request_changes'
                ? 'Requesting…'
                : 'Declining…',
            async () => {
              await api(
                `/api/activity/staff/applications/${encodeURIComponent(applicationId)}`,
                {
                  method: 'POST',
                  body: JSON.stringify({ action, note }),
                },
              );
              await back();
            },
            { scope: button },
          );
        });
      });
    } catch (error) {
      panel.innerHTML = `
        <h2>Application Review</h2>
        <p>Could not load this application: ${escapeHtml(error instanceof Error ? error.message : String(error))}</p>
        <button type="button" class="mini-action" id="application-review-back">Back</button>
      `;
      panel.querySelector<HTMLButtonElement>('#application-review-back')?.addEventListener(
        'click',
        () => { void back(); },
      );
    }
  };

  void load();
}
