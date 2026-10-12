import {
  requireSecondClick,
  runButtonAction,
  showActionMessage,
} from './ui-actions';

export type ActivityApi = <T>(
  path: string,
  init?: RequestInit,
) => Promise<T>;

type QuarantineCase = {
  caseId: string;
  tmid: string;
  tmidNumber: number;
  discordUserId: string;
  status: 'open' | 'identity_verified' | 'cleared' | 'cancelled';
  triggerType: string;
  reason: string;
  openedByTmid: string;
  openedAt: number;
  identityVerifiedAt: number | null;
  clearedAt: number | null;
  clearedByTmid: string | null;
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
  if (timestamp == null) return '—';
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(timestamp * 1000));
}

export function mountQuarantineReview(
  panel: HTMLElement,
  api: ActivityApi,
  caseId: string,
  back: () => Promise<void>,
): void {
  const load = async (): Promise<void> => {
    panel.innerHTML = '<h2>Quarantine Review</h2><p>Loading case…</p>';

    try {
      const response = await api<{ case: QuarantineCase }>(
        `/api/activity/security/quarantine/${encodeURIComponent(caseId)}`,
      );
      const item = response.case;

      panel.innerHTML = `
        <div class="review-heading">
          <div>
            <button type="button" class="mini-action" id="quarantine-review-back">← Staff Inbox</button>
            <h2>Quarantine Review</h2>
          </div>
          <span class="queue-status">${escapeHtml(item.status)}</span>
        </div>

        <dl class="summary-grid">
          <div>
            <dt>Zenith ID</dt>
            <dd>${escapeHtml(item.tmid)}</dd>
          </div>
          <div>
            <dt>Discord account</dt>
            <dd>${escapeHtml(item.discordUserId)}</dd>
          </div>
          <div>
            <dt>Opened by</dt>
            <dd>${escapeHtml(item.openedByTmid)}</dd>
          </div>
          <div>
            <dt>Opened</dt>
            <dd>${escapeHtml(formatDateTime(item.openedAt))}</dd>
          </div>
          <div>
            <dt>Identity check</dt>
            <dd>${item.identityVerifiedAt == null
              ? 'Not verified'
              : `Passed · ${escapeHtml(formatDateTime(item.identityVerifiedAt))}`}</dd>
          </div>
        </dl>

        <section class="review-answers">
          <h3>Reason</h3>
          <article class="answer-card">
            <p>${escapeHtml(item.reason || 'No reason recorded.')}</p>
          </article>
        </section>

        ${item.status === 'identity_verified' ? `
          <section class="review-actions">
            <label class="form-field">
              <span>Clearance note *</span>
              <textarea id="quarantine-clear-reason" rows="4" maxlength="1000"></textarea>
            </label>
            <button type="button" class="action primary" id="clear-quarantine">
              Clear quarantine
            </button>
            <p class="hint">Clearing removes the configured Quarantine Discord role first. The case is only marked cleared if Discord confirms the role removal.</p>
          </section>
        ` : item.status === 'open' ? `
          <div class="status-card">
            <h3>Waiting for identity verification</h3>
            <p>The player must pass the private Trackmania account-ID challenge before staff can clear this quarantine.</p>
          </div>
        ` : ''}
      `;

      panel.querySelector<HTMLButtonElement>('#quarantine-review-back')?.addEventListener(
        'click',
        () => { void back(); },
      );

      panel.querySelector<HTMLButtonElement>('#clear-quarantine')?.addEventListener(
        'click',
        async (event) => {
          const button = event.currentTarget as HTMLButtonElement;
          const reason =
            panel.querySelector<HTMLTextAreaElement>('#quarantine-clear-reason')?.value.trim() ?? '';

          if (!reason) {
            showActionMessage(button, 'Enter a clearance note.', 'error');
            return;
          }

          if (!requireSecondClick(button, `Click again to clear ${item.tmid}`)) {
            return;
          }

          await runButtonAction(
            button,
            'Clearing…',
            async () => {
              await api(
                `/api/activity/security/quarantine/${encodeURIComponent(caseId)}/clear`,
                {
                  method: 'POST',
                  body: JSON.stringify({ reason }),
                },
              );
              await back();
            },
            { scope: button },
          );
        },
      );
    } catch (error) {
      panel.innerHTML = `
        <h2>Quarantine Review</h2>
        <p>Could not load this quarantine case: ${escapeHtml(error instanceof Error ? error.message : String(error))}</p>
        <button type="button" class="mini-action" id="quarantine-review-back">Back</button>
      `;
      panel.querySelector<HTMLButtonElement>('#quarantine-review-back')?.addEventListener(
        'click',
        () => { void back(); },
      );
    }
  };

  void load();
}
