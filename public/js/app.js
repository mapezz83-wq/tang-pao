import { drawCharacter, drawPortrait } from "./characters.js";
import { isMuted, setMuted, sfx, unlockAudio } from "./audio.js";

const COLS = 15;
const ROWS = 13;

const els = {
  home: document.getElementById("home"),
  lobby: document.getElementById("lobby"),
  match: document.getElementById("match"),
  name: document.getElementById("name-input"),
  roomInput: document.getElementById("room-input"),
  homeStatus: document.getElementById("home-status"),
  lobbyStatus: document.getElementById("lobby-status"),
  roomCode: document.getElementById("room-code"),
  playerList: document.getElementById("player-list"),
  hostTools: document.getElementById("host-tools"),
  fillBots: document.getElementById("fill-bots"),
  botCount: document.getElementById("bot-count"),
  botCountLabel: document.getElementById("bot-count-label"),
  btnStart: document.getElementById("btn-start"),
  matchCode: document.getElementById("match-code"),
  alive: document.getElementById("alive-label"),
  powers: document.getElementById("power-label"),
  linkStatus: document.getElementById("link-status"),
  canvas: document.getElementById("stage"),
  banner: document.getElementById("banner"),
  result: document.getElementById("result"),
  resultTitle: document.getElementById("result-title"),
  resultDetail: document.getElementById("result-detail"),
  stick: document.getElementById("stick"),
  knob: document.getElementById("stick-knob"),
  mute: document.getElementById("btn-mute"),
};

const saved = {
  name: localStorage.getItem("tangpao-name") || "",
  playerId: localStorage.getItem("tangpao-id") || sessionStorage.getItem("tangpao-id") || "",
  token: localStorage.getItem("tangpao-token") || sessionStorage.getItem("tangpao-token") || "",
  room: localStorage.getItem("tangpao-room") || sessionStorage.getItem("tangpao-room") || "",
};

function storeIdentity() {
  localStorage.setItem("tangpao-id", you || "");
  localStorage.setItem("tangpao-token", token || "");
  localStorage.setItem("tangpao-room", saved.room || "");
  sessionStorage.setItem("tangpao-id", you || "");
  sessionStorage.setItem("tangpao-token", token || "");
  sessionStorage.setItem("tangpao-room", saved.room || "");
}

function clearRoomIdentity() {
  saved.room = "";
  localStorage.removeItem("tangpao-room");
  sessionStorage.removeItem("tangpao-room");
}

function setLinkStatus(text) {
  if (!els.linkStatus) return;
  els.linkStatus.hidden = !text;
  els.linkStatus.textContent = text || "";
}
els.name.value = saved.name;

const keys = { up: false, down: false, left: false, right: false };
const stick = { dx: 0, dy: 0, id: null };
let ws = null;
let screen = "home";
let room = null;
let you = saved.playerId;
let token = saved.token;
let state = null;
let prevPlayers = new Map();
let seenEvents = new Set();
let placeSeq = 0;
let lastSent = "";
let particles = [];
let fades = new Map();
let lastFrame = performance.now();
let heartbeatTimer = 0;
let lastPong = 0;
let reconnectTimer = 0;
const outbox = [];

function wsUrl() {
  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  return `${proto}//${location.host}/ws`;
}

function show(name) {
  screen = name;
  els.home.hidden = name !== "home";
  els.lobby.hidden = name !== "lobby";
  els.match.hidden = name !== "match";
  document.body.classList.toggle("playing", name === "match");
  if (name !== "match") els.result.hidden = true;
}

function setStatus(text) {
  els.homeStatus.textContent = text || "";
  els.lobbyStatus.textContent = text || "";
}

function myName() {
  const name = (els.name.value || "玩家").trim().slice(0, 8) || "玩家";
  localStorage.setItem("tangpao-name", name);
  return name;
}

function remember(nextRoom) {
  room = nextRoom;
  if (nextRoom?.code) {
    saved.room = nextRoom.code;
    storeIdentity();
    history.replaceState(null, "", `?room=${nextRoom.code}`);
  }
}

function send(payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
    return;
  }
  if (payload.type !== "ping" && payload.type !== "input") outbox.push(payload);
}

