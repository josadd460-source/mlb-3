{
const $ = id => document.getElementById(id);
const ONLINE = document.body.dataset.online === "1";
const COLOR = { P: "#1f5fc4", C: "#c8281e", "1B": "#1d7f45", "3B": "#6b3fa8", "2B/SS": "#b85400", "2B": "#b85400", SS: "#b85400", LF: "#0b7480", CF: "#4d6a00", RF: "#4f5872", DH: "#b02a72" };
const esc = s => String(s).replace(/[&<>"']/g, c => "&#" + c.charCodeAt(0) + ";");
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};
let ws, room = null, local = null, endsAt = 0, amount = 1, seenStep = "", seenCard = "", retry = 0, watchCode = null;

const say = m => { $("msg").textContent = m || ""; };
let toastT;
const toast = m => { $("toast").textContent = m; $("toast").classList.add("on"); clearTimeout(toastT); toastT = setTimeout(() => $("toast").classList.remove("on"), 2600); };

/* ---------- home ---------- */
for (const id of ["budget", "lbudget"]) $(id).oninput = e => { $(id + "Out").textContent = e.target.value; };
for (const id of ["name", "n1", "n2"]) { $(id).value = store.get("sa-" + id) || ""; $(id).onchange = e => store.set("sa-" + id, e.target.value); }
$("online").hidden = !ONLINE;

const tx = m => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); else toast("Connecting. Try again in a second."); };
$("makeForm").onsubmit = e => { e.preventDefault(); tx({ t: "create", name: $("name").value, budget: +$("budget").value, timer: $("timer").checked, pub: $("pub").checked }); };
$("joinForm").onsubmit = e => { e.preventDefault(); join($("code").value); };
$("watchBtn").onclick = () => watch($("code").value);
const join = code => tx({ t: "join", name: $("name").value, code: code.trim() });
const watch = code => { watchCode = code.trim(); tx({ t: "watch", code: watchCode }); };
$("list").onclick = e => { const b = e.target.closest("button"); if (b) (b.dataset.w ? watch : join)(b.dataset.code); };
function drawList(rs) {
  $("list").innerHTML = rs.map(r => `<li><span>${r.names.map(esc).join(" vs ")}<small>$${r.budget} each${r.timer ? ", timer on" : ""}</small></span>
    <button data-code="${esc(r.code)}" ${r.playing ? 'data-w="1">Watch' : 'class="go">Join'}</button></li>`).join("") || "<li>No public games right now. Make one!</li>";
}

/* ---------- online ---------- */
function connect() {
  ws = new WebSocket(location.origin.replace(/^http/, "ws"));
  ws.onopen = () => {
    retry = 0;
    const s = store.get("sa-seat");
    if (s) ws.send(JSON.stringify({ t: "rejoin", ...s }));
    else if (watchCode && room) ws.send(JSON.stringify({ t: "watch", code: watchCode }));
  };
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.t === "list") drawList(m.rooms);
    else if (m.t === "seat") store.set("sa-seat", { code: m.code, token: m.token });
    else if (m.t === "err") { if (room) toast(m.msg); else { say(m.msg); $("msg").scrollIntoView({ block: "center" }); } }
    else if (m.t === "bye") { if (m.msg !== "This game was opened in another tab.") store.set("sa-seat", null); if (room || m.msg) goHome(m.msg); }
    else if (m.t === "room" && !local) { room = m; endsAt = m.ms == null ? 0 : performance.now() + m.ms; draw(); }
  };
  ws.onclose = () => { if (room && !local) toast("Connection lost. Reconnecting."); setTimeout(connect, Math.min(8000, 600 * 2 ** retry++)); };
}
function goHome(m) { room = local = null; endsAt = 0; watchCode = null; store.set("sa-local10", null); $("game").hidden = true; $("home").hidden = false; say(m); scrollTo(0, 0); }

