import test from "node:test";
import assert from "node:assert/strict";
import {launchCommandResponse} from "../backend/api/src/discord-launch-command.js";

const command = {data: {type: 1, name: "launch"}};
test("configured slash command launches the Activity", async () => {
  const response = launchCommandResponse(command, true);
  assert.deepEqual(await response.json(), {type: 12});
});
test("out-of-scope or malformed commands cannot launch", async () => {
  for (const [interaction, scope] of [
    [command, false],
    [{data: {type: 4, name: "launch"}}, true],
    [{data: {type: 1, name: "other"}}, true],
    [{data: {type: 1, name: "launch", options: [{}]}}, true],
  ]) {
    const body = await launchCommandResponse(interaction, scope).json();
    assert.equal(body.type, 4);
    assert.equal(body.data.flags, 64);
  }
});
