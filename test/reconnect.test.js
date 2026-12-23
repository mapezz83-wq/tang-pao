import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { WebSocket } from "ws";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

function client(port) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
  const inbox = [];
  const waiters = [];
  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw));
    const idx = waiters.findIndex((w) => w.pred(msg));
    if (idx >= 0) {
      const [waiter] = waiters.splice(idx, 1);
      waiter.resolve(msg);
    } else {
      inbox.push(msg);
    }
  });
  const ready = new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("error", reject);
  });
  function wait(pred, timeout = 5000) {
    const found = inbox.findIndex(pred);
    if (found >= 0) {
      const [msg] = inbox.splice(found, 1);
      return Promise.resolve(msg);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("timeout")), timeout);
      waiters.push({
        pred,
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
    });
  }
  return { ws, ready, wait };
}

async function startServer(extraEnv = {}) {
  const port = 20000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port), ...extraEnv },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let stdout = "";
  child.stdout.on("data", (buf) => {
    stdout += buf.toString();
  });
  const started = Date.now();
  while (!stdout.includes("已启动") && Date.now() - started < 4000) {
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.match(stdout, /已启动/);
  return { port, child };
}

async function stopServer(child) {
  child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), new Promise((r) => setTimeout(r, 1000))]);
}

async function openMatch(port) {
  const a = client(port);
  const b = client(port);
  await a.ready;
  await b.ready;
  a.ws.send(JSON.stringify({ type: "create", name: "苹果" }));
  const created = await a.wait((m) => m.type === "welcome");
  b.ws.send(JSON.stringify({ type: "join", code: created.room.code, name: "安卓" }));
  const joined = await b.wait((m) => m.type === "welcome");
  await a.wait((m) => m.type === "lobby" && m.room.players.length === 2);
  a.ws.send(JSON.stringify({ type: "config", fillBots: false, botCount: 0 }));
  a.ws.send(JSON.stringify({ type: "start" }));
  await a.wait((m) => m.type === "start");
  await b.wait((m) => m.type === "start");
  return { a, b, created, joined };
}

test("default disconnect grace is 60 seconds", async () => {
  const { port, child } = await startServer();
  try {
    const health = await fetch(`http://127.0.0.1:${port}/health`);
    const body = await health.json();
    assert.equal(body.graceMs, 60000);
  } finally {
    await stopServer(child);
  }
});

test("dropped player can resume the same seat within grace, and others are told", async () => {
  const { port, child } = await startServer({ DISCONNECT_GRACE_MS: "4000" });
  let a;
  let b;
  let again;
  try {
    const opened = await openMatch(port);
    a = opened.a;
    b = opened.b;
    const guestId = opened.joined.playerId;
    const guestToken = opened.joined.token;
    const before = await a.wait((m) => m.type === "state" && m.state.phase === "playing", 6000);
    assert.ok(before.state.players.find((p) => p.id === guestId));

    b.ws.close();
    const notice = await a.wait(
      (m) => m.type === "presence" && m.status === "reconnecting" && m.playerId === guestId
    );
    assert.equal(notice.name, "安卓");
    const during = await a.wait(
      (m) => m.type === "state" && m.state.players.some((p) => p.id === guestId && p.reconnecting),
      3000
    );
    assert.equal(during.state.players.find((p) => p.id === guestId).alive, true);

    await new Promise((r) => setTimeout(r, 800));
    again = client(port);
    await again.ready;
    again.ws.send(
      JSON.stringify({
        type: "resume",
        code: opened.created.room.code,
        playerId: guestId,
        token: guestToken,
        name: "安卓",
      })
    );
    const resumed = await again.wait((m) => m.type === "welcome" && m.resumed);
    assert.equal(resumed.playerId, guestId);
    const synced = await again.wait((m) => m.type === "start");
    const me = synced.state.players.find((p) => p.id === guestId);
    assert.ok(me);
    assert.equal(me.name, "安卓");
    assert.equal(synced.state.players.length, 2);
    const back = await a.wait((m) => m.type === "presence" && m.status === "back" && m.playerId === guestId);
    assert.equal(back.name, "安卓");

    again.ws.send(JSON.stringify({ type: "sync" }));
    const resync = await again.wait((m) => m.type === "start");
    assert.equal(resync.state.players.find((p) => p.id === guestId).id, guestId);
  } finally {
    a?.ws.close();
    b?.ws.close();
    again?.ws.close();
    await stopServer(child);
  }
});

test("disconnected seat is kept before timeout and removed only after it", async () => {
  const grace = 1800;
  const { port, child } = await startServer({ DISCONNECT_GRACE_MS: String(grace) });
  let a;
  let b;
  let late;
  try {
    const opened = await openMatch(port);
    a = opened.a;
    b = opened.b;
    const guestId = opened.joined.playerId;
    b.ws.close();
    await a.wait((m) => m.type === "presence" && m.status === "reconnecting");

    await new Promise((r) => setTimeout(r, 700));
    const stillThere = await a.wait(
      (m) => m.type === "state" && m.state.players.some((p) => p.id === guestId),
      2000
    );
    assert.equal(stillThere.state.players.some((p) => p.id === guestId && p.reconnecting), true);

    const left = await a.wait(
      (m) => m.type === "presence" && m.status === "left" && m.playerId === guestId,
      grace + 1500
    );
    assert.equal(left.room.players.some((p) => p.id === guestId), false);

    late = client(port);
    await late.ready;
    late.ws.send(
      JSON.stringify({
        type: "resume",
        code: opened.created.room.code,
        playerId: guestId,
        token: opened.joined.token,
        name: "安卓",
      })
    );
    const denied = await late.wait((m) => m.type === "error");
    assert.match(denied.message, /超时/);
  } finally {
    a?.ws.close();
    b?.ws.close();
    late?.ws.close();
    await stopServer(child);
  }
});
