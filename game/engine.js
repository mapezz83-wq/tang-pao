import { LOOKS } from "./looks.js";

export const COLS = 15;
export const ROWS = 13;
export const EMPTY = 0;
export const HARD = 1;
export const CRATE = 2;
export const TICK_HZ = 20;
export const MAX_PLAYERS = 8;

export const DEFAULTS = {
  fuse: 2.35,
  flame: 0.48,
  trap: 3.4,
  startInvuln: 1.4,
  countdown: 3,
  suddenDeathAt: 105,
  dropChance: 0.46,
};

const SPAWNS = [
  [1, 1],
  [13, 1],
  [1, 11],
  [13, 11],
  [7, 1],
  [7, 11],
  [1, 6],
  [13, 6],
];

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function mulberry32(seed) {
  let t = seed >>> 0;
  return function rng() {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function inBounds(x, y) {
  return x >= 0 && y >= 0 && x < COLS && y < ROWS;
}

function keyOf(x, y) {
  return `${x},${y}`;
}

function cellOf(v) {
  return Math.floor(v);
}

function dist(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return Math.hypot(dx, dy);
}

export function createMatch(options = {}) {
  const cfg = { ...DEFAULTS, ...options.config };
  const seed = options.seed ?? (Math.random() * 1e9) | 0;
  const rng = mulberry32(seed);
  const grid = [];
  for (let y = 0; y < ROWS; y += 1) {
    const row = [];
    for (let x = 0; x < COLS; x += 1) {
      const border = x === 0 || y === 0 || x === COLS - 1 || y === ROWS - 1;
      const pillar = x % 2 === 0 && y % 2 === 0;
      row.push(border || pillar ? HARD : EMPTY);
    }
    grid.push(row);
  }

  const reserved = new Set();
  for (const [sx, sy] of SPAWNS) {
    reserved.add(keyOf(sx, sy));
    for (const [dx, dy] of DIRS) reserved.add(keyOf(sx + dx, sy + dy));
  }

  for (let y = 1; y < ROWS - 1; y += 1) {
    for (let x = 1; x < COLS - 1; x += 1) {
      if (grid[y][x] !== EMPTY) continue;
      if (reserved.has(keyOf(x, y))) continue;
      if (rng() < 0.72) grid[y][x] = CRATE;
    }
  }

  const players = (options.players || []).slice(0, MAX_PLAYERS).map((p, i) => {
    const [sx, sy] = SPAWNS[i];
    return {
      id: p.id,
      name: p.name,
      color: p.color ?? i,
      bot: Boolean(p.bot),
      x: sx + 0.5,
      y: sy + 0.5,
      facing: sy === 1 ? 0 : sy === ROWS - 2 ? 3 : sx === 1 ? 2 : 1,
      moving: false,
      alive: true,
      trapped: false,
      trapLeft: 0,
      invuln: cfg.startInvuln,
      bombsMax: 1,
      bombsOut: 0,
      range: 1,
      speed: 3.15,
      placeSeq: 0,
      input: { dx: 0, dy: 0, placeSeq: 0 },
      pass: new Set(),
      placeAnim: 0,
      walk: 0,
      trapGuard: false,
    };
  });

  return {
    seed,
    cfg,
    grid,
    players,
    bubbles: [],
    flames: [],
    items: [],
    phase: "countdown",
    countdown: cfg.countdown,
    time: 0,
    sudden: 0,
    winnerId: null,
    draw: false,
    nextBubble: 1,
    nextItem: 1,
    eventSeq: 0,
    events: [],
    rng,
  };
}

function pushEvent(match, event) {
  match.eventSeq += 1;
  match.events.push({ id: match.eventSeq, ...event });
  if (match.events.length > 40) match.events.splice(0, match.events.length - 40);
}

export function applyInput(match, playerId, input) {
  const player = match.players.find((p) => p.id === playerId);
  if (!player || !player.alive) return;
  const dx = Math.max(-1, Math.min(1, Math.sign(Number(input.dx) || 0)));
  const dy = Math.max(-1, Math.min(1, Math.sign(Number(input.dy) || 0)));
  player.input.dx = dx;
  player.input.dy = dy;
  const seq = Number(input.placeSeq) || 0;
  if (seq > player.input.placeSeq) player.input.placeSeq = seq;
}

function bubbleAt(match, x, y) {
  return match.bubbles.find((b) => b.x === x && b.y === y) || null;
}

function overlapsBubble(player, bubble) {
  return Math.abs(player.x - (bubble.x + 0.5)) < 0.72 && Math.abs(player.y - (bubble.y + 0.5)) < 0.72;
}

function blockedAt(match, player, px, py) {
  const r = 0.3;
  const samples = [
    [px - r, py - r],
    [px + r, py - r],
    [px - r, py + r],
    [px + r, py + r],
    [px, py],
  ];
  for (const [sx, sy] of samples) {
    const cx = cellOf(sx);
    const cy = cellOf(sy);
    if (!inBounds(cx, cy)) return true;
    if (match.grid[cy][cx] !== EMPTY) return true;
    const bubble = bubbleAt(match, cx, cy);
    if (bubble && !player.pass.has(bubble.id)) return true;
  }
  return false;
}

function tryMove(match, player, nx, ny) {
  if (!blockedAt(match, player, nx, player.y)) player.x = nx;
  if (!blockedAt(match, player, player.x, ny)) player.y = ny;
}

function assistCenter(player, dx, dy) {
  if (dx !== 0 && dy === 0) {
    const cy = Math.floor(player.y) + 0.5;
    const diff = cy - player.y;
    if (Math.abs(diff) < 0.28) player.y += Math.sign(diff) * Math.min(Math.abs(diff), 0.08);
  } else if (dy !== 0 && dx === 0) {
    const cx = Math.floor(player.x) + 0.5;
    const diff = cx - player.x;
    if (Math.abs(diff) < 0.28) player.x += Math.sign(diff) * Math.min(Math.abs(diff), 0.08);
  }
}

function placeBubble(match, player) {
  if (player.trapped || !player.alive) return;
  if (player.bombsOut >= player.bombsMax) return;
  const x = cellOf(player.x);
  const y = cellOf(player.y);
  if (!inBounds(x, y) || match.grid[y][x] !== EMPTY) return;
  if (bubbleAt(match, x, y)) return;
  const bubble = {
    id: match.nextBubble++,
    owner: player.id,
    x,
    y,
    fuse: match.cfg.fuse,
    range: player.range,
  };
  match.bubbles.push(bubble);
  player.bombsOut += 1;
  player.pass.add(bubble.id);
  player.placeAnim = 0.22;
  pushEvent(match, { type: "place", x, y, owner: player.id });
}

function explosionCells(match, bubble) {
  const cells = [[bubble.x, bubble.y]];
  const crates = [];
  for (const [dx, dy] of DIRS) {
    for (let i = 1; i <= bubble.range; i += 1) {
      const x = bubble.x + dx * i;
      const y = bubble.y + dy * i;
      if (!inBounds(x, y)) break;
      const tile = match.grid[y][x];
      if (tile === HARD) break;
      cells.push([x, y]);
      if (tile === CRATE) {
        crates.push([x, y]);
        break;
      }
      if (bubbleAt(match, x, y) && !(x === bubble.x && y === bubble.y)) break;
    }
  }
  return { cells, crates };
}

function dropItem(match, x, y) {
  if (match.rng() > match.cfg.dropChance) return;
  const roll = match.rng();
  const kind = roll < 0.34 ? "bomb" : roll < 0.67 ? "fire" : "speed";
  match.items.push({ id: match.nextItem++, x, y, kind });
}

function explodeBubble(match, bubble, seen) {
  if (seen.has(bubble.id)) return;
  seen.add(bubble.id);
  const idx = match.bubbles.indexOf(bubble);
  if (idx >= 0) match.bubbles.splice(idx, 1);
  const owner = match.players.find((p) => p.id === bubble.owner);
  if (owner) owner.bombsOut = Math.max(0, owner.bombsOut - 1);

  const { cells, crates } = explosionCells(match, bubble);
  const chain = [];
  for (const [x, y] of cells) {
    const other = bubbleAt(match, x, y);
    if (other) chain.push(other);
    match.items = match.items.filter((it) => !(it.x === x && it.y === y));
  }
  for (const [x, y] of crates) {
    if (match.grid[y][x] === CRATE) {
      match.grid[y][x] = EMPTY;
      dropItem(match, x, y);
      pushEvent(match, { type: "crate", x, y });
    }
  }
  for (const [x, y] of cells) {
    match.flames.push({ x, y, left: match.cfg.flame, cx: bubble.x, cy: bubble.y });
  }
  pushEvent(match, { type: "boom", x: bubble.x, y: bubble.y, cells });
  for (const other of chain) explodeBubble(match, other, seen);
}

function flameSet(match) {
  const set = new Set();
  for (const f of match.flames) set.add(keyOf(f.x, f.y));
  return set;
}

function hitPlayers(match) {
  const flames = flameSet(match);
  for (const player of match.players) {
    if (!player.alive) continue;
    const x = cellOf(player.x);
    const y = cellOf(player.y);
    const onFlame = flames.has(keyOf(x, y));
    if (!onFlame) {
      player.trapGuard = false;
      continue;
    }
    if (player.trapped) {
      if (!player.trapGuard) eliminate(match, player, "pop");
      continue;
    }
    if (player.invuln > 0) continue;
    player.trapped = true;
    player.trapGuard = true;
    player.trapLeft = match.cfg.trap;
    player.moving = false;
    player.input.dx = 0;
    player.input.dy = 0;
    pushEvent(match, { type: "trap", id: player.id, x, y });
  }
}

function eliminate(match, player, reason) {
  if (!player.alive) return;
  player.alive = false;
  player.trapped = false;
  player.moving = false;
  pushEvent(match, { type: "out", id: player.id, reason, x: player.x, y: player.y });
}

function pickup(match, player) {
  if (!player.alive || player.trapped) return;
  const x = cellOf(player.x);
  const y = cellOf(player.y);
  const idx = match.items.findIndex((it) => it.x === x && it.y === y);
  if (idx < 0) return;
  if (flameSet(match).has(keyOf(x, y))) return;
  const item = match.items[idx];
  match.items.splice(idx, 1);
  if (item.kind === "bomb") player.bombsMax = Math.min(8, player.bombsMax + 1);
  if (item.kind === "fire") player.range = Math.min(7, player.range + 1);
  if (item.kind === "speed") player.speed = Math.min(6.1, player.speed + 0.42);
  pushEvent(match, { type: "pickup", id: player.id, kind: item.kind });
}

function suddenDeath(match, dt) {
  if (match.time < match.cfg.suddenDeathAt) return;
  match.sudden += dt;
  if (match.sudden < 0.55) return;
  match.sudden = 0;
  const ring = [];
  const inset = Math.floor((match.time - match.cfg.suddenDeathAt) / 8) + 1;
  for (let y = inset; y < ROWS - inset; y += 1) {
    for (let x = inset; x < COLS - inset; x += 1) {
      const edge =
        x === inset || y === inset || x === COLS - 1 - inset || y === ROWS - 1 - inset;
      if (edge && match.grid[y][x] !== HARD) ring.push([x, y]);
    }
  }
  if (!ring.length) return;
  const [x, y] = ring[Math.floor(match.rng() * ring.length)];
  match.grid[y][x] = HARD;
  match.items = match.items.filter((it) => !(it.x === x && it.y === y));
  const bubble = bubbleAt(match, x, y);
  if (bubble) explodeBubble(match, bubble, new Set());
  for (const player of match.players) {
    if (!player.alive) continue;
    if (cellOf(player.x) === x && cellOf(player.y) === y) eliminate(match, player, "wall");
  }
  pushEvent(match, { type: "dropwall", x, y });
}

function checkEnd(match) {
  const living = match.players.filter((p) => p.alive);
  if (living.length > 1) return;
  match.phase = "ended";
  if (living.length === 1) {
    match.winnerId = living[0].id;
    match.draw = false;
    pushEvent(match, { type: "win", id: living[0].id });
  } else {
    match.winnerId = null;
    match.draw = true;
    pushEvent(match, { type: "draw" });
  }
}

export function tick(match, dt) {
  if (match.phase === "ended") return;
  if (match.phase === "countdown") {
    match.countdown -= dt;
    if (match.countdown <= 0) {
      match.phase = "playing";
      match.countdown = 0;
      pushEvent(match, { type: "go" });
    }
    return;
  }

  match.time += dt;

  for (const player of match.players) {
    if (player.invuln > 0) player.invuln = Math.max(0, player.invuln - dt);
    if (player.placeAnim > 0) player.placeAnim = Math.max(0, player.placeAnim - dt);
    if (!player.alive) continue;
    if (player.trapped) {
      player.trapLeft -= dt;
      player.moving = false;
      if (player.trapLeft <= 0) eliminate(match, player, "timeout");
      continue;
    }

    let dx = player.input.dx;
    let dy = player.input.dy;
    if (dx !== 0 && dy !== 0) {
      if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    player.moving = dx !== 0 || dy !== 0;
    if (player.moving) {
      if (dx > 0) player.facing = 2;
      else if (dx < 0) player.facing = 1;
      else if (dy > 0) player.facing = 0;
      else if (dy < 0) player.facing = 3;
      player.walk += dt * (8 + player.speed);
      assistCenter(player, dx, dy);
      const step = player.speed * dt;
      tryMove(match, player, player.x + dx * step, player.y + dy * step);
    }

    for (const id of [...player.pass]) {
      const bubble = match.bubbles.find((b) => b.id === id);
      if (!bubble || !overlapsBubble(player, bubble)) player.pass.delete(id);
    }

    if (player.input.placeSeq > player.placeSeq) {
      player.placeSeq = player.input.placeSeq;
      placeBubble(match, player);
    }
    pickup(match, player);
  }

  const due = match.bubbles.filter((b) => {
    b.fuse -= dt;
    return b.fuse <= 0;
  });
  const seen = new Set();
  for (const bubble of due) explodeBubble(match, bubble, seen);

  for (const flame of match.flames) flame.left -= dt;
  match.flames = match.flames.filter((f) => f.left > 0);

  hitPlayers(match);
  suddenDeath(match, dt);
  hitPlayers(match);
  checkEnd(match);
}

export function snapshot(match) {
  return {
    phase: match.phase,
    countdown: match.countdown,
    time: match.time,
    winnerId: match.winnerId,
    draw: match.draw,
    grid: match.grid,
    bubbles: match.bubbles.map((b) => ({
      id: b.id,
      x: b.x,
      y: b.y,
      fuse: b.fuse,
      range: b.range,
      owner: b.owner,
    })),
    flames: match.flames.map((f) => ({ x: f.x, y: f.y, left: f.left })),
    items: match.items.map((it) => ({ id: it.id, x: it.x, y: it.y, kind: it.kind })),
    players: match.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      bot: p.bot,
      x: p.x,
      y: p.y,
      facing: p.facing,
      moving: p.moving,
      alive: p.alive,
      trapped: p.trapped,
      trapLeft: p.trapLeft,
      bombsMax: p.bombsMax,
      bombsOut: p.bombsOut,
      range: p.range,
      speed: p.speed,
      placeAnim: p.placeAnim,
      walk: p.walk,
      look: LOOKS[p.color % LOOKS.length].name,
    })),
    events: match.events.slice(-16),
  };
}

export function livingCount(match) {
  return match.players.filter((p) => p.alive).length;
}

export { SPAWNS, explosionCells, bubbleAt };
