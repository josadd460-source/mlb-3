const http = require("http"), fs = require("fs"), path = require("path"), crypto = require("crypto");
const { WebSocketServer } = require("ws");
const E = require("./engine.js");

const PORT = process.env.PORT || 3000, TURN_MS = 20000, MAX_WATCH = 10, MAX_ROOMS = 500, IDLE_MS = 10 * 60000;
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const files = {};
for (const f of ["index.html", "style.css", "cards.js", "engine.js", "app.js"])
  files["/" + f] = { body: fs.readFileSync(path.join(__dirname, f)), type: TYPES[path.extname(f)] || "text/plain" };

const server = http.createServer((req, res) => {
  const p = req.url.split("?")[0], f = files[p === "/" ? "/index.html" : p];
  if (!f) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "content-type": f.type + "; charset=utf-8", "cache-control": "no-cache" });
  res.end(f.body);
});
const wss = new WebSocketServer({ server, maxPayload: 2048 });

const rooms = new Map();
const rnd = () => crypto.randomInt(2 ** 32) / 2 ** 32;
const send = (ws, m) => { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); };
const cleanName = n => String(n ?? "").replace(/[\p{C}]/gu, "").replace(/\s+/g, " ").trim().slice(0, 16);
const newCode = () => {
  let c;
  do c = Array.from({ length: 5 }, () => "ABCDEFGHJKMNPQRSTUVWXYZ"[crypto.randomInt(23)]).join(""); while (rooms.has(c));
  return c;
};

function publicList() {
  return [...rooms.values()].filter(r => r.pub && !r.left && (r.game ? r.game.phase !== "done" : r.seats[0].ws))
    .slice(0, 50).map(r => ({ code: r.code, names: r.seats.map(s => s.name), budget: r.budget, timer: r.timer, playing: !!r.game }));
}
let listTimer;
const pushList = () => {
  listTimer ??= setTimeout(() => {
    listTimer = null;
    const m = { t: "list", rooms: publicList() };
    for (const ws of wss.clients) if (!ws.room) send(ws, m);
  }, 100);
};

function push(r) {
  const base = {
    t: "room", code: r.code, pub: r.pub, budget: r.budget, timer: r.timer, watching: r.watch.size,
    seats: r.seats.map(s => ({ name: s.name, on: !!s.ws })), left: r.left, again: r.again,
    ms: r.deadline ? Math.max(0, r.deadline - Date.now()) : null, game: r.game && E.view(r.game),
  };
  r.seats.forEach((s, i) => send(s.ws, { ...base, you: i }));
  for (const ws of r.watch) send(ws, { ...base, you: null });
}

function clock(r) {
  clearTimeout(r.tick); r.deadline = null;
  if (!r.timer || !r.game || r.game.phase === "done" || r.left != null) return;
  r.deadline = Date.now() + TURN_MS;
  r.tick = setTimeout(() => { E.timeout(r.game); clock(r); push(r); if (r.game.phase === "done") pushList(); }, TURN_MS);
}
function start(r) {
  r.game = E.create({ names: r.seats.map(s => s.name), budget: r.budget, rnd });
  r.again = [false, false];
  clock(r);
}
function drop(r) { clearTimeout(r.tick); rooms.delete(r.code); pushList(); }

function sit(ws, r, i) {
  const old = r.seats[i].ws;
  if (old && old !== ws) { old.room = null; send(old, { t: "bye", msg: "This game was opened in another tab." }); }
  r.seats[i].ws = ws; ws.room = r; ws.seat = i; r.seen = Date.now();
}
function leave(ws, forGood) {
  const r = ws.room; if (!r) return;
  ws.room = null; r.seen = Date.now();
  if (ws.seat == null) r.watch.delete(ws);
  else {
    r.seats[ws.seat].ws = null;
    if (forGood) {
      if (!r.game) {
        for (const w of r.watch) { w.room = null; send(w, { t: "bye", msg: "The lobby was closed." }); }
        return drop(r);
      }
      r.left = ws.seat; clock(r);
    }
  }
  push(r); pushList();
}

