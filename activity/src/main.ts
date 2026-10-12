import { DiscordSDK } from '@discord/embedded-app-sdk';
import './style.css';

type BetaView = {
  id: string;
  label: string;
  staffOnly?: boolean;
  adminOnly?: boolean;
};

const views: BetaView[] = [
  { id: 'me', label: 'My Zenith' },
  { id: 'apply', label: 'Apply' },
  { id: 'registration', label: 'Season Registration' },
  { id: 'matches', label: 'Matches' },
  { id: 'staff-inbox', label: 'Staff Inbox', staffOnly: true },
  { id: 'admin', label: 'Admin', adminOnly: true },
];

const app = document.querySelector<HTMLElement>('#app');
if (!app) throw new Error('Missing #app root');

const clientId = String(import.meta.env.VITE_DISCORD_CLIENT_ID ?? '').trim();
const discord = clientId ? new DiscordSDK(clientId) : null;

app.innerHTML = `
  <section class="shell">
    <header class="hero">
      <div>
        <p class="eyebrow">ZENITH TRACKMANIA LEAGUE</p>
        <h1>Beta Operations</h1>
      </div>
      <span id="connection-state" class="status">Preparing Discord session…</span>
    </header>

    <nav class="tabs" aria-label="Zenith beta sections">
      ${views.map((view, index) => `
        <button
          type="button"
          class="tab${index === 0 ? ' active' : ''}"
          data-view="${view.id}"
          aria-pressed="${index === 0 ? 'true' : 'false'}"
        >${view.label}</button>
      `).join('')}
    </nav>

    <section id="view-panel" class="panel" aria-live="polite">
      <h2>My Zenith</h2>
      <p>The beta Activity shell is ready. Feature modules will mount here as they are implemented.</p>
    </section>
  </section>
`;

const panel = document.querySelector<HTMLElement>('#view-panel');
const connectionState = document.querySelector<HTMLElement>('#connection-state');

function renderView(viewId: string) {
  const view = views.find((candidate) => candidate.id === viewId) ?? views[0];
  if (!panel) return;

  panel.innerHTML = `
    <h2>${view.label}</h2>
    <p data-placeholder>
      ${view.id === 'matches'
        ? 'Match scheduling will use direct proposed times and team acknowledgements. Availability is not part of beta.'
        : 'This section is scaffolded for the beta build.'}
    </p>
  `;

  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((button) => {
    const active = button.dataset.view === view.id;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

document.querySelectorAll<HTMLButtonElement>('.tab').forEach((button) => {
  button.addEventListener('click', () => renderView(button.dataset.view ?? 'me'));
});

async function bootstrapDiscord() {
  if (!discord) {
    if (connectionState) connectionState.textContent = 'Discord client ID not configured';
    return;
  }

  try {
    await discord.ready();
    if (connectionState) connectionState.textContent = 'Connected to Discord';
  } catch (error) {
    console.error('Zenith Activity bootstrap failed', error);
    if (connectionState) connectionState.textContent = 'Discord connection failed';
  }
}

void bootstrapDiscord();