/* ---------- same phone ---------- */
$("localForm").onsubmit = e => {
  e.preventDefault();
  const clean = (id, d) => $(id).value.trim() || d;
  let a = clean("n1", "Player 1"), b = clean("n2", "Player 2");
  if (a.toLowerCase() === b.toLowerCase()) b += " 2";
  startLocal([a, b], +$("lbudget").value, $("ltimer").checked);
};
function startLocal(names, budget, timer) {
  local = { names, budget, timer, game: ENGINE.create({ names, budget }) };
  syncLocal(true); scrollTo(0, 0);
}
function syncLocal(newTurn) {
  store.set("sa-local10", local);
  if (newTurn) endsAt = local.timer && local.game.phase !== "done" ? performance.now() + 20000 : 0;
  room = { seats: local.names.map(name => ({ name, on: true })), you: local.game.turn, timer: local.timer, game: ENGINE.view(local.game), left: null, again: [] };
  draw();
}

function act(m, seat) {
  if (local) {
    const step = local.game.step, err = ENGINE.act(local.game, seat ?? local.game.turn, m);
    if (err) toast(err); else syncLocal(local.game.step !== step);
  } else tx({ t: "act", m, step: room.game.step });
}

/* ---------- drawing ---------- */
const money = n => "$" + n;
const how = e => e.amount > 0 ? "paid " + money(e.amount) : e.amount < 0 ? "got " + money(-e.amount) : "free";
const isFlex = e => CARDS[e.id].pos === "2B/SS";
const canSwitch = (e, p) => isFlex(e) && room.game.phase !== "done" && room.left == null && (local || room.you === p);

