import {expect,it} from 'vitest';
import {isConfiguredScrimGuild,formatScrimState,boundedScrimMessage} from '../src/discord/scrim-presentation.js';
it('requires configured guild scope',()=>{
 expect(isConfiguredScrimGuild(null,['guild'])).toBe(false);expect(isConfiguredScrimGuild('other',['guild'])).toBe(false);expect(isConfiguredScrimGuild('guild',[])).toBe(false);expect(isConfiguredScrimGuild('guild',['guild'])).toBe(true);
});
it('keeps archive and candidate states distinct',()=>{
 expect(formatScrimState('archive_recorded')).toBe('Archive recorded');expect(formatScrimState('reviewed_candidate')).toBe('Reviewed candidate (not official)');expect(formatScrimState('under_review')).toBe('Under review');expect(formatScrimState('constructor')).toBe('Unknown');
});
it('preserves authority disclaimer at truncation',()=>{
 const footer='No official scoring or competitive credit confirmed.',text=boundedScrimMessage(['x'.repeat(4000),footer],footer);
 expect(text.length).toBeLessThanOrEqual(1900);expect(text).toContain('Display truncated');expect(text.endsWith(footer)).toBe(true);
});
