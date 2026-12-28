// Squad Auction rules. Used by the server (online) and the browser (same-phone play).
(function (root) {
const CARDS = typeof module !== "undefined" ? require("./cards.js") : root.CARDS;
const TEAM = 10, FLEX = "2B/SS";
const SPOTS = ["P", "C", "1B", "2B", "3B", "SS", "LF", "CF", "RF", "DH"];

function shuffle(a, rnd) {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}
// Every game has exactly 2 players for each of the 10 positions (2B/SS counts as two positions).
function drawDeck(rnd) {
  const left = {};
  for (const c of CARDS) left[c.pos] = c.pos === FLEX ? 4 : 2;
  return shuffle(shuffle(CARDS.map(c => c.id), rnd).filter(id => left[CARDS[id].pos]-- > 0), rnd);
}

function create({ names, budget, rnd = Math.random }) {
  const s = {
    phase: "open", idx: 0, deck: drawDeck(rnd), first: rnd() < 0.5 ? 0 : 1,
    turn: 0, price: 0, high: null, step: 0, budget, log: [],
    players: names.map(name => ({ name, money: budget, team: [] })),
  };
  startCard(s);
  return s;
}

function startCard(s) {
  s.price = 0; s.high = null;
  const [a, b] = s.players;
  if (a.team.length === TEAM && b.team.length === TEAM) { s.phase = "done"; return; }
  // One team is full: the other player gets the rest for free.
  if (a.team.length === TEAM) return award(s, 1, 0, "free");
  if (b.team.length === TEAM) return award(s, 0, 0, "free");
  let op = (s.first + s.idx) % 2;
  // A broke opener can't open, so the other player does. Both broke: it's free.
  if (s.players[op].money === 0) {
    if (s.players[1 - op].money === 0) return award(s, op, 0, "free");
    op = 1 - op;
  }
  s.phase = "open"; s.turn = op;
}

// amount: what the winner paid (negative = was paid to take the card)
function award(s, p, amount, how) {
  const id = s.deck[s.idx], card = CARDS[id];
  s.players[p].money -= amount;
  if (amount < 0) s.players[1 - p].money += amount;
  const entry = { id, amount, pos: card.pos };
  s.players[p].team.push(entry);
  s.log.push({ id, p, amount, how });
  if (card.pos === FLEX) {
    const t = s.players[p].team;
    entry.pos = t.some(x => x.pos === "2B") && !t.some(x => x.pos === "SS") ? "SS" : "2B";
    s.phase = "pick"; s.turn = p;
    return;
  }
  s.idx++;
  startCard(s);
}

function offer(s, p, kind, amount) {
  s.high = p; s.price = amount;
  const other = 1 - p;
  if (s.players[other].money <= amount) {       // the other player can't go higher
    if (kind === "bid") award(s, p, amount, "bid");
    else award(s, other, -amount, "pay");
    return;
  }
  s.phase = kind; s.turn = other;
}

// Returns an error message, or null if the move was made.
function act(s, p, m) {
  if (m.type === "switch") {
    const e = s.players[p].team[m.slot];
    if (s.phase === "done" || !e || CARDS[e.id].pos !== FLEX || !["2B", "SS"].includes(m.pos)) return "You can't switch that player.";
    e.pos = m.pos;
    return null;
  }
  if (s.phase === "done") return "The game is over.";
  if (s.turn !== p) return "It's not your turn.";
  const money = s.players[p].money, n = m.amount;
  const okAmount = Number.isInteger(n) && n > s.price && n <= money;
  if (s.phase === "open" && (m.type === "bid" || m.type === "pay")) {
    if (!okAmount) return "Pick an amount you can afford.";
    offer(s, p, m.type, n);
  } else if (m.type === "raise" && (s.phase === "bid" || s.phase === "pay")) {
    if (!okAmount) return "You have to go higher, and you need the money for it.";
    offer(s, p, s.phase, n);
  } else if (s.phase === "bid" && m.type === "pass") {
    award(s, s.high, s.price, "bid");
  } else if (s.phase === "pay" && m.type === "take") {
    award(s, p, -s.price, "pay");
  } else if (s.phase === "pick" && m.type === "pick" && ["2B", "SS"].includes(m.pos)) {
    s.players[p].team.at(-1).pos = m.pos;
    s.idx++;
    startCard(s);
  } else return "You can't do that right now.";
  s.step++;
  return null;
}

// What happens when the 20-second timer runs out.
function timeout(s) {
  const p = s.turn;
  const m = { open: { type: "bid", amount: 1 }, bid: { type: "pass" }, pay: { type: "take" } }[s.phase]
    || { type: "pick", pos: s.players[p].team.at(-1).pos };
  return act(s, p, m);
}

// What players may see. The upcoming cards are left out.
function view(s) {
  const { deck, first, ...v } = s;
  return { ...v, card: s.phase === "done" ? null : deck[s.idx] };
}

const api = { create, act, timeout, view, TEAM, FLEX, SPOTS };
if (typeof module !== "undefined") module.exports = api; else root.ENGINE = api;
})(typeof self !== "undefined" ? self : this);
