const CHANNEL_NAME = 'portaltab-sync';
const BEAT_MS = 100;
const PEER_TIMEOUT_MS = 1500;
const EDGE_GAP = 40;
const MIN_OVERLAP = 20;
const RADIUS = 22;
const BOUNCE = 0.92;
const DRAG_PER_SEC = 0.35;
const MAX_SPEED = 3000;
const FLICK_WINDOW_MS = 80;
const TRAIL_MS = 250;

const id = crypto.randomUUID();
const born = Date.now();
const channel = new BroadcastChannel(CHANNEL_NAME);

const canvas = document.getElementById('stage');
const ctx = canvas.getContext('2d');
const portalEls = { l: document.getElementById('portalL'), r: document.getElementById('portalR') };
const widEl = document.getElementById('wid');
const linkEl = document.getElementById('link');
const stateEl = document.getElementById('state');
const spawnBtn = document.getElementById('spawn');

const peers = new Map();
const seenHandoffs = new Set();

let ball = null;
let ghost = null;
let ghostSent = false;
let drag = null;
let portals = { l: null, r: null };
let partnerId = null;
let lastBoundsKey = '';
let lastFrame = performance.now();
let raf = 0;
let beatTimer = 0;
let closed = false;

widEl.textContent = 'ID ' + id.slice(0, 4).toUpperCase();

function getBounds() {
  const chromeOffsetY = window.outerHeight - window.innerHeight;
  return {
    x: window.screenX,
    y: window.screenY + chromeOffsetY,
    w: window.innerWidth,
    h: window.innerHeight
  };
}

function send(message) {
  if (closed) return;
  channel.postMessage({ ...message, from: id });
}

function announce() {
  const b = getBounds();
  lastBoundsKey = b.x + ',' + b.y + ',' + b.w + ',' + b.h;
  send({ type: 'bounds', born, b });
}

function livePeers() {
  const now = performance.now();
  const list = [];
  for (const [peerId, peer] of peers) {
    if (now - peer.seen > PEER_TIMEOUT_MS) {
      peers.delete(peerId);
    } else {
      list.push({ id: peerId, born: peer.born, b: peer.b });
    }
  }
  return list;
}

function findPartner() {
  const group = [{ id, born }, ...livePeers()].sort((a, b) => a.born - b.born || (a.id < b.id ? -1 : 1));
  const index = group.findIndex((entry) => entry.id === id);
  if (index > 1) return null;
  const other = group[index === 0 ? 1 : 0];
  return other && other.b ? other : null;
}

function findPortals(partner, mine) {
  const none = { l: null, r: null };
  if (!partner) return none;
  const top = Math.max(mine.y, partner.b.y);
  const bottom = Math.min(mine.y + mine.h, partner.b.y + partner.b.h);
  if (bottom - top < MIN_OVERLAP) return none;
  const span = { top: top - mine.y, bottom: bottom - mine.y };
  if (Math.abs(partner.b.x - (mine.x + mine.w)) <= EDGE_GAP) return { l: null, r: span };
  if (Math.abs(partner.b.x + partner.b.w - mine.x) <= EDGE_GAP) return { l: span, r: null };
  return none;
}

function inSpan(span, y) {
  return span !== null && y >= span.top && y <= span.bottom;
}

function spawn() {
  const angle = Math.random() * Math.PI * 2;
  const speed = 500 + Math.random() * 300;
  ball = {
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
    vx: Math.cos(angle) * speed,
    vy: Math.sin(angle) * speed,
    r: RADIUS
  };
  ghost = null;
  drag = null;
  send({ type: 'clear' });
}

function handOff(side) {
  const mine = getBounds();
  send({
    type: 'handoff',
    to: partnerId,
    hid: crypto.randomUUID(),
    side,
    sy: mine.y + ball.y,
    vx: ball.vx,
    vy: ball.vy,
    r: ball.r
  });
  ball = null;
  ghostSent = false;
}

function receiveHandoff(m) {
  if (m.to !== id || seenHandoffs.has(m.hid)) return;
  seenHandoffs.add(m.hid);
  if (seenHandoffs.size > 50) seenHandoffs.delete(seenHandoffs.values().next().value);
  const mine = getBounds();
  const y = m.sy - mine.y;
  ball = {
    x: m.side === 'r' ? 0 : mine.w,
    y: Math.min(Math.max(y, m.r), mine.h - m.r),
    vx: m.vx,
    vy: m.vy,
    r: m.r
  };
  ghost = null;
  drag = null;
}

channel.onmessage = (event) => {
  const m = event.data;
  if (!m || m.from === id) return;
  if (m.type === 'bounds') {
    peers.set(m.from, { born: m.born, b: m.b, seen: performance.now() });
  } else if (m.type === 'bye') {
    peers.delete(m.from);
  } else if (m.type === 'ghost') {
    if (m.from === partnerId) ghost = m.off ? null : { sx: m.sx, sy: m.sy, r: m.r, seen: performance.now() };
  } else if (m.type === 'handoff') {
    receiveHandoff(m);
  } else if (m.type === 'clear') {
    ball = null;
    ghost = null;
    drag = null;
  }
};

