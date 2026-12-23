import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import { WebSocketServer } from "ws";
import {
  MAX_PLAYERS,
  TICK_HZ,
  applyInput,
  createMatch,
  snapshot,
  tick,
} from "./game/engine.js";
import { think } from "./game/ai.js";
import { LOOKS } from "./game/looks.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(__dirname, "public");
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_ROOMS = 300;
const MAX_MSG = 2048;
const ROOM_IDLE_MS = 20 * 60 * 1000;
const DISCONNECT_GRACE_MS = Number(process.env.DISCONNECT_GRACE_MS) || 60000;
const DT = 1 / TICK_HZ;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

const rooms = new Map();

function send(ws, payload) {
  if (ws && ws.readyState === 1) ws.send(JSON.stringify(payload));
}

function makeCode() {
  for (let i = 0; i < 24; i += 1) {
    let code = "";
    const bytes = randomBytes(4);
    for (let n = 0; n < 4; n += 1) code += CODE_ALPHABET[bytes[n] % CODE_ALPHABET.length];
    if (!rooms.has(code)) return code;
  }
  return randomBytes(3).toString("hex").toUpperCase();
}

function makeId() {
  return randomBytes(8).toString("hex");
}

function cleanName(name) {
  const text = String(name || "")
    .replace(/[<>&]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 8);
  return text || "玩家";
}

function sanitizeCode(raw) {
  return String(raw || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 6);
}

function roomView(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    fillBots: room.fillBots,
    botCount: room.botCount,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      bot: p.bot,
      connected: p.bot ? true : Boolean(p.ws && p.ws.readyState === 1),
      reconnecting: p.bot ? false : !(p.ws && p.ws.readyState === 1),
      host: p.id === room.hostId,
      look: LOOKS[p.color % LOOKS.length].name,
    })),
  };
}

function broadcast(room, payload) {
  for (const player of room.players) {
    if (player.ws) send(player.ws, payload);
  }
}

function lobbyBroadcast(room) {
  broadcast(room, { type: "lobby", room: roomView(room) });
}

function matchState(room) {
  const state = snapshot(room.match);
  for (const player of state.players) {
    const seat = findPlayer(room, player.id);
    player.connected = seat ? seat.bot || Boolean(seat.ws && seat.ws.readyState === 1) : false;
    player.reconnecting = Boolean(seat && !seat.bot && !player.connected);
  }
  return state;
}

function notifyPresence(room, player, status) {
  broadcast(room, {
    type: "presence",
    playerId: player.id,
    name: player.name,
    status,
    room: roomView(room),
  });
  if (room.phase === "lobby") lobbyBroadcast(room);
}

function sendSnapshot(ws, room) {
  if (room.match && room.phase !== "lobby") {
    send(ws, { type: "start", room: roomView(room), state: matchState(room) });
  } else {
    send(ws, { type: "lobby", room: roomView(room) });
  }
}

function nextColor(room) {
  const used = new Set(room.players.map((p) => p.color));
  for (let i = 0; i < LOOKS.length; i += 1) {
    if (!used.has(i)) return i;
  }
  return room.players.length % LOOKS.length;
}

function findPlayer(room, id) {
  return room.players.find((p) => p.id === id) || null;
}

function detachSocket(ws) {
  const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
  const player = room ? findPlayer(room, ws.playerId) : null;
  if (player && player.ws === ws) {
    player.ws = null;
    player.connected = false;
    player.disconnectedAt = Date.now();
    player.inputClear = true;
  }
  ws.roomCode = null;
  ws.playerId = null;
  ws.token = null;
  if (room && player && player.ws == null && !player.connected) {
    room.lastActive = Date.now();
    notifyPresence(room, player, "reconnecting");
  }
}

function removePlayer(room, playerId) {
  const idx = room.players.findIndex((p) => p.id === playerId);
  if (idx < 0) return;
  const [player] = room.players.splice(idx, 1);
  if (player.ws) {
    send(player.ws, { type: "left" });
    player.ws.roomCode = null;
    player.ws.playerId = null;
  }
  if (room.hostId === playerId) {
    const next = room.players.find((p) => !p.bot);
    room.hostId = next ? next.id : null;
  }
  if (!room.players.some((p) => !p.bot)) {
    rooms.delete(room.code);
    return;
  }
  if (room.phase === "lobby") lobbyBroadcast(room);
  else if (room.match) {
    const matchPlayer = room.match.players.find((p) => p.id === playerId);
    if (matchPlayer && matchPlayer.alive) {
      matchPlayer.alive = false;
      matchPlayer.trapped = false;
      matchPlayer.moving = false;
    }
    broadcast(room, { type: "state", state: matchState(room) });
  }
}

function expireDisconnected(room, player) {
  const snapshotPlayer = { id: player.id, name: player.name };
  removePlayer(room, player.id);
  if (rooms.has(room.code)) notifyPresence(room, snapshotPlayer, "left");
}

