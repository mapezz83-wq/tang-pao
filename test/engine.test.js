import test from "node:test";
import assert from "node:assert/strict";
import { applyInput, createMatch, snapshot, tick } from "../game/engine.js";

function twoPlayer(config = {}) {
  return createMatch({
    seed: 7,
    config: { countdown: 0, startInvuln: 0, fuse: 0.2, flame: 0.3, trap: 0.4, dropChance: 1, ...config },
    players: [
      { id: "a", name: "甲", color: 0 },
      { id: "b", name: "乙", color: 1 },
    ],
  });
}

test("match starts with two players on open spawn cells", () => {
  const match = twoPlayer();
  tick(match, 0.016);
  assert.equal(match.phase, "playing");
  assert.equal(match.players.length, 2);
  assert.equal(match.grid[1][1], 0);
  assert.equal(match.grid[1][13], 0);
});

test("placing a bubble then waiting traps and eliminates the owner", () => {
  const match = twoPlayer({ fuse: 0.15, trap: 0.25, flame: 0.2 });
  tick(match, 0.02);
  applyInput(match, "a", { dx: 0, dy: 0, placeSeq: 1 });
  tick(match, 0.02);
  assert.equal(match.bubbles.length, 1);
  for (let i = 0; i < 6; i += 1) tick(match, 0.05);
  const trapped = match.players.find((p) => p.id === "a");
  assert.equal(trapped.alive, true);
  assert.equal(trapped.trapped, true);
  for (let i = 0; i < 12; i += 1) tick(match, 0.05);
  const owner = match.players.find((p) => p.id === "a");
  assert.equal(owner.alive, false);
  const other = match.players.find((p) => p.id === "b");
  assert.equal(other.alive, true);
  assert.equal(match.phase, "ended");
  assert.equal(match.winnerId, "b");
});

test("crates can drop a power-up after an explosion", () => {
  const match = twoPlayer({ fuse: 0.1, dropChance: 1, startInvuln: 2 });
  tick(match, 0.02);
  match.grid[1][2] = 2;
  match.players[0].x = 1.5;
  match.players[0].y = 1.5;
  applyInput(match, "a", { dx: 0, dy: 0, placeSeq: 1 });
  tick(match, 0.02);
  for (let i = 0; i < 8; i += 1) tick(match, 0.05);
  assert.equal(match.grid[1][2], 0);
  assert.ok(match.items.length >= 1);
});

test("snapshot stays serializable", () => {
  const match = twoPlayer();
  const snap = snapshot(match);
  assert.equal(snap.players.length, 2);
  JSON.stringify(snap);
});
