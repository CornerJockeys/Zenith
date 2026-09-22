import { describe, expect, it } from 'vitest';
import { shouldChompForSeal } from '../src/discord/seal-reply.js';

describe('seal reply trigger', () => {
  it('matches the word seal case-insensitively', () => {
    expect(shouldChompForSeal('seal')).toBe(true);
    expect(shouldChompForSeal('Look, a SEAL!')).toBe(true);
    expect(shouldChompForSeal('the seal is here')).toBe(true);
  });

  it('does not match seal as part of another word', () => {
    expect(shouldChompForSeal('sealed')).toBe(false);
    expect(shouldChompForSeal('sealing')).toBe(false);
  });
});