function attach(ws, room, player) {
  if (player.ws && player.ws !== ws) {
    try {
      player.ws.close();
    } catch {
      /* ignore */
    }
  }
  const wasAway = !player.connected;
  player.ws = ws;
  player.connected = true;
  player.disconnectedAt = 0;
  if (wasAway) notifyPresence(room, player, "back");
  ws.roomCode = room.code;
  ws.playerId = player.id;
  ws.token = player.token;
  room.lastActive = Date.now();
}

function createRoom(ws, msg) {
  if (rooms.size >= MAX_ROOMS) {
    send(ws, { type: "error", message: "房间太多了，请稍后再试" });
    return;
  }
  if (ws.roomCode) detachSocket(ws);
  const code = makeCode();
  const player = {
    id: typeof msg.playerId === "string" && msg.playerId.length >= 8 ? msg.playerId : makeId(),
    token: makeId(),
    name: cleanName(msg.name),
    color: 0,
    bot: false,
    ws,
    connected: true,
    disconnectedAt: 0,
  };
  const room = {
    code,
    hostId: player.id,
    players: [player],
    phase: "lobby",
    fillBots: true,
    botCount: 1,
    match: null,
    brains: new Map(),
    lastActive: Date.now(),
  };
  rooms.set(code, room);
  attach(ws, room, player);
  send(ws, {
    type: "welcome",
    playerId: player.id,
    token: player.token,
    room: roomView(room),
  });
}

function joinRoom(ws, msg, strictResume) {
  const code = sanitizeCode(msg.code);
  const room = rooms.get(code);
  if (!room) {
    send(ws, { type: "error", message: "找不到这个房间" });
    return;
  }
  const resumeId = typeof msg.playerId === "string" ? msg.playerId : "";
  const resumeToken = typeof msg.token === "string" ? msg.token : "";
  const existing = resumeId ? findPlayer(room, resumeId) : null;
  if (existing && existing.token === resumeToken && !existing.bot) {
    if (msg.name) existing.name = cleanName(msg.name);
    attach(ws, room, existing);
    send(ws, {
      type: "welcome",
      playerId: existing.id,
      token: existing.token,
      room: roomView(room),
      resumed: true,
    });
    sendSnapshot(ws, room);
    return;
  }
  if (strictResume) {
    send(ws, { type: "error", message: "重连已超时，请重新加入房间" });
    return;
  }
  if (room.phase !== "lobby") {
    send(ws, { type: "error", message: "对局已经开始，这局不能中途加入" });
    return;
  }
  if (room.players.filter((p) => !p.bot).length >= MAX_PLAYERS) {
    send(ws, { type: "error", message: "房间已满" });
    return;
  }
  if (ws.roomCode) detachSocket(ws);
  const player = {
    id: resumeId && resumeId.length >= 8 ? resumeId : makeId(),
    token: makeId(),
    name: cleanName(msg.name),
    color: nextColor(room),
    bot: false,
    ws,
    connected: true,
    disconnectedAt: 0,
  };
  if (findPlayer(room, player.id)) player.id = makeId();
  room.players.push(player);
  attach(ws, room, player);
  send(ws, {
    type: "welcome",
    playerId: player.id,
    token: player.token,
    room: roomView(room),
  });
  lobbyBroadcast(room);
}

function startMatch(room) {
  const humans = room.players.filter((p) => !p.bot);
  room.players = humans;
  if (room.fillBots) {
    const want = Math.max(0, Math.min(MAX_PLAYERS - humans.length, room.botCount | 0));
    for (let i = 0; i < want; i += 1) {
      room.players.push({
        id: `bot-${makeId()}`,
        token: "",
        name: `电脑${LOOKS[nextColor(room)].name}`,
        color: nextColor(room),
        bot: true,
        ws: null,
        connected: true,
        disconnectedAt: 0,
      });
    }
  }
  if (room.players.length < 2) return { ok: false, error: "至少需要两名角色才能开始" };
  room.brains = new Map();
  room.match = createMatch({
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      bot: p.bot,
    })),
  });
  room.phase = "playing";
  room.lastActive = Date.now();
  broadcast(room, { type: "start", room: roomView(room), state: matchState(room) });
  return { ok: true };
}

function backToLobby(room) {
  room.players = room.players.filter((p) => !p.bot);
  room.phase = "lobby";
  room.match = null;
  room.brains = new Map();
  if (!room.players.some((p) => p.id === room.hostId)) {
    room.hostId = room.players[0] ? room.players[0].id : null;
  }
  lobbyBroadcast(room);
}

