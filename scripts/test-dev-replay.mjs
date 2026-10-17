import test from "node:test";
import assert from "node:assert/strict";
import { authorizeDevReplay } from "../backend/api/src/dev-replay.js";
import { parseMatchExport } from "../backend/api/src/match-export-parser.js";

test("dry run is restricted to league server administrators", () => {
  assert.equal(authorizeDevReplay({guild_id:"1551670368463495249",member:{permissions:"8"}}),true);
  assert.equal(authorizeDevReplay({guild_id:"1545701594312474645",member:{permissions:"8"}}),false);
  assert.equal(authorizeDevReplay({guild_id:"1551670368463495249",member:{permissions:"0"}}),false);
});
test("parser can produce a report without storage services", () => {
  const result=parseMatchExport({maps:[{name:"Test",rounds:[{players:[{name:"a",finished:true,roundPoints:1}]}]}]},{expectedParticipants:1});
  assert.equal(result.maps[0].scoringRoundCount,1);
});
