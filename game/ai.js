import { COLS, CRATE, EMPTY, HARD, ROWS, bubbleAt } from "./engine.js";

const DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function key(x, y) {
  return `${x},${y}`;
}

function walkable(match, x, y, ignoreBubble) {
  if (x < 0 || y < 0 || x >= COLS || y >= ROWS) return false;
  if (match.grid[y][x] !== EMPTY) return false;
  const bubble = bubbleAt(match, x, y);
  if (bubble && !(ignoreBubble && bubble.x === ignoreBubble.x && bubble.y === ignoreBubble.y)) {
    return false;
  }
  return true;
}

function blastCells(match, bubble) {
  const cells = [[bubble.x, bubble.y]];
  const dirs = DIRS;
  for (const [dx, dy] of dirs) {
    for (let i = 1; i <= bubble.range; i += 1) {
      const x = bubble.x + dx * i;
      const y = bubble.y + dy * i;
      if (x < 0 || y < 0 || x >= COLS || y >= ROWS) break;
      const tile = match.grid[y][x];
      if (tile === HARD) break;
      cells.push([x, y]);
      if (tile === CRATE) break;
      if (bubbleAt(match, x, y)) break;
    }
  }
  return cells;
}

function dangerMap(match) {
  const danger = Array.from({ length: ROWS }, () => Array(COLS).fill(99));
  for (const flame of match.flames) danger[flame.y][flame.x] = 0;
  const pending = match.bubbles.map((b) => ({ ...b }));
  let changed = true;
  while (changed) {
    changed = false;
    for (const bubble of pending) {
      for (const [x, y] of blastCells(match, bubble)) {
        if (danger[y][x] > bubble.fuse) {
          danger[y][x] = bubble.fuse;
          changed = true;
        }
        const other = pending.find((b) => b.x === x && b.y === y);
        if (other && other.fuse > bubble.fuse) other.fuse = bubble.fuse;
      }
    }
  }
  return danger;
}

function bfs(match, sx, sy, danger, safeOnly, ignoreBubble) {
  const q = [[sx, sy, 0]];
  const seen = new Set([key(sx, sy)]);
  const prev = new Map();
  let goal = null;
  while (q.length) {
    const [x, y, d] = q.shift();
    const safe = danger[y][x] > 1.05;
    if (safeOnly && safe && d > 0) {
      goal = [x, y];
      break;
    }
    if (!safeOnly && d > 0) {
      goal = goal || [x, y];
    }
    for (const [dx, dy] of DIRS) {
      const nx = x + dx;
      const ny = y + dy;
      const k = key(nx, ny);
      if (seen.has(k) || !walkable(match, nx, ny, ignoreBubble)) continue;
      if (danger[ny][nx] <= 0.12) continue;
      seen.add(k);
      prev.set(k, [x, y]);
      q.push([nx, ny, d + 1]);
    }
  }
  return { goal, prev, seen };
}

function stepToward(prev, sx, sy, gx, gy) {
  let cx = gx;
  let cy = gy;
  let guard = 0;
  while (guard++ < 80) {
    const p = prev.get(key(cx, cy));
    if (!p) break;
    if (p[0] === sx && p[1] === sy) return [cx - sx, cy - sy];
    cx = p[0];
    cy = p[1];
  }
  return [0, 0];
}

function canEscapeAfterPlace(match, player, danger) {
  const x = Math.floor(player.x);
  const y = Math.floor(player.y);
  const fake = {
    ...match,
    bubbles: match.bubbles.concat([
      { id: -1, x, y, fuse: match.cfg.fuse, range: player.range, owner: player.id },
    ]),
  };
  const nextDanger = dangerMap(fake);
  const { goal } = bfs(fake, x, y, nextDanger, true, { x, y });
  return Boolean(goal);
}

