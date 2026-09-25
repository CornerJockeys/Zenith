import {
  normalizeNextTmidNumber,
  parseTmioPlayerLink,
  resolveTmioProfile,
} from '../backend/api/src/player-records.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

assert(normalizeNextTmidNumber(1) === 1, 'TM1 sequence value was rejected');
assert(normalizeNextTmidNumber('15') === 15, 'numeric TMID sequence string was rejected');
assert(normalizeNextTmidNumber(0) === null, 'zero TMID sequence value was accepted');
assert(normalizeNextTmidNumber(-1) === null, 'negative TMID sequence value was accepted');
assert(normalizeNextTmidNumber(1.5) === null, 'fractional TMID sequence value was accepted');

const accountId = '585f60a0-137d-4be0-927c-fb93eff77391';
const parsed = parseTmioPlayerLink(`https://trackmania.io/#/player/${accountId}`);
assert(parsed?.accountId === accountId, 'TMIO account id was not parsed');
assert(
  parsed?.canonicalUrl === `https://trackmania.io/#/player/${accountId}`,
  'TMIO canonical URL was not produced',
);
assert(
  parseTmioPlayerLink(`https://example.com/#/player/${accountId}`) === null,
  'foreign TMIO host was accepted',
);
assert(parseTmioPlayerLink('not a url') === null, 'invalid URL was accepted');

const resolved = await resolveTmioProfile(
  `https://trackmania.io/#/player/${accountId}`,
  async (url, init) => {
    assert(
      url === `https://trackmania.io/api/player/${accountId}`,
      'unexpected TMIO API endpoint',
    );
    assert(init?.headers?.['User-Agent'], 'TMIO request did not include a user agent');
    return new Response(
      JSON.stringify({ accountid: accountId, displayname: 'Test Driver' }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  },
);
assert(resolved.ok, 'TMIO profile resolution failed');
assert(resolved.profile.tmName === 'Test Driver', 'TM name was not read from TMIO');
assert(resolved.profile.accountId === accountId, 'TM account id was not read from TMIO');

const mismatch = await resolveTmioProfile(
  `https://trackmania.io/#/player/${accountId}`,
  async () =>
    new Response(
      JSON.stringify({
        accountid: 'd789d7d0-adf8-4fbd-8449-48aa47e61e1d',
        displayname: 'Wrong Driver',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    ),
);
assert(
  !mismatch.ok && mismatch.error === 'tmio_invalid_response',
  'TMIO account mismatch was accepted',
);

console.log('Player record and TMID sequence tests passed.');