function connect() {
  if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
  ws = new WebSocket(wsUrl());
  ws.addEventListener("open", () => {
    lastPong = Date.now();
    setStatus("已连接到服务器");
    startHeartbeat();
    if (saved.room && you && token) {
      send({ type: "resume", code: saved.room, playerId: you, token, name: myName() });
    }
    while (outbox.length) send(outbox.shift());
    setLinkStatus("");
  });
  ws.addEventListener("message", (ev) => {
    let msg;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    onMessage(msg);
  });
  ws.addEventListener("close", () => {
    setStatus("连接断开，正在重连…");
    if (screen === "match") setLinkStatus("连接断开，正在重连…");
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(connect, 700);
  });
}

function startHeartbeat() {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    if (!ws || ws.readyState !== 1) {
      connect();
      return;
    }
    if (lastPong && Date.now() - lastPong > 55000) {
      lastPong = 0;
      ws.close();
      return;
    }
    send({ type: "ping", t: Date.now() });
  }, 8000);
}

function wakeConnection() {
  if (document.visibilityState === "hidden") return;
  lastPong = Date.now();
  if (!ws || ws.readyState === 2 || ws.readyState === 3) {
    connect();
    return;
  }
  if (ws.readyState === 0) return;
  if (ws.readyState === 1) {
    send({ type: "ping", t: Date.now() });
    if (saved.room && you && token) send({ type: "sync" });
  }
}

function onMessage(msg) {
  if (msg.type === "hello") return;
  if (msg.type === "pong") {
    lastPong = Date.now();
    return;
  }
  if (msg.type === "error") {
    setStatus(msg.message || "出错了");
    return;
  }
  if (msg.type === "welcome") {
    you = msg.playerId;
    token = msg.token;
    saved.playerId = you;
    saved.token = token;
    saved.room = msg.room.code;
    storeIdentity();
    remember(msg.room);
    if (!(msg.resumed && msg.room.phase !== "lobby")) {
      renderLobby(msg.room);
      show("lobby");
    }
    setStatus(msg.resumed ? "已重新回到房间" : "已进入房间");
    setLinkStatus(msg.resumed ? "已重新连上，正在同步对局" : "");
    return;
  }
  if (msg.type === "presence") {
    remember(msg.room);
    if (msg.status === "reconnecting" && msg.playerId !== you) {
      setLinkStatus(`${msg.name} 正在重连`);
      setStatus(`${msg.name} 正在重连`);
    } else if (msg.status === "back" && msg.playerId !== you) {
      setLinkStatus(`${msg.name} 已重新连上`);
      setStatus(`${msg.name} 已重新连上`);
    } else if (msg.status === "left" && msg.playerId !== you) {
      setLinkStatus(`${msg.name} 离开超时，已退出`);
      setStatus(`${msg.name} 离开超时，已退出`);
    }
    if (screen === "lobby") renderLobby(msg.room);
    return;
  }
  if (msg.type === "lobby") {
    remember(msg.room);
    if (screen !== "match") {
      renderLobby(msg.room);
      show("lobby");
    }
    return;
  }
  if (msg.type === "start") {
    remember(msg.room);
    state = msg.state;
    seenEvents = new Set();
    prevPlayers = new Map();
    fades = new Map();
    particles = [];
    els.matchCode.textContent = msg.room.code;
    els.result.hidden = true;
    show("match");
    resizeCanvas();
    updateHud();
    setLinkStatus("");
    return;
  }
  if (msg.type === "state") {
    const incoming = msg.state;
    if (state?.players) {
      prevPlayers = new Map(state.players.map((p) => [p.id, p]));
    }
    state = incoming;
    playEvents(incoming.events || []);
    updateHud();
    if (incoming.phase === "ended") showResult(incoming);
    return;
  }
  if (msg.type === "left") {
    clearRoomIdentity();
    room = null;
    state = null;
    history.replaceState(null, "", location.pathname);
    show("home");
    setStatus("已离开房间");
  }
}

function renderLobby(next) {
  els.roomCode.textContent = next.code;
  const me = next.players.find((p) => p.id === you);
  const host = me && next.hostId === you;
  els.hostTools.hidden = !host || next.phase !== "lobby";
  els.btnStart.hidden = !host || next.phase !== "lobby";
  els.fillBots.checked = next.fillBots;
  els.botCount.value = String(next.botCount);
  els.botCountLabel.textContent = String(next.botCount);
  els.playerList.innerHTML = "";
  for (const player of next.players) {
    const li = document.createElement("li");
    const canvas = document.createElement("canvas");
    const info = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = player.name;
    const sub = document.createElement("div");
    sub.textContent = `${player.look}${player.bot ? " · 电脑" : ""}${player.reconnecting || !player.connected ? " · 正在重连" : ""}`;
    info.append(name, sub);
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = player.host ? "房主" : player.id === you ? "你" : player.bot ? "电脑" : "玩家";
    li.append(canvas, info, tag);
    els.playerList.append(li);
    drawPortrait(canvas, player.color);
  }
  const humans = next.players.filter((p) => !p.bot).length;
  setStatus(`房间里有 ${humans} 人，最多 8 人`);
}