function nearestTarget(match, player, danger) {
  const sx = Math.floor(player.x);
  const sy = Math.floor(player.y);
  let best = null;
  let bestD = 999;
  for (const item of match.items) {
    if (danger[item.y][item.x] < 0.8) continue;
    const d = Math.abs(item.x - sx) + Math.abs(item.y - sy);
    if (d < bestD) {
      bestD = d;
      best = [item.x, item.y];
    }
  }
  for (let y = 1; y < ROWS - 1; y += 1) {
    for (let x = 1; x < COLS - 1; x += 1) {
      if (match.grid[y][x] !== CRATE) continue;
      for (const [dx, dy] of DIRS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!walkable(match, nx, ny)) continue;
        if (danger[ny][nx] < 1) continue;
        const d = Math.abs(nx - sx) + Math.abs(ny - sy);
        if (d < bestD) {
          bestD = d;
          best = [nx, ny];
        }
      }
    }
  }
  for (const other of match.players) {
    if (!other.alive || other.id === player.id) continue;
    const ox = Math.floor(other.x);
    const oy = Math.floor(other.y);
    const d = Math.abs(ox - sx) + Math.abs(oy - sy);
    if (d < bestD && danger[oy]?.[ox] > 0.9) {
      bestD = d;
      best = [ox, oy];
    }
  }
  return best;
}

export function think(match, player, memory) {
  const state = memory || { wait: 0, placeSeq: player.placeSeq || 0 };
  if (!player.alive || player.trapped || match.phase !== "playing") {
    return { dx: 0, dy: 0, placeSeq: state.placeSeq, memory: state };
  }
  state.wait = Math.max(0, (state.wait || 0) - 1);
  const sx = Math.floor(player.x);
  const sy = Math.floor(player.y);
  const danger = dangerMap(match);
  const hereDanger = danger[sy][sx];

  if (hereDanger < 1.15) {
    const { goal, prev } = bfs(match, sx, sy, danger, true);
    if (goal) {
      const [dx, dy] = stepToward(prev, sx, sy, goal[0], goal[1]);
      return { dx, dy, placeSeq: state.placeSeq, memory: state };
    }
    return { dx: 0, dy: 0, placeSeq: state.placeSeq, memory: state };
  }

  const nearCrate = DIRS.some(([dx, dy]) => {
    const x = sx + dx;
    const y = sy + dy;
    return x >= 0 && y >= 0 && x < COLS && y < ROWS && match.grid[y][x] === CRATE;
  });
  const nearEnemy = match.players.some((other) => {
    if (!other.alive || other.id === player.id) return false;
    return Math.abs(other.x - player.x) + Math.abs(other.y - player.y) < 2.4;
  });

  if (
    state.wait <= 0 &&
    player.bombsOut < player.bombsMax &&
    (nearCrate || nearEnemy) &&
    canEscapeAfterPlace(match, player, danger)
  ) {
    state.placeSeq += 1;
    state.wait = 8;
    const { goal, prev } = bfs(
      {
        ...match,
        bubbles: match.bubbles.concat([
          { id: -1, x: sx, y: sy, fuse: match.cfg.fuse, range: player.range },
        ]),
      },
      sx,
      sy,
      dangerMap({
        ...match,
        bubbles: match.bubbles.concat([
          { id: -1, x: sx, y: sy, fuse: match.cfg.fuse, range: player.range },
        ]),
      }),
      true,
      { x: sx, y: sy }
    );
    if (goal) {
      const [dx, dy] = stepToward(prev, sx, sy, goal[0], goal[1]);
      return { dx, dy, placeSeq: state.placeSeq, memory: state };
    }
    return { dx: 0, dy: 0, placeSeq: state.placeSeq, memory: state };
  }

  const target = nearestTarget(match, player, danger);
  if (target) {
    const { prev, seen } = bfs(match, sx, sy, danger, false);
    if (seen.has(key(target[0], target[1])) || (target[0] === sx && target[1] === sy)) {
      if (target[0] === sx && target[1] === sy) {
        return { dx: 0, dy: 0, placeSeq: state.placeSeq, memory: state };
      }
      const [dx, dy] = stepToward(prev, sx, sy, target[0], target[1]);
      if (dx || dy) return { dx, dy, placeSeq: state.placeSeq, memory: state };
    }
  }

  const options = DIRS.filter(([dx, dy]) => walkable(match, sx + dx, sy + dy) && danger[sy + dy][sx + dx] > 1);
  if (options.length) {
    const pick = options[(Math.random() * options.length) | 0];
    return { dx: pick[0], dy: pick[1], placeSeq: state.placeSeq, memory: state };
  }
  return { dx: 0, dy: 0, placeSeq: state.placeSeq, memory: state };
}
