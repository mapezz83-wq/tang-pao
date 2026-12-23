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

test("two clients can create, join, start, move, bomb, and finish", async () => {
  const port = 19000 + Math.floor(Math.random() * 1000);
  const child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env: { ...process.env, PORT: String(port) },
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

  const health = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(health.status, 200);
  assert.equal((await health.json()).ok, true);

  const a = client(port);
  const b = client(port);
  await a.ready;
  await b.ready;
  a.ws.send(JSON.stringify({ type: "create", name: "苹果" }));
  const created = await a.wait((m) => m.type === "welcome");
  assert.equal(created.room.players.length, 1);
  const code = created.room.code;
  assert.equal(code.length, 4);

  b.ws.send(JSON.stringify({ type: "join", code, name: "安卓" }));
  const joined = await b.wait((m) => m.type === "welcome");
  assert.equal(joined.room.players.length, 2);
  const lobby = await a.wait((m) => m.type === "lobby" && m.room.players.length === 2);
  assert.equal(lobby.room.players[1].name, "安卓");

  a.ws.send(JSON.stringify({ type: "config", fillBots: false, botCount: 0 }));
  a.ws.send(JSON.stringify({ type: "start" }));
  const startA = await a.wait((m) => m.type === "start");
  const startB = await b.wait((m) => m.type === "start");
  assert.equal(startA.state.players.length, 2);
  assert.equal(startB.state.players.length, 2);

  a.ws.send(JSON.stringify({ type: "input", dx: 1, dy: 0, placeSeq: 0 }));
  await new Promise((r) => setTimeout(r, 180));
  a.ws.send(JSON.stringify({ type: "input", dx: 0, dy: 0, placeSeq: 0 }));
  a.ws.send(JSON.stringify({ type: "input", dx: 0, dy: 0, placeSeq: 1 }));

  const ended = await a.wait((m) => m.type === "state" && m.state.phase === "ended", 16000);
  assert.equal(ended.state.phase, "ended");
  assert.ok(ended.state.winnerId || ended.state.draw);
  assert.equal(ended.state.players.some((p) => !p.alive), true);

  a.ws.close();
  b.ws.close();
  child.kill("SIGTERM");
  await Promise.race([once(child, "exit"), new Promise((r) => setTimeout(r, 1000))]);
});