function playEvents(events) {
  for (const event of events) {
    if (seenEvents.has(event.id)) continue;
    seenEvents.add(event.id);
    if (event.type === "place") sfx.place();
    if (event.type === "boom") {
      sfx.boom();
      burst(event.x + 0.5, event.y + 0.5, "#9fe0ff", 10);
    }
    if (event.type === "crate") sfx.crate();
    if (event.type === "pickup") sfx.pickup();
    if (event.type === "trap") sfx.trap();
    if (event.type === "out") {
      sfx.out();
      fades.set(event.id, 0);
      burst(event.x, event.y, "#ffe08a", 14);
    }
    if (event.type === "win") sfx.win();
  }
}

function burst(x, y, color, n) {
  for (let i = 0; i < n; i += 1) {
    const a = (Math.PI * 2 * i) / n;
    particles.push({
      x,
      y,
      vx: Math.cos(a) * (1.2 + Math.random()),
      vy: Math.sin(a) * (1.2 + Math.random()),
      life: 0.45,
      color,
    });
  }
}

function updateHud() {
  if (!state) return;
  const living = state.players.filter((p) => p.alive).length;
  els.alive.textContent = `剩余 ${living}`;
  const me = state.players.find((p) => p.id === you);
  if (me) {
    els.powers.textContent = `泡 ${me.bombsMax} · 威 ${me.range}`;
  }
  if (state.phase === "countdown") {
    els.banner.hidden = false;
    els.banner.textContent = String(Math.max(1, Math.ceil(state.countdown)));
  } else if (state.phase === "playing") {
    els.banner.hidden = true;
  }
  const waiting = state.players.filter((p) => p.reconnecting && p.id !== you);
  if (waiting.length) setLinkStatus(`${waiting.map((p) => p.name).join("、")} 正在重连`);
}

function showResult(next) {
  const winner = next.players.find((p) => p.id === next.winnerId);
  els.result.hidden = false;
  if (next.draw) {
    els.resultTitle.textContent = "平局";
    els.resultDetail.textContent = "大家都出局了，再来一局吧。";
  } else if (winner) {
    els.resultTitle.textContent = winner.id === you ? "你赢了" : `${winner.name} 获胜`;
    els.resultDetail.textContent = "最后站在糖果地图上的角色赢得了这局。";
  }
}

function currentDir() {
  let dx = stick.dx;
  let dy = stick.dy;
  if (keys.left) dx = -1;
  if (keys.right) dx = 1;
  if (keys.up) dy = -1;
  if (keys.down) dy = 1;
  if (dx && dy) {
    if (Math.abs(stick.dx) > Math.abs(stick.dy) || keys.left || keys.right) dy = 0;
    else dx = 0;
  }
  return { dx, dy };
}

function sendInput(forcePlace) {
  if (screen !== "match") return;
  if (forcePlace) placeSeq += 1;
  const dir = currentDir();
  const payload = { type: "input", dx: dir.dx, dy: dir.dy, placeSeq };
  const packed = JSON.stringify(payload);
  if (packed === lastSent && !forcePlace) return;
  lastSent = packed;
  send(payload);
}

function resizeCanvas() {
  const canvas = els.canvas;
  const wrap = canvas.parentElement;
  if (!wrap) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(1, Math.floor(wrap.clientWidth));
  const h = Math.max(1, Math.floor(wrap.clientHeight));
  const nextW = Math.floor(w * dpr);
  const nextH = Math.floor(h * dpr);
  if (canvas.width !== nextW || canvas.height !== nextH) {
    canvas.width = nextW;
    canvas.height = nextH;
  }
  canvas.style.width = "100%";
  canvas.style.height = "100%";
}

