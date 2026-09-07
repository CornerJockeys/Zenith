import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { TM_LEAGUE_CONFIG } from '../generated/league-config.generated.js';
import type { EligibilityCardData, EligibilityCardRenderOptions } from './types.js';

interface TeamTheme {
  primary: string;
  secondary: string;
  accent: string;
}

function escapeXml(value: unknown): string {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function resolveTeamTheme(team: string | null): TeamTheme {
  const normalized = team?.trim().toLowerCase() ?? '';
  for (const [teamKey, config] of Object.entries(TM_LEAGUE_CONFIG.teams.teams)) {
    if (teamKey.toLowerCase() === normalized || config.displayName.toLowerCase() === normalized) {
      return {
        primary: config.colors.homePrimary,
        secondary: config.colors.homeSecondary,
        accent: config.colors.cardAccent,
      };
    }
  }

  const fallback = TM_LEAGUE_CONFIG.teams.fallback.colors;
  return {
    primary: fallback.homePrimary,
    secondary: fallback.homeSecondary,
    accent: fallback.cardAccent,
  };
}

function findCommunityAssetRoot(): string | null {
  let current = process.cwd();
  for (let index = 0; index < 7; index += 1) {
    const candidate = path.join(current, 'shared', 'community-card', 'assets');
    if (existsSync(candidate)) return candidate;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

async function loadTeamLogo(data: EligibilityCardData): Promise<string | null> {
  if (!data.teamLogoKey) return null;
  const root = findCommunityAssetRoot();
  if (!root) return null;

  const logoPath = path.join(
    root,
    'teams',
    TM_LEAGUE_CONFIG.league.assetNamespace,
    data.teamLogoKey,
    'logo.png',
  );

  try {
    const logo = await readFile(logoPath);
    return `data:image/png;base64,${logo.toString('base64')}`;
  } catch {
    return null;
  }
}

async function loadSharedBackground(): Promise<string | null> {
  const root = findCommunityAssetRoot();
  if (!root) return null;

  const candidates = [
    path.join(root, 'backgrounds', 'racer-silhouette.png'),
    path.join(root, 'backgrounds', 'Tempbackground1.png'),
  ];

  for (const backgroundPath of candidates) {
    try {
      const background = await readFile(backgroundPath);
      return `data:image/png;base64,${background.toString('base64')}`;
    } catch {
      // Try the next shared background candidate.
    }
  }

  return null;
}

async function prepareAvatar(avatar: Buffer | null | undefined): Promise<string | null> {
  if (!avatar?.length) return null;
  try {
    const prepared = await sharp(avatar)
      .resize(430, 560, { fit: 'cover', position: 'centre' })
      .png()
      .toBuffer();
    return `data:image/png;base64,${prepared.toString('base64')}`;
  } catch {
    return null;
  }
}

function fallbackPortrait(primary: string, secondary: string, accent: string): string {
  return `
    <g clip-path="url(#portraitClip)">
      <rect x="85" y="175" width="430" height="560" fill="url(#portraitFallback)"/>
      <path d="M115 650 C190 565 305 535 485 560" fill="none" stroke="${accent}" stroke-width="8" opacity="0.34"/>
      <path d="M130 674 C235 603 342 594 500 624" fill="none" stroke="${secondary}" stroke-width="3" opacity="0.22"/>
      <g transform="translate(200 270)" opacity="0.84">
        <ellipse cx="100" cy="92" rx="74" ry="86" fill="#090f18" stroke="${accent}" stroke-width="7"/>
        <path d="M42 82 Q100 38 158 82 L145 112 Q100 87 55 112 Z" fill="${primary}" opacity="0.78"/>
        <path d="M58 110 Q100 92 142 110" fill="none" stroke="${secondary}" stroke-width="8" opacity="0.68"/>
        <path d="M17 278 Q31 165 100 166 Q169 165 183 278 L205 380 L-5 380 Z" fill="#080d14" stroke="${accent}" stroke-width="7"/>
        <path d="M53 200 L100 225 L147 200" fill="none" stroke="${primary}" stroke-width="10" opacity="0.85"/>
      </g>
      <text x="300" y="690" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" font-weight="700" letter-spacing="3" fill="${secondary}" opacity="0.38">TRACKMANIA DRIVER</text>
    </g>`;
}

function stamp(
  x: number,
  value: string,
  bottomLabel: string,
  stroke: string,
  topLabel?: string | null,
): string {
  return `
    <g transform="translate(${x} 90)">
      <circle cx="67.5" cy="67.5" r="61" fill="#0b1220" stroke="${stroke}" stroke-width="5"/>
      ${topLabel ? `<text x="67.5" y="31" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="800" fill="${stroke}">${escapeXml(topLabel)}</text>` : ''}
      <text x="67.5" y="81" text-anchor="middle" font-family="Arial, sans-serif" font-size="39" font-weight="900" fill="#ffffff">${escapeXml(value)}</text>
      <text x="67.5" y="111" text-anchor="middle" font-family="Arial, sans-serif" font-size="15" font-weight="800" fill="${stroke}">${escapeXml(bottomLabel)}</text>
    </g>`;
}

function formatMetric(value: string | number): string {
  return String(value);
}

export async function renderEligibilityCardPng(
  data: EligibilityCardData,
  options: EligibilityCardRenderOptions = {},
): Promise<Buffer> {
  const theme = resolveTeamTheme(data.team);
  const [teamLogo, avatar, sharedBackground] = await Promise.all([
    loadTeamLogo(data),
    prepareAvatar(options.avatar),
    loadSharedBackground(),
  ]);
  console.log('[community-card] sharedBackground loaded:', Boolean(sharedBackground));

  const brand = TM_LEAGUE_CONFIG.branding.fallbackText || TM_LEAGUE_CONFIG.league.name;
  const primaryMetric = data.primaryMetric
    ? `
      <g>
        <rect x="95" y="700" width="405" height="245" rx="24" fill="#08111d" stroke="${theme.accent}" stroke-width="3" opacity="0.96"/>
        <text x="297.5" y="766" text-anchor="middle" font-family="Arial, sans-serif" font-size="27" font-weight="800" fill="#aebbd0">${escapeXml(data.primaryMetric.label)}</text>
        <text x="297.5" y="865" text-anchor="middle" font-family="Arial, sans-serif" font-size="72" font-weight="900" fill="#ffffff">${escapeXml(formatMetric(data.primaryMetric.value))}</text>
      </g>`
    : '';

  const staffBadge = data.staffBadge
    ? stamp(560, data.staffBadge.value, data.staffBadge.bottomLabel || 'STAFF', theme.accent, data.staffBadge.topLabel)
    : '';
  const divisionStamp = data.division
    ? stamp(715, data.division, 'DIVISION', '#158cff')
    : '';
  const seasonStamp = data.seasonEntry
    ? stamp(870, data.seasonEntry, 'SEASON', theme.secondary)
    : '';

  const portrait = avatar
    ? `
      <g clip-path="url(#portraitClip)">
        <image href="${avatar}" x="85" y="175" width="430" height="560" preserveAspectRatio="xMidYMid slice"/>
        <rect x="85" y="175" width="430" height="560" fill="url(#portraitShade)"/>
      </g>`
    : fallbackPortrait(theme.primary, theme.secondary, theme.accent);

  const logo = teamLogo
    ? `<image href="${teamLogo}" x="625" y="675" width="300" height="270" preserveAspectRatio="xMidYMid meet"/>`
    : `<text x="775" y="820" text-anchor="middle" font-family="Arial, sans-serif" font-size="38" font-weight="900" fill="${theme.secondary}" opacity="0.74">${escapeXml(data.team || 'FREE AGENT')}</text>`;

  const backgroundLayer = sharedBackground
    ? `
      <g clip-path="url(#cardInnerClip)">
        <image
          href="${sharedBackground}"
          x="420"
          y="110"
          width="620"
          height="980"
          preserveAspectRatio="xMidYMid meet"
          opacity="0.78"
        />
        <rect
          x="42"
          y="42"
          width="996"
          height="1266"
          fill="url(#backgroundWash)"
        />
      </g>`
    : '';

  const svg = `
  <svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
    <defs>
      <linearGradient id="cardBg" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${theme.primary}" stop-opacity="0.46"/>
        <stop offset="0.42" stop-color="#111821"/>
        <stop offset="1" stop-color="#07120f"/>
      </linearGradient>
      <linearGradient id="backgroundWash" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stop-color="#050b13" stop-opacity="0.92"/>
        <stop offset="0.38" stop-color="#050b13" stop-opacity="0.62"/>
        <stop offset="0.72" stop-color="#050b13" stop-opacity="0.28"/>
        <stop offset="1" stop-color="#050b13" stop-opacity="0.12"/>
      </linearGradient>
      <linearGradient id="portraitShade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#000000" stop-opacity="0.04"/>
        <stop offset="1" stop-color="#000000" stop-opacity="0.52"/>
      </linearGradient>
      <linearGradient id="portraitFallback" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#07111c"/>
        <stop offset="1" stop-color="${theme.primary}" stop-opacity="0.42"/>
      </linearGradient>
      <clipPath id="cardInnerClip"><rect x="42" y="42" width="996" height="1266" rx="36"/></clipPath>
      <clipPath id="portraitClip"><rect x="85" y="175" width="430" height="560" rx="28"/></clipPath>
    </defs>

    <rect width="1080" height="1350" fill="#050b13"/>
    <rect x="15" y="15" width="1050" height="1320" rx="54" fill="url(#cardBg)" stroke="${theme.accent}" stroke-width="12"/>
    ${backgroundLayer}
    <rect x="42" y="42" width="996" height="1266" rx="36" fill="none" stroke="${theme.secondary}" stroke-width="2" opacity="0.55"/>

    <path d="M40 575 L1040 230" stroke="${theme.accent}" stroke-width="14" opacity="0.08"/>
    <path d="M40 640 L1040 300" stroke="${theme.secondary}" stroke-width="8" opacity="0.06"/>

    <text x="95" y="112" font-family="Arial, sans-serif" font-size="38" font-weight="900" fill="#ffffff">${escapeXml(brand)}</text>
    <text x="95" y="154" font-family="Arial, sans-serif" font-size="27" font-weight="900" fill="${theme.secondary}">COMMUNITY</text>

    ${staffBadge}
    ${divisionStamp}
    ${seasonStamp}

    <rect x="84" y="174" width="432" height="562" rx="29" fill="#07111c" stroke="${theme.accent}" stroke-width="3"/>
    ${portrait}

    <text x="560" y="322" font-family="Arial, sans-serif" font-size="72" font-weight="900" fill="#ffffff">${escapeXml(data.leagueName)}</text>
    <text x="560" y="383" font-family="Arial, sans-serif" font-size="35" font-weight="800" fill="${theme.secondary}">${escapeXml(data.tmName)}</text>
    <line x1="560" y1="408" x2="950" y2="408" stroke="${theme.accent}" stroke-width="6" stroke-linecap="round"/>

    ${primaryMetric}

    <rect x="95" y="955" width="405" height="290" rx="24" fill="#08111d" stroke="${theme.accent}" stroke-width="3" opacity="0.96"/>
    <g font-family="Arial, sans-serif" font-size="22" font-weight="800">
      <text x="125" y="998" fill="#aebbd0">${escapeXml(data.leagueId)} NAME</text>
      <text x="470" y="998" text-anchor="end" fill="#ffffff">${escapeXml(data.leagueName)}</text>
      <text x="125" y="1060" fill="#aebbd0">TM NAME</text>
      <text x="470" y="1060" text-anchor="end" fill="#ffffff">${escapeXml(data.tmName)}</text>
      <text x="125" y="1122" fill="#aebbd0">TEAM</text>
      <text x="470" y="1122" text-anchor="end" fill="#ffffff">${escapeXml(data.team || 'FA')}</text>
      <text x="125" y="1184" fill="#aebbd0">STATUS</text>
      <text x="470" y="1184" text-anchor="end" fill="#ffffff">${escapeXml(data.status)}</text>
    </g>

    <rect x="565" y="625" width="420" height="365" rx="28" fill="#08111d" stroke="${theme.accent}" stroke-width="3" opacity="0.94"/>
    ${logo}

    <rect x="625" y="1030" width="320" height="150" rx="24" fill="#08111d" stroke="${theme.accent}" stroke-width="3" opacity="0.96"/>
    <text x="785" y="1085" text-anchor="middle" font-family="Arial, sans-serif" font-size="24" font-weight="800" fill="#aebbd0">${escapeXml(data.eligibilityLabel)}</text>
    <text x="785" y="1150" text-anchor="middle" font-family="Arial, sans-serif" font-size="55" font-weight="900" fill="#ffffff">${data.eligibilityPoints}/${data.eligibilityPointsRequired}</text>

    <text x="540" y="1308" text-anchor="middle" font-family="Arial, sans-serif" font-size="20" font-weight="800" letter-spacing="2" fill="${theme.secondary}">${escapeXml(brand)} ELIGIBILITY CARD</text>
  </svg>`;

  return sharp(Buffer.from(svg, 'utf8')).png().toBuffer();
}
