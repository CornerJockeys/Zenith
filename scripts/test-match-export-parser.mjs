import test from "node:test";
import assert from "node:assert/strict";
import { parseMatchExport } from "../backend/api/src/match-export-parser.js";

test("keeps a podium identity snapshot separate from scoring participation", () => {
  const report = parseMatchExport({ name: "match", maps: [{ uid: "map1", name: "Test", rounds: [
    { isOnPodium: false, players: [{ name: "warmup", cpTimes: [0, 500], roundPoints: 0 }] },
    { isOnPodium: false, players: [
      { name: "driver", team: 1, roundPoints: 6, finished: true, cpTimes: [0, 500] },
      { name: "progress-dnf", team: 2, roundPoints: 0, dnf: true, cpTimes: [0, 100] },
      { name: "watcher", team: 2, roundPoints: 0, dnf: true, cpTimes: [0], nbRespawns: 0 },
    ] },
    { isOnPodium: true, teamScores: [0, 1, 0], players: [
      { name: "driver", login: "abc", team: 1, points: 6 },
      { name: "watcher", login: "xyz", team: 2, points: 0 },
    ] },
  ] }] });
  const map = report.maps[0];
  assert.equal(map.rawRoundCount, 3);
  assert.equal(map.scoringRoundCount, 1);
  assert.equal(map.nonScoringReviewCount, 1);
  assert.deepEqual(map.participants.sort(), ["driver", "progress-dnf"]);
  assert.deepEqual(map.spectators, ["watcher"]);
  assert.equal(map.finalPodium[0].login, "abc");
  assert.equal(map.playerSummary.driver.pointsAwarded, 6);
  assert.ok(map.warnings.includes("non_scoring_rounds_require_context_review"));
});
test("rejects malformed match containers", () => {
  assert.throws(() => parseMatchExport({ maps: "not-array" }), /invalid_match_export/);
});
