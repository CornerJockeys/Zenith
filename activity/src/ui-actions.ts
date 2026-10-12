export function readableActionError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;

  try {
    const encoded = JSON.stringify(error);
    return encoded && encoded !== '{}' ? encoded : 'Action failed';
  } catch {
    return 'Action failed';
  }
}

function messageHost(scope: HTMLElement): HTMLElement {
  return (
    scope.closest<HTMLElement>('#view-panel') ??
    scope.closest<HTMLElement>('.panel') ??
    scope
  );
}

export function showActionMessage(
  scope: HTMLElement,
  message: string,
  tone: 'info' | 'success' | 'error' = 'info',
): void {
  const host = messageHost(scope);
  let node = host.querySelector<HTMLElement>(':scope > [data-action-message]');

  if (!node) {
    node = document.createElement('div');
    node.dataset.actionMessage = 'true';
    node.setAttribute('role', 'status');
    node.setAttribute('aria-live', 'polite');
    host.prepend(node);
  }

  node.className = `activity-message ${tone}`;
  node.textContent = message;
}

export function clearActionMessage(scope: HTMLElement): void {
  const host = messageHost(scope);
  host.querySelector<HTMLElement>(':scope > [data-action-message]')?.remove();
}

export async function runButtonAction(
  button: HTMLButtonElement,
  busyLabel: string,
  action: () => Promise<void>,
  options: {
    successMessage?: string;
    scope?: HTMLElement;
  } = {},
): Promise<void> {
  if (button.disabled || button.dataset.busy === 'true') return;

  const originalText = button.textContent ?? '';
  const scope = options.scope ?? button;
  clearActionMessage(scope);

  button.dataset.busy = 'true';
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = busyLabel;

  try {
    await action();
    if (options.successMessage && button.isConnected) {
      showActionMessage(scope, options.successMessage, 'success');
    }
  } catch (error) {
    if (button.isConnected) {
      showActionMessage(scope, readableActionError(error), 'error');
    }
  } finally {
    if (button.isConnected) {
      delete button.dataset.busy;
      button.disabled = false;
      button.removeAttribute('aria-busy');
      button.textContent = originalText;
    }
  }
}

export function requireSecondClick(
  button: HTMLButtonElement,
  confirmLabel = 'Click again to confirm',
): boolean {
  if (button.dataset.confirmArmed === 'true') {
    delete button.dataset.confirmArmed;
    button.textContent = button.dataset.confirmOriginal ?? button.textContent;
    delete button.dataset.confirmOriginal;
    return true;
  }

  button.dataset.confirmArmed = 'true';
  button.dataset.confirmOriginal = button.textContent ?? '';
  button.textContent = confirmLabel;

  window.setTimeout(() => {
    if (!button.isConnected || button.dataset.confirmArmed !== 'true') return;
    delete button.dataset.confirmArmed;
    button.textContent = button.dataset.confirmOriginal ?? button.textContent;
    delete button.dataset.confirmOriginal;
  }, 4500);

  return false;
}