const sorted = t => [...t].sort((a, b) => ENGINE.SPOTS.indexOf(a.pos) - ENGINE.SPOTS.indexOf(b.pos));
const missing = t => ENGINE.SPOTS.filter(x => !t.some(e => e.pos === x));
function sideHTML(p) {
  const g = room.game, pl = g.players[p], live = g.turn === p && room.left == null;
  return `<section class="side ${live ? "turn" : ""}"><div class="hd"><span>${esc(pl.name)}${!local && room.you === p ? " (you)" : ""}</span><b>${money(pl.money)}</b></div>
    ${room.seats[p].on ? "" : '<div class="off">Disconnected</div>'}
    <div class="grid" aria-label="Positions filled">${ENGINE.SPOTS.map(x => { const n = pl.team.filter(e => e.pos === x).length; return `<span class="${n ? "on" : ""}" style="--c:${COLOR[x]}">${x}${["", "", "²", "³", "⁴"][n]}</span>`; }).join("")}</div></section>`;
}
function rosterHTML(p) {
  const pl = room.game.players[p];
  return `<section class="side"><div class="hd"><span>${esc(pl.name)}</span><span class="off">${pl.team.length} of 10</span></div>
    <ol class="slots">${sorted(pl.team).map(e => {
      const i = pl.team.indexOf(e), c = CARDS[e.id], pos = `class="pos" style="--c:${COLOR[c.pos]}"`;
      return `<li>${canSwitch(e, p) ? `<button ${pos} data-sw="${i}" data-p="${p}" aria-label="Switch ${esc(c.name)} to ${e.pos === "2B" ? "SS" : "2B"}">${e.pos}</button>` : `<span ${pos}>${e.pos}</span>`}<span>${c.year} ${esc(c.name.split(" ").slice(1).join(" "))}</span></li>`;
    }).join("") || '<li class="empty">Nobody yet</li>'}</ol></section>`;
}
function cardHTML(id, fresh) {
  const c = CARDS[id];
  return `<article class="card ${fresh ? "new" : ""}" style="--c:${COLOR[c.pos]}"><div class="r"><span class="yr">${c.year}</span><span class="p">${c.pos}</span></div>
    <h2 class="nm">${esc(c.name)}</h2><dl>${c.stats.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join("")}</dl></article>`;
}
function lastHTML(g) {
  const l = g.log.at(-1); if (!l) return "First player up";
  const w = esc(g.players[l.p].name), c = CARDS[l.id];
  return `${w} ${l.amount < 0 ? `took ${esc(c.name)} and ${money(-l.amount)}` : l.amount ? `got ${esc(c.name)} for ${money(l.amount)}` : `got ${esc(c.name)} for free`}`;
}
function actsHTML(g) {
  const t = g.players[g.turn], T = esc(t.name), other = esc(g.players[1 - g.turn].name), mine = local || room.you === g.turn, max = t.money;
  const Y = local ? T + ", you're" : "You're";
  const c = CARDS[g.card];
  if (room.left != null) return `<p class="say">${esc(room.seats[room.left].name)} left the game.</p>`;
  if (!mine) return `<p class="say">${{ open: `${T} is opening`, bid: `${other} bid ${money(g.price)}. ${T} is deciding`, pay: `${other} offers ${money(g.price)} to take him. ${T} is deciding`, pick: `${T} is picking 2B or SS` }[g.phase]}</p>`;
  if (g.phase === "pick") return `<p class="say">${local ? T + ", where" : "Where"} does ${esc(c.name)} play?</p><div class="acts row"><button class="go" data-pick="2B">2B</button><button class="go" data-pick="SS">SS</button></div>`;
  const step = `<div class="step"><button data-d="-1" aria-label="Less" ${amount <= g.price + 1 ? "disabled" : ""}>&minus;</button><b aria-live="polite">${money(amount)}</b><button data-d="1" aria-label="More" ${amount >= max ? "disabled" : ""}>+</button></div>`;
  if (g.phase === "open") return `<p class="say">${Y} opening. Want him or not?</p><div class="acts">${step}<div class="row"><button class="go" data-a="bid">Bid ${money(amount)} to get him</button><button data-a="pay">Pay ${money(amount)} to get rid of him</button></div></div>`;
  if (g.phase === "bid") return `<p class="say">${other} bid ${money(g.price)}. ${local ? T + ", your" : "Your"} move</p><div class="acts">${step}<div class="row"><button class="go" data-a="raise">Raise to ${money(amount)}</button><button data-a="pass">Pass</button></div></div>`;
  return `<p class="say">${other} will pay ${local ? T : "you"} ${money(g.price)} to take him</p><div class="acts">${step}<div class="row"><button class="go" data-a="take">Take him and ${money(g.price)}</button><button data-a="raise">Offer ${money(amount)} instead</button></div></div>`;
}
function endHTML(g) {
  const mini = e => { const c = CARDS[e.id]; return `<div class="mini" style="--c:${COLOR[c.pos]}"><div class="r"><span class="pos">${e.pos}</span><span>${c.year}</span></div><strong>${esc(c.name)}</strong><small>${c.stats.map(([k, v]) => v + " " + k).join(", ")}</small><small>${how(e)}</small></div>`; };
  const again = room.left != null ? `<p>${esc(room.seats[room.left].name)} left.</p>` : room.you == null ? "" : `<button class="go" id="again" ${room.again[room.you] ? "disabled" : ""}>${room.again[room.you] ? "Waiting for the other player" : room.again.some(Boolean) ? "They want a rematch. Play again" : "Play again"}</button>`;
  return `<div class="end"><h1>Who won?</h1><p>The teams are set. You two decide.</p><div class="sides">${g.players.map(p => `<section><div class="side"><div class="hd"><span>${esc(p.name)}</span><b>${money(p.money)}</b></div><div class="off">${missing(p.team).length ? "Missing " + missing(p.team).join(", ") : "Full lineup"}</div></div>${sorted(p.team).map(mini).join("")}</section>`).join("")}</div>
    <div class="acts" style="margin-top:16px">${again}</div></div>`;
}
const invite = () => location.origin + "/?join=" + room.code;
function draw() {
  const g = room.game, el = $("game");
  $("home").hidden = true; el.hidden = false; say("");
  if (!g) {
    el.innerHTML = `<div class="top"><span>${room.pub ? "Public" : "Private"} game, ${money(room.budget)} each${room.timer ? ", timer on" : ""}</span><button id="leave">Leave</button></div>
      <div class="wait"><h2>Waiting for the other player</h2><p class="big">${esc(room.code)}</p><div class="acts"><button class="go" id="share">Share invite link</button><p>${esc(invite())}</p></div></div>`;
    return;
  }
  if (seenStep !== g.step + ":" + g.idx + g.phase) { seenStep = g.step + ":" + g.idx + g.phase; amount = g.price + 1; }
  if (g.phase === "done") seenCard = "";
  const key = g.idx + ":" + g.card, fresh = key !== seenCard; if (g.phase !== "done") seenCard = key;
  const info = g.phase === "done" ? "Final teams" : `Player ${g.idx + 1} of 20`;
  const eyes = room.watching ? `, ${room.watching} watching` : "";
  el.innerHTML = `<div class="top"><span>${info}${room.code ? `, code ${esc(room.code)}` : ""}${eyes}</span><button id="leave">Leave</button></div>` +
    (g.phase === "done" ? endHTML(g) : `<div class="sides">${sideHTML(0)}${sideHTML(1)}</div><div class="stage"><p class="last">${lastHTML(g)}</p>${cardHTML(g.card, fresh)}
      ${endsAt ? '<div class="clock"><i id="bar"></i></div>' : ""}${actsHTML(g)}</div><div class="sides">${rosterHTML(0)}${rosterHTML(1)}</div>`);
  tickBar();
}
function tickBar() { const b = $("bar"); if (b) b.style.transform = `scaleX(${Math.max(0, Math.min(1, (endsAt - performance.now()) / 20000))})`; }
setInterval(() => {
  if (!endsAt) return;
  tickBar();
  if (local && performance.now() >= endsAt) { ENGINE.timeout(local.game); syncLocal(true); toast("Time ran out."); }
}, 200);

