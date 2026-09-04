import { existsSync } from 'node:fs';
import path from 'node:path';
import { TM_LEAGUE_CONFIG } from '../../generated/league-config.generated.js';
import type { EligibilityCardAssetRefs, EligibilityCardData } from './types.js';

const MODULE_ASSET_ROOT = path.resolve(__dirname, '../../../../../shared/community-card/assets');
const LEAGUE_ASSET_NAMESPACE = TM_LEAGUE_CONFIG.league.assetNamespace;

function resolveDefaultAssetRoot(): string {
  const candidates = [
    process.env.ELIGIBILITY_CARD_ASSET_ROOT,
    MODULE_ASSET_ROOT,
    path.resolve(process.cwd(), 'shared/community-card/assets'),
    path.resolve(process.cwd(), '../../shared/community-card/assets'),
  ].filter((candidate): candidate is string => Boolean(candidate));

  return candidates.find((candidate) => existsSync(candidate)) ?? MODULE_ASSET_ROOT;
}

const DEFAULT_ASSET_ROOT = resolveDefaultAssetRoot();

export function resolveEligibilityCardAssets(
  data: EligibilityCardData,
  assetRoot = DEFAULT_ASSET_ROOT,
): EligibilityCardAssetRefs {
  const teamDir = path.join(assetRoot, 'teams', LEAGUE_ASSET_NAMESPACE, data.teamFrameKey);

  return {
    teamFrame: path.join(teamDir, 'frame.png'),
    teamLogo: path.join(teamDir, 'logo.png'),
    divisionStamp: path.join(
      assetRoot,
      'divisions',
      LEAGUE_ASSET_NAMESPACE,
      `${data.divisionStampKey}.png`,
    ),
    seasonStamp: path.join(
      assetRoot,
      'seasons',
      LEAGUE_ASSET_NAMESPACE,
      `${data.seasonStampKey}.png`,
    ),
    staffStamp: data.staffStampKey
      ? path.join(assetRoot, 'staff', LEAGUE_ASSET_NAMESPACE, `${data.staffStampKey}.png`)
      : null,
  };
}
