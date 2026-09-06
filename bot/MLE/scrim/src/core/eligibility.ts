import { TM_SCRIM_RULES } from '../generated/scrim-rules.generated.js';

export interface EligibilityPolicy {
  pointsPerValidScrim: number;
  requiredPoints: number;
}

export const eligibilityPolicy: EligibilityPolicy = {
  pointsPerValidScrim: TM_SCRIM_RULES.eligibility.pointsPerValidScrim,
  requiredPoints: TM_SCRIM_RULES.eligibility.requiredPoints,
};

export function pointsAfterValidScrim(currentPoints: number): number {
  return currentPoints + eligibilityPolicy.pointsPerValidScrim;
}

export function isEligible(points: number): boolean {
  return points >= eligibilityPolicy.requiredPoints;
}

export function scrimsRequiredFromZero(): number {
  return Math.ceil(eligibilityPolicy.requiredPoints / eligibilityPolicy.pointsPerValidScrim);
}