function drawMap(ctx, view, time) {
  const { scale, ox, oy, cell } = view;
  const grid = state.grid;
  for (let y = 0; y < ROWS; y += 1) {
    for (let x = 0; x < COLS; x += 1) {
      const px = ox + x * cell;
      const py = oy + y * cell;
      const tile = grid[y][x];
      if ((x + y) % 2 === 0) ctx.fillStyle = "#8ed56a";
      else ctx.fillStyle = "#7dcb5c";
      ctx.fillRect(px, py, cell + 0.5, cell + 0.5);
      if (tile === 1) {
        roundRect(ctx, px + cell * 0.08, py + cell * 0.08, cell * 0.84, cell * 0.84, cell * 0.16);
        ctx.fillStyle = "#f2c27a";
        ctx.fill();
        ctx.strokeStyle = "#3a2a28";
        ctx.lineWidth = Math.max(1.2, cell * 0.05);
        ctx.stroke();
        ctx.fillStyle = "rgba(255,255,255,0.35)";
        ctx.fillRect(px + cell * 0.18, py + cell * 0.16, cell * 0.28, cell * 0.12);
      } else if (tile === 2) {
        roundRect(ctx, px + cell * 0.1, py + cell * 0.12, cell * 0.8, cell * 0.76, cell * 0.12);
        ctx.fillStyle = "#e39a55";
        ctx.fill();
        ctx.strokeStyle = "#3a2a28";
        ctx.lineWidth = Math.max(1.2, cell * 0.05);
        ctx.stroke();
        ctx.strokeStyle = "#b56a32";
        ctx.beginPath();
        ctx.moveTo(px + cell * 0.1, py + cell * 0.38);
        ctx.lineTo(px + cell * 0.9, py + cell * 0.38);
        ctx.moveTo(px + cell * 0.5, py + cell * 0.12);
        ctx.lineTo(px + cell * 0.5, py + cell * 0.88);
        ctx.stroke();
      }
    }
  }

  for (const item of state.items) {
    const px = ox + (item.x + 0.5) * cell;
    const py = oy + (item.y + 0.5) * cell + Math.sin(time * 4 + item.id) * cell * 0.04;
    const r = cell * 0.32;
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = item.kind === "bomb" ? "#8fd4ff" : "#ffb15a";
    ctx.fill();
    ctx.strokeStyle = "#3a2a28";
    ctx.lineWidth = Math.max(1.4, cell * 0.05);
    ctx.stroke();
    ctx.strokeStyle = "#3a2a28";
    ctx.fillStyle = "#fffaf2";
    ctx.lineWidth = Math.max(1.6, cell * 0.06);
    if (item.kind === "bomb") {
      ctx.beginPath();
      ctx.arc(px - r * 0.16, py + r * 0.12, r * 0.46, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.95)";
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(px - r * 0.3, py - r * 0.02, r * 0.12, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(255,255,255,0.9)";
      ctx.fill();
      ctx.strokeStyle = "#1d6f9a";
      ctx.lineWidth = Math.max(2, cell * 0.07);
      ctx.beginPath();
      ctx.moveTo(px + r * 0.42, py - r * 0.62);
      ctx.lineTo(px + r * 0.42, py - r * 0.12);
      ctx.moveTo(px + r * 0.18, py - r * 0.37);
      ctx.lineTo(px + r * 0.66, py - r * 0.37);
      ctx.stroke();
    } else {
      const arm = r * 0.62;
      const w = r * 0.2;
      ctx.fillStyle = "#fff4d2";
      ctx.fillRect(px - w, py - arm, w * 2, arm * 2);
      ctx.fillRect(px - arm, py - w, arm * 2, w * 2);
      ctx.strokeRect(px - w, py - arm, w * 2, arm * 2);
      ctx.strokeRect(px - arm, py - w, arm * 2, w * 2);
      ctx.beginPath();
      ctx.arc(px, py, r * 0.16, 0, Math.PI * 2);
      ctx.fillStyle = "#ff6a3d";
      ctx.fill();
    }
  }

  for (const bubble of state.bubbles) {
    const pulse = 1 + Math.sin(time * 8 + bubble.id) * 0.05;
    const px = ox + (bubble.x + 0.5) * cell;
    const py = oy + (bubble.y + 0.5) * cell;
    const r = cell * 0.34 * pulse;
    const g = ctx.createRadialGradient(px - r * 0.3, py - r * 0.3, r * 0.1, px, py, r);
    g.addColorStop(0, "rgba(255,255,255,0.95)");
    g.addColorStop(0.45, "rgba(150,220,255,0.8)");
    g.addColorStop(1, "rgba(70,160,220,0.55)");
    ctx.beginPath();
    ctx.arc(px, py, r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = "#2f6f96";
    ctx.lineWidth = Math.max(1.2, cell * 0.045);
    ctx.stroke();
  }

  for (const flame of state.flames) {
    const px = ox + flame.x * cell;
    const py = oy + flame.y * cell;
    const alpha = Math.max(0.25, flame.left / 0.48);
    ctx.fillStyle = `rgba(120, 210, 255, ${0.55 * alpha})`;
    roundRect(ctx, px + cell * 0.08, py + cell * 0.08, cell * 0.84, cell * 0.84, cell * 0.18);
    ctx.fill();
    ctx.fillStyle = `rgba(255,255,255,${0.45 * alpha})`;
    ctx.beginPath();
    ctx.arc(px + cell * 0.5, py + cell * 0.5, cell * 0.16, 0, Math.PI * 2);
    ctx.fill();
  }
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function draw() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastFrame) / 1000);
  lastFrame = now;
  if (screen === "match" && state) {
    const canvas = els.canvas;
    const wrap = canvas.parentElement;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const needW = Math.floor((canvas.clientWidth || 0) * dpr);
    const needH = Math.floor((canvas.clientHeight || 0) * dpr);
    if (!wrap || canvas.clientWidth !== wrap.clientWidth || canvas.clientHeight !== wrap.clientHeight || canvas.width !== needW || canvas.height !== needH) {
      resizeCanvas();
    }
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    ctx.clearRect(0, 0, w, h);
    const cell = Math.floor(Math.min(w / COLS, h / ROWS));
    const ox = Math.floor((w - cell * COLS) / 2);
    const oy = Math.floor((h - cell * ROWS) / 2);
    drawMap(ctx, { cell, ox, oy }, now / 1000);

    const ordered = [...state.players].sort((a, b) => a.y - b.y);
    for (const player of ordered) {
      const prev = prevPlayers.get(player.id) || player;
      const x = prev.x + (player.x - prev.x) * 0.45;
      const y = prev.y + (player.y - prev.y) * 0.45;
      let fade = fades.get(player.id);
      if (!player.alive) {
        fade = (fade || 0) + dt;
        fades.set(player.id, fade);
        if (fade > 1.1) continue;
      }
      drawCharacter(
        ctx,
        { ...player, x, y },
        ox + x * cell,
        oy + y * cell,
        cell * 1.28,
        now / 1000,
        { fade: fade || 0 }
      );
      if (player.alive) {
        const label = player.name;
        ctx.font = `700 ${Math.max(11, Math.floor(cell * 0.28))}px sans-serif`;
        ctx.textAlign = "center";
        const tw = ctx.measureText(label).width;
        const lx = ox + x * cell;
        const ly = oy + y * cell - cell * 0.78;
        ctx.fillStyle = "rgba(255,252,245,0.88)";
        roundRect(ctx, lx - tw / 2 - 4, ly - 11, tw + 8, 14, 6);
        ctx.fill();
        ctx.fillStyle = "#3a2a28";
        ctx.fillText(label, lx, ly);
      }
    }

    for (const p of particles) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    particles = particles.filter((p) => p.life > 0);
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / 0.45);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(ox + p.x * cell, oy + p.y * cell, cell * 0.08, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
    }
  }
  requestAnimationFrame(draw);
}