let leaving = 0;
$("game").onclick = async e => {
  const b = e.target.closest("button"); if (!b) return;
  const d = b.dataset;
  if (d.d) { amount += +d.d; const i = +d.d; draw(); $("game").querySelector(`[data-d="${i}"]`)?.focus({ preventScroll: true }); }
  else if (d.a) act({ type: d.a, amount });
  else if (d.pick) act({ type: "pick", pos: d.pick });
  else if (d.sw) { const p = +d.p, s = +d.sw; act({ type: "switch", slot: s, pos: room.game.players[p].team[s].pos === "2B" ? "SS" : "2B" }, p); }
  else if (b.id === "again") { if (local) startLocal(local.names, local.budget, local.timer); else tx({ t: "again" }); }
  else if (b.id === "share") {
    try { if (navigator.share) await navigator.share({ title: "Squad Auction", url: invite() }); else { await navigator.clipboard.writeText(invite()); toast("Link copied."); } }
    catch (x) { if (x.name !== "AbortError") toast("Copy the link shown below the button."); }
  }
  else if (b.id === "leave") {
    const playing = room.game && room.game.phase !== "done" && room.you != null && room.left == null;
    if (playing && Date.now() - leaving > 3000) { leaving = Date.now(); b.textContent = "Tap again to quit"; return; }
    if (!local) { store.set("sa-seat", null); if (ws?.readyState === 1) ws.send('{"t":"leave"}'); }
    goHome("");
  }
};

const code = ONLINE && new URLSearchParams(location.search).get("join");
const saved = store.get("sa-local10");
if (!code && saved?.game?.deck && saved.game.phase !== "done") { local = saved; syncLocal(true); }
if (ONLINE) {
  if (code) { $("code").value = code.slice(0, 5).toUpperCase(); history.replaceState(null, "", "/"); say(`Type your name and tap Join to play in game ${$("code").value}.`); }
  connect();
}
}