const on = {
  create(ws, m) {
    const name = cleanName(m.name), budget = m.budget;
    if (!name) return "Type your name first.";
    if (!Number.isInteger(budget) || budget < 5 || budget > 100) return "The budget has to be $5 to $100.";
    if (rooms.size >= MAX_ROOMS) return "The server is full right now. Try again later.";
    const r = { code: newCode(), pub: !!m.pub, budget, timer: !!m.timer, seats: [{ name, token: crypto.randomUUID(), ws: null }],
      watch: new Set(), game: null, left: null, again: [false, false], seen: Date.now() };
    rooms.set(r.code, r);
    sit(ws, r, 0);
    send(ws, { t: "seat", code: r.code, token: r.seats[0].token });
    push(r); pushList();
  },
  join(ws, m) {
    let name = cleanName(m.name);
    const r = rooms.get(String(m.code ?? "").toUpperCase());
    if (!name) return "Type your name first.";
    if (!r) return "No game has that code.";
    if (r.seats.length === 2) return "That game is full, but you can still watch it.";
    if (name.toLowerCase() === r.seats[0].name.toLowerCase()) name = name.slice(0, 14) + " 2";
    r.seats.push({ name, token: crypto.randomUUID(), ws: null });
    sit(ws, r, 1);
    send(ws, { t: "seat", code: r.code, token: r.seats[1].token });
    start(r); push(r); pushList();
  },
  watch(ws, m) {
    const r = rooms.get(String(m.code ?? "").toUpperCase());
    if (!r) return "No game has that code.";
    if (r.watch.size >= MAX_WATCH) return "That game already has 10 people watching.";
    ws.room = r; ws.seat = null; r.watch.add(ws); push(r);
  },
  rejoin(ws, m) {
    const r = rooms.get(String(m.code ?? "")), i = r ? r.seats.findIndex(s => s.token === m.token) : -1;
    if (i < 0 || r.left === i) return send(ws, { t: "bye", msg: "" });
    sit(ws, r, i); push(r); pushList();
  },
};

wss.on("connection", ws => {
  ws.alive = true; ws.room = null; ws.count = 0;
  ws.on("pong", () => { ws.alive = true; });
  ws.on("error", () => {});
  ws.on("close", () => leave(ws, false));
  ws.on("message", raw => {
    if (++ws.count > 60) return;                    // simple flood limit, reset every 5 s
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== "object") return;
    let err;
    const r = ws.room;
    if (m.t === "leave") { leave(ws, true); return send(ws, { t: "list", rooms: publicList() }); }
    if (!r) { if (Object.hasOwn(on, m.t)) err = on[m.t](ws, m); }
    else if (ws.seat != null && r.game && r.left == null) {
      if (m.t === "act" && m.m && typeof m.m === "object") {
        const step = r.game.step;
        // A tap that crossed with the timer is ignored rather than applied to the next turn.
        if (m.m.type !== "switch" && m.step !== step) return push(r);
        err = E.act(r.game, ws.seat, m.m);
        if (!err) { if (r.game.step !== step) clock(r); r.seen = Date.now(); push(r); if (r.game.phase === "done") pushList(); }
      } else if (m.t === "again" && r.game.phase === "done") {
        r.again[ws.seat] = true;
        if (r.again.every(Boolean)) { start(r); pushList(); }
        push(r);
      }
    }
    if (err) send(ws, { t: "err", msg: err });
  });
  send(ws, { t: "list", rooms: publicList() });
});

setInterval(() => { for (const ws of wss.clients) ws.count = 0; }, 5000).unref();
setInterval(() => {
  for (const ws of wss.clients) { if (!ws.alive) { ws.terminate(); continue; } ws.alive = false; ws.ping(); }
  for (const r of rooms.values()) if (!r.seats.some(s => s.ws) && Date.now() - r.seen > IDLE_MS) {
    for (const w of r.watch) { w.room = null; send(w, { t: "bye", msg: "The players left." }); }
    drop(r);
  }
}, 25000).unref();

server.listen(PORT, () => console.log("Squad Auction is running on port " + PORT));