function bindStick() {
  const setFromEvent = (ev) => {
    const rect = els.stick.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = ev.clientX - cx;
    let dy = ev.clientY - cy;
    const max = rect.width * 0.32;
    const len = Math.hypot(dx, dy) || 1;
    if (len > max) {
      dx = (dx / len) * max;
      dy = (dy / len) * max;
    }
    els.knob.style.transform = `translate(${dx}px, ${dy}px)`;
    const nx = dx / max;
    const ny = dy / max;
    if (Math.hypot(nx, ny) < 0.28) {
      stick.dx = 0;
      stick.dy = 0;
    } else if (Math.abs(nx) > Math.abs(ny)) {
      stick.dx = nx > 0 ? 1 : -1;
      stick.dy = 0;
    } else {
      stick.dx = 0;
      stick.dy = ny > 0 ? 1 : -1;
    }
    sendInput(false);
  };
  els.stick.addEventListener("pointerdown", (ev) => {
    ev.preventDefault();
    stick.id = ev.pointerId;
    els.stick.setPointerCapture(ev.pointerId);
    setFromEvent(ev);
  });
  els.stick.addEventListener("pointermove", (ev) => {
    if (stick.id !== ev.pointerId) return;
    setFromEvent(ev);
  });
  const end = (ev) => {
    if (stick.id !== ev.pointerId) return;
    stick.id = null;
    stick.dx = 0;
    stick.dy = 0;
    els.knob.style.transform = "translate(0, 0)";
    sendInput(false);
  };
  els.stick.addEventListener("pointerup", end);
  els.stick.addEventListener("pointercancel", end);
}

