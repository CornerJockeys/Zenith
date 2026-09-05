import { describe, expect, it } from 'vitest';
import {
  eligibilityPolicy,
  isEligible,
  pointsAfterValidScrim,
  scrimsRequiredFromZero,
} from '../src/core/eligibility.js';

describe('MLE scrim eligibility policy', () => {
  it('uses generated league policy', () => {
    expect(eligibilityPolicy.pointsPerValidScrim).toBe(3);
    expect(eligibilityPolicy.requiredPoints).toBe(30);
  });

  it('awards one valid scrim consistently', () => {
    expect(pointsAfterValidScrim(0)).toBe(3);
    expect(pointsAfterValidScrim(27)).toBe(30);
  });

  it('requires ten valid scrims from zero', () => {
    expect(scrimsRequiredFromZero()).toBe(10);
    expect(isEligible(27)).toBe(false);
    expect(isEligible(30)).toBe(true);
  });
});