function handleMessage(ws, raw) {
  let msg;
  try {
    msg = JSON.parse(raw);
  } catch {
    send(ws, { type: "error", message: "消息格式不对" });
    return;
  }
  if (!msg || typeof msg !== "object") return;
  const type = msg.type;

  if (type === "ping") {
    send(ws, { type: "pong", t: msg.t || Date.now() });
    return;
  }
  if (type === "create") {
    createRoom(ws, msg);
    return;
  }
  if (type === "join") {
    joinRoom(ws, msg, false);
    return;
  }
  if (type === "resume") {
    joinRoom(ws, msg, true);
    return;
  }
  if (type === "sync") {
    const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
    if (!room) {
      send(ws, { type: "error", message: "你还不在房间里" });
      return;
    }
    sendSnapshot(ws, room);
    return;
  }

  const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
  const player = room ? findPlayer(room, ws.playerId) : null;
  if (!room || !player) {
    send(ws, { type: "error", message: "你还不在房间里" });
    return;
  }
  room.lastActive = Date.now();

  if (type === "leave") {
    if (room.phase === "lobby") {
      removePlayer(room, player.id);
      send(ws, { type: "left" });
      return;
    }
    send(ws, { type: "left" });
    detachSocket(ws);
    try {
      ws.close();
    } catch {
      /* ignore */
    }
    return;
  }
  if (type === "config") {
    if (player.id !== room.hostId || room.phase !== "lobby") return;
    if (typeof msg.fillBots === "boolean") room.fillBots = msg.fillBots;
    if (msg.botCount != null) {
      room.botCount = Math.max(0, Math.min(7, Number(msg.botCount) || 0));
    }
    lobbyBroadcast(room);
    return;
  }
  if (type === "start") {
    if (player.id !== room.hostId) {
      send(ws, { type: "error", message: "只有房主可以开始" });
      return;
    }
    if (room.phase !== "lobby") return;
    const started = startMatch(room);
    if (!started.ok) send(ws, { type: "error", message: started.error });
    return;
  }
  if (type === "lobby") {
    if (player.id !== room.hostId) return;
    if (room.phase === "ended" || room.phase === "playing") backToLobby(room);
    return;
  }
  if (type === "input") {
    if (!room.match || room.phase !== "playing") return;
    applyInput(room.match, player.id, msg);
  }
}

function safePublicPath(urlPath) {
  let decoded = "/";
  try {
    decoded = decodeURIComponent((urlPath || "/").split("?")[0]);
  } catch {
    return null;
  }
  const rel = decoded === "/" ? "/index.html" : decoded;
  const resolved = path.normalize(path.join(PUBLIC, rel));
  if (!resolved.startsWith(PUBLIC)) return null;
  return resolved;
}

function serveStatic(req, res) {
  const filePath = safePublicPath(req.url);
  if (!filePath) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const ext = path.extname(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-store" : "no-cache",
    });
    res.end(buf);
  });
}

const server = http.createServer((req, res) => {
  const pathname = (req.url || "/").split("?")[0];
  if (pathname === "/health") {
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size, graceMs: DISCONNECT_GRACE_MS }));
    return;
  }
  serveStatic(req, res);
});

const wss = new WebSocketServer({ server, path: "/ws", maxPayload: MAX_MSG });

wss.on("connection", (ws) => {
  ws.roomCode = null;
  ws.playerId = null;
  ws.isAlive = true;
  ws.on("pong", () => {
    ws.isAlive = true;
  });
  send(ws, { type: "hello", tickHz: TICK_HZ });
  ws.on("message", (data) => {
    const text = typeof data === "string" ? data : data.toString("utf8");
    if (text.length > MAX_MSG) return;
    handleMessage(ws, text);
  });
  ws.on("close", () => detachSocket(ws));
  ws.on("error", () => detachSocket(ws));
});

setInterval(() => {
  for (const room of rooms.values()) {
    if (room.phase !== "playing" || !room.match) continue;
    for (const player of room.players) {
      const matchPlayer = room.match.players.find((p) => p.id === player.id);
      if (!matchPlayer) continue;
      if (player.inputClear && room.match) {
        applyInput(room.match, player.id, { dx: 0, dy: 0, placeSeq: 0 });
        player.inputClear = false;
      }
      const takeover =
        player.bot ||
        (!player.connected && player.disconnectedAt && Date.now() - player.disconnectedAt > 1200);
      if (!takeover) continue;
      const brain = think(room.match, matchPlayer, room.brains.get(player.id));
      room.brains.set(player.id, brain.memory);
      applyInput(room.match, player.id, brain);
    }
    tick(room.match, DT);
    if (room.match.phase === "ended") room.phase = "ended";
    broadcast(room, { type: "state", state: matchState(room) });
  }
}, 1000 / TICK_HZ);

setInterval(() => {
  const now = Date.now();
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
  for (const [code, room] of rooms) {
    if (now - room.lastActive > ROOM_IDLE_MS) {
      for (const player of room.players) {
        if (player.ws) send(player.ws, { type: "error", message: "房间超时已关闭" });
      }
      rooms.delete(code);
    }
  }
}, 15000);

setInterval(() => {
  const now = Date.now();
  for (const room of rooms.values()) {
    for (const player of [...room.players]) {
      if (player.bot || player.connected) continue;
      if (player.disconnectedAt && now - player.disconnectedAt > DISCONNECT_GRACE_MS) {
        expireDisconnected(room, player);
      }
    }
  }
}, 1000);

server.listen(PORT, HOST, () => {
  console.log(`糖泡大作战已启动: http://${HOST}:${PORT}`);
});

function shutdown() {
  wss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
