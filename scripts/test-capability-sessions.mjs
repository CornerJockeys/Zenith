import {
  handleCapabilitySessionRequest,
} from '../backend/api/src/capability-sessions.js';

const leagueId = 'TEST';
const env = {
  TM_OPS_SESSION_ISSUER_TOKEN: 'test-issuer-token',
  TM_OPS_SESSION_SIGNING_SECRET: 'test-signing-secret-not-for-production',
};
const baseUrl = 'https://example.test';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function call(pathname, { method = 'GET', token = '', body, contentType = 'application/json' } = {}) {
  const headers = new Headers();
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (body !== undefined) headers.set('Content-Type', contentType);

  const request = new Request(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : body,
  });
  const response = await handleCapabilitySessionRequest(
    request,
    new URL(request.url),
    env,
    leagueId,
  );
  assert(response instanceof Response, `${method} ${pathname} was not handled`);
  return response;
}

const capturedLogs = [];
const originalInfo = console.info;
console.info = (...args) => capturedLogs.push(args.join(' '));

try {
  const issueBody = JSON.stringify({
    discordUserId: '123456789012345678',
    tmAccountId: 'account-test-1',
    source: 'prod-plugin',
    scopes: ['prod.control', 'stats.advanced'],
  });
  const issueResponse = await call('/v1/auth/sessions', {
    method: 'POST',
    token: env.TM_OPS_SESSION_ISSUER_TOKEN,
    body: issueBody,
  });
  assert(issueResponse.status === 200, `issue returned HTTP ${issueResponse.status}`);
  assert(issueResponse.headers.get('Cache-Control') === 'no-store', 'issued capability response must be no-store');
  const issued = await issueResponse.json();
  assert(typeof issued.capability === 'string' && issued.capability.startsWith('tmcap1.'), 'issue did not return capability');

  const inspectResponse = await call('/v1/auth/session', {
    token: issued.capability,
  });
  assert(inspectResponse.status === 200, `inspect returned HTTP ${inspectResponse.status}`);
  assert(inspectResponse.headers.get('Cache-Control') === 'no-store', 'session inspection must be no-store');

  const largeBody = JSON.stringify({
    activityType: 'surface_viewed',
    padding: 'x'.repeat(17 * 1024),
  });
  const oversizedResponse = await call('/v1/auth/session/activity', {
    method: 'POST',
    token: issued.capability,
    body: largeBody,
  });
  assert(oversizedResponse.status === 413, `oversized auth body returned HTTP ${oversizedResponse.status}`);
  assert(oversizedResponse.headers.get('Cache-Control') === 'no-store', 'auth errors must be no-store');
  const oversized = await oversizedResponse.json();
  assert(oversized.error === 'request_too_large', 'oversized auth body must return request_too_large');

  const renewalResponse = await call('/v1/auth/session/activity', {
    method: 'POST',
    token: issued.capability,
    body: JSON.stringify({ activityType: 'authorized_live_context' }),
  });
  assert(renewalResponse.status === 200, `renewal returned HTTP ${renewalResponse.status}`);
  const renewed = await renewalResponse.json();
  assert(renewed.session.sessionId === issued.session.sessionId, 'renewal changed session identity');

  assert(capturedLogs.some((line) => line.includes('session.issued')), 'issuance security event was not logged');
  assert(capturedLogs.some((line) => line.includes('session.renewed')), 'renewal security event was not logged');
  for (const line of capturedLogs) {
    assert(!line.includes(issued.capability), 'security event leaked a capability token');
    assert(!line.includes(env.TM_OPS_SESSION_ISSUER_TOKEN), 'security event leaked issuer credential');
    assert(!line.includes(env.TM_OPS_SESSION_SIGNING_SECRET), 'security event leaked signing secret');
  }

  console.log = originalInfo;
  originalInfo('Capability session hardening checks passed.');
} finally {
  console.info = originalInfo;
}