document.getElementById("btn-create").addEventListener("click", () => {
  unlockAudio();
  sfx.click();
  connect();
  send({ type: "create", name: myName(), playerId: you });
});

document.getElementById("join-form").addEventListener("submit", (ev) => {
  ev.preventDefault();
  unlockAudio();
  sfx.click();
  const code = els.roomInput.value.trim().toUpperCase();
  if (!code) {
    setStatus("请输入房间码");
    return;
  }
  connect();
  send({ type: "join", code, name: myName(), playerId: you, token });
});

document.getElementById("btn-copy").addEventListener("click", async () => {
  const link = `${location.origin}${location.pathname}?room=${room?.code || ""}`;
  try {
    await navigator.clipboard.writeText(`${room?.code || ""} ${link}`);
    setStatus("房间码和邀请链接已复制");
  } catch {
    setStatus(`房间码 ${room?.code || ""}`);
  }
});

document.getElementById("btn-leave").addEventListener("click", () => {
  send({ type: "leave" });
});

els.btnStart.addEventListener("click", () => {
  unlockAudio();
  send({ type: "start" });
});

els.fillBots.addEventListener("change", () => {
  send({ type: "config", fillBots: els.fillBots.checked, botCount: Number(els.botCount.value) });
});

els.botCount.addEventListener("input", () => {
  els.botCountLabel.textContent = els.botCount.value;
  send({ type: "config", fillBots: els.fillBots.checked, botCount: Number(els.botCount.value) });
});

document.getElementById("btn-bomb").addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  unlockAudio();
  sendInput(true);
});

document.getElementById("btn-again").addEventListener("click", () => {
  send({ type: "lobby" });
  els.result.hidden = true;
});

document.getElementById("btn-home").addEventListener("click", () => {
  send({ type: "leave" });
  els.result.hidden = true;
});

els.mute.addEventListener("click", () => {
  setMuted(!isMuted());
  els.mute.textContent = isMuted() ? "声音关" : "声音开";
});

const keyMap = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  KeyW: "up",
  KeyS: "down",
  KeyA: "left",
  KeyD: "right",
};

window.addEventListener("keydown", (ev) => {
  if (ev.code === "Space") {
    ev.preventDefault();
    if (!ev.repeat) sendInput(true);
    return;
  }
  const dir = keyMap[ev.code];
  if (!dir) return;
  ev.preventDefault();
  keys[dir] = true;
  sendInput(false);
});

window.addEventListener("keyup", (ev) => {
  const dir = keyMap[ev.code];
  if (!dir) return;
  keys[dir] = false;
  sendInput(false);
});

window.addEventListener("resize", () => {
  resizeCanvas();
  requestAnimationFrame(resizeCanvas);
  setTimeout(resizeCanvas, 120);
});
window.addEventListener("orientationchange", () => {
  setTimeout(resizeCanvas, 80);
  setTimeout(resizeCanvas, 240);
});
document.addEventListener("visibilitychange", wakeConnection);
window.addEventListener("pageshow", wakeConnection);
window.addEventListener("online", wakeConnection);
window.addEventListener("focus", wakeConnection);
document.addEventListener("resume", wakeConnection);
window.addEventListener("pagehide", () => {
  keys.up = keys.down = keys.left = keys.right = false;
  stick.dx = 0;
  stick.dy = 0;
});
document.addEventListener("gesturestart", (ev) => ev.preventDefault());
document.addEventListener(
  "touchmove",
  (ev) => {
    if (document.body.classList.contains("playing")) ev.preventDefault();
  },
  { passive: false }
);

bindStick();
connect();
requestAnimationFrame(draw);

const params = new URLSearchParams(location.search);
if (params.get("room")) {
  els.roomInput.value = params.get("room").toUpperCase();
}

setInterval(() => sendInput(false), 80);

show("home");
