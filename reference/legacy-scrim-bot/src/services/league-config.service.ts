import { TM_LEAGUE_CONFIG } from '../generated/league-config.generated.js';
import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';
import type { DivisionCode, League, ScrimLeague } from '../types.js';

function normalize(value: string): string {
  return String(value || '').trim().toUpperCase();
}

export class LeagueConfigService {
  getDivisionCodes(): DivisionCode[] {
    return [...TM_SCRIM_RULES.queueDivisionOrder] as DivisionCode[];
  }

  getConfiguredLeagues(): League[] {
    return this.getDivisionCodes().map((code) => TM_LEAGUE_CONFIG.divisions.divisions[code].shortName);
  }

  getQueueSize(): number {
    return TM_SCRIM_RULES.queueSize;
  }

  getMapsPerScrim(): number {
    return TM_SCRIM_RULES.mapsPerScrim;
  }

  isCasualEnabled(): boolean {
    return TM_SCRIM_RULES.casualQueue.enabled;
  }

  getCasualQueueKey(): typeof TM_SCRIM_RULES.casualQueue.key {
    return TM_SCRIM_RULES.casualQueue.key;
  }

  getCasualQueueLabel(): string {
    return TM_SCRIM_RULES.casualQueue.label;
  }

  getQueueKeys(): ScrimLeague[] {
    const queueKeys: ScrimLeague[] = [...this.getConfiguredLeagues()];
    if (this.isCasualEnabled()) queueKeys.push(this.getCasualQueueKey());
    return queueKeys;
  }

  isCasualQueue(queueKey: string): boolean {
    return this.isCasualEnabled() && queueKey === this.getCasualQueueKey();
  }

  isConfiguredLeague(league: string): league is League {
    return this.getConfiguredLeagues().includes(league as League);
  }

  getDivisionCodeForLeague(league: string): DivisionCode | null {
    const normalized = normalize(league);
    for (const code of this.getDivisionCodes()) {
      const division = TM_LEAGUE_CONFIG.divisions.divisions[code];
      if (normalize(division.shortName) === normalized) return code;
    }
    return null;
  }

  deriveLeague(...candidates: Array<string | null | undefined>): League | null {
    const normalizedCandidates = candidates
      .map((candidate) => normalize(candidate || ''))
      .filter(Boolean);

    for (const code of this.getDivisionCodes()) {
      const division = TM_LEAGUE_CONFIG.divisions.divisions[code];
      const accepted = new Set<string>([
        normalize(code),
        normalize(division.name),
        normalize(division.shortName),
        ...division.aliases.map(normalize),
      ]);

      if (normalizedCandidates.some((candidate) => accepted.has(candidate))) {
        return division.shortName;
      }
    }

    return null;
  }
}

export const leagueConfigService = new LeagueConfigService();
