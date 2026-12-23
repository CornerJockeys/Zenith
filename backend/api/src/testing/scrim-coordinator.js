// Isolated/manual scrim test bridge. Never dispatch production coordinator routes
// or grant provider room, publication, ratings, or role authority.
import {handleScrimCoordinator} from "../scrim-coordinator-http.js";

const reply=(error,status)=>Response.json({error},{status,headers:{"Cache-Control":"no-store"}});
const PREFIX="/v1/internal/scrim-intake/";
const ALLOWED=/^\/v1\/internal\/scrim-intake\/(?:identity\/resolve|admission\/(?:check|operational-state|ffa-config)|participant\/(?:history|economy)|[A-Za-z0-9._:-]{1,120}\/(?:register|cancel|activate|close|manual-room|participant-context|manual-recording|receipt-status|card))$/;
const hexToken=v=>typeof v==="string"&&/^[a-f0-9]{64}$/.test(v);

export async function handleTestingScrimCoordinator(request,url,raw,isolated,leagueId){
 if(!url.pathname.startsWith(PREFIX))return null;
 // Deny routes outside the testing allowlist before checking commissioning.
 // Unknown internal routes are not test-service readiness probes.
 if(!ALLOWED.test(url.pathname)||url.search)return reply("not_found",404);
 // The sandbox router has already verified the *physical* D1 and R2 isolation
 // and deliberately bound only TEST_CONTROL_DB and TEST_RECORDINGS_BUCKET.
 if(raw.ZENITH_COMPETITION_ENVIRONMENT!=="testing"||
    raw.TEST_SCRIM_COORDINATOR_ENABLED!=="true"||
    !hexToken(raw.TEST_SCRIM_COORDINATOR_TOKEN)||
    !isolated?.OPS_CONTROL_DB||!isolated?.RECORDINGS_BUCKET||
    raw.OPS_CONTROL_DB||raw.RECORDINGS_BUCKET||raw.SCRIM_COORDINATOR_TOKEN||
    [raw.TEST_RECORDER_OPERATOR_TOKEN,raw.TEST_RECORDER_SIGNING_SECRET,raw.TEST_PANEL_SERVICE_SECRET,raw.TEST_PANEL_SECRET].includes(raw.TEST_SCRIM_COORDINATOR_TOKEN))
  return reply("test_scrim_coordinator_unavailable",503);
 // The original coordinator authenticates the distinct testing token using
 // its existing SHA-256 constant-time comparison and validates every payload.
 return handleScrimCoordinator(request,url,{...isolated,SCRIM_COORDINATOR_TOKEN:raw.TEST_SCRIM_COORDINATOR_TOKEN,TEST_SCRIM_FFA_ENABLED:raw.TEST_SCRIM_FFA_ENABLED==="true"?"true":"false"},leagueId);
}