function step(dt) {
  const b = ball;
  if (!b || drag) return;
  const w = window.innerWidth;
  const h = window.innerHeight;
  const damp = Math.exp(-DRAG_PER_SEC * dt);
  b.vx *= damp;
  b.vy *= damp;
  if (Math.hypot(b.vx, b.vy) < 6) {
    b.vx = 0;
    b.vy = 0;
  }
  b.x += b.vx * dt;
  b.y += b.vy * dt;

  if (b.y - b.r < 0) {
    b.y = b.r;
    if (b.vy < 0) b.vy = -b.vy * BOUNCE;
  } else if (b.y + b.r > h) {
    b.y = h - b.r;
    if (b.vy > 0) b.vy = -b.vy * BOUNCE;
  }

  const openRight = inSpan(portals.r, b.y);
  const openLeft = inSpan(portals.l, b.y);

  if (openRight && b.vx > 0 && b.x >= w) return handOff('r');
  if (openLeft && b.vx < 0 && b.x <= 0) return handOff('l');

  if (!openRight && b.x + b.r > w) {
    b.x = w - b.r;
    if (b.vx > 0) b.vx = -b.vx * BOUNCE;
  }
  if (!openLeft && b.x - b.r < 0) {
    b.x = b.r;
    if (b.vx < 0) b.vx = -b.vx * BOUNCE;
  }

  const straddling = (openRight && b.x + b.r > w) || (openLeft && b.x - b.r < 0);
  if (straddling) {
    const mine = getBounds();
    send({ type: 'ghost', sx: mine.x + b.x, sy: mine.y + b.y, r: b.r });
    ghostSent = true;
  } else if (ghostSent) {
    send({ type: 'ghost', off: true });
    ghostSent = false;
  }
}

function applyPortals() {
  for (const side of ['l', 'r']) {
    const el = portalEls[side];
    const span = portals[side];
    if (span) {
      el.style.top = span.top + 'px';
      el.style.height = span.bottom - span.top + 'px';
      el.classList.add('on');
    } else {
      el.classList.remove('on');
    }
  }
}

function applyHud() {
  const linked = partnerId !== null;
  linkEl.classList.toggle('on', linked);
  const text = linked ? 'LINKED' : 'SOLO';
  if (stateEl.textContent !== text) stateEl.textContent = text;
}

function resize() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  announce();
}

function disc(x, y, r) {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
}

function draw(now) {
  ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  ctx.fillStyle = '#fff';

  if (ghost && now - ghost.seen < 200) {
    const mine = getBounds();
    disc(ghost.sx - mine.x, ghost.sy - mine.y, ghost.r);
  }
  if (ball) disc(ball.x, ball.y, ball.r);

  if (drag && drag.trail.length > 1) {
    ctx.strokeStyle = '#e5191a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(drag.trail[0].x, drag.trail[0].y);
    for (let i = 1; i < drag.trail.length; i++) ctx.lineTo(drag.trail[i].x, drag.trail[i].y);
    ctx.stroke();
  }
}

function frame(now) {
  raf = requestAnimationFrame(frame);
  const dt = Math.min((now - lastFrame) / 1000, 0.05);
  lastFrame = now;

  const mine = getBounds();
  const key = mine.x + ',' + mine.y + ',' + mine.w + ',' + mine.h;
  if (key !== lastBoundsKey) announce();

  const partner = findPartner();
  partnerId = partner ? partner.id : null;
  if (!partner) ghost = null;
  portals = findPortals(partner, mine);

  step(dt);
  applyPortals();
  applyHud();
  draw(now);
}

function pointerInBall(e) {
  return ball && Math.hypot(e.clientX - ball.x, e.clientY - ball.y) <= ball.r + 12;
}

function trackDrag(now) {
  drag.trail.push({ t: now, x: ball.x, y: ball.y });
  while (drag.trail.length && now - drag.trail[0].t > TRAIL_MS) drag.trail.shift();
}

canvas.addEventListener('pointerdown', (e) => {
  if (!pointerInBall(e)) return;
  drag = { dx: ball.x - e.clientX, dy: ball.y - e.clientY, trail: [] };
  ball.vx = 0;
  ball.vy = 0;
  canvas.setPointerCapture(e.pointerId);
  canvas.style.cursor = 'grabbing';
  trackDrag(performance.now());
});

canvas.addEventListener('pointermove', (e) => {
  if (!drag) {
    canvas.style.cursor = pointerInBall(e) ? 'grab' : 'default';
    return;
  }
  ball.x = Math.min(Math.max(e.clientX + drag.dx, ball.r), window.innerWidth - ball.r);
  ball.y = Math.min(Math.max(e.clientY + drag.dy, ball.r), window.innerHeight - ball.r);
  trackDrag(performance.now());
});

function release() {
  if (!drag) return;
  const now = performance.now();
  const recent = drag.trail.filter((p) => now - p.t <= FLICK_WINDOW_MS);
  if (ball && recent.length > 1) {
    const first = recent[0];
    const last = recent[recent.length - 1];
    const span = (last.t - first.t) / 1000;
    if (span > 0.008) {
      let vx = (last.x - first.x) / span;
      let vy = (last.y - first.y) / span;
      const speed = Math.hypot(vx, vy);
      if (speed > MAX_SPEED) {
        vx *= MAX_SPEED / speed;
        vy *= MAX_SPEED / speed;
      }
      ball.vx = vx;
      ball.vy = vy;
    }
  }
  drag = null;
  canvas.style.cursor = 'default';
}

canvas.addEventListener('pointerup', release);
canvas.addEventListener('pointercancel', release);
canvas.addEventListener('lostpointercapture', release);

spawnBtn.addEventListener('click', () => {
  spawn();
  spawnBtn.blur();
});

window.addEventListener('keydown', (e) => {
  if (e.key.toLowerCase() !== 'r' || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
  spawn();
});

window.addEventListener('resize', resize);

function teardown() {
  if (closed) return;
  send({ type: 'bye' });
  closed = true;
  cancelAnimationFrame(raf);
  clearInterval(beatTimer);
  channel.close();
}

window.addEventListener('beforeunload', teardown);

resize();
beatTimer = setInterval(announce, BEAT_MS);
raf = requestAnimationFrame(frame);

setTimeout(() => {
  if (!ball && livePeers().length === 0) spawn();
}, 400);
