// Turkey Run: The Great Gobble Escape — fresh build from spec.
// Endless-runner chase: a turkey flees the farmer across farmyard, barn and
// kitchen to the 1500m forest gate. Verbs: jump, duck, dash, hide in hay.
// Farmer gap meter is the core tension: gap 0 = caught.
'use strict';

const W = 1280, H = 720, GROUND_Y = 600, TURKEY_X = 260;
const PX_PER_M = 12, GATE_M = 1500, MAX_GAP = 12, START_GAP = 10;
const JUMP_VY = 900, GRAVITY = 1800; // 1.0s arc, 225px apex
const DASH_CD = 3, DASH_TIME = 0.28, HIDE_CD = 4, HIDE_MAX = 1.2;
const STAGE_ENDS = [400, 900, 1500];
const $ = (id) => document.getElementById(id);

// --- seeded RNG (deterministic per seed) ---
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- WebAudio synth SFX only, no audio files ---
const AudioFX = {
  ctx: null, muted: false,
  ensure() {
    if (!this.ctx) { try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { this.ctx = null; } }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone(freq, dur, type, vol, slide) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime, o = this.ctx.createOscillator(), g = this.ctx.createGain();
    o.type = type || 'square'; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, slide), t + dur);
    g.gain.setValueAtTime(vol || 0.08, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.ctx.destination); o.start(t); o.stop(t + dur + 0.02);
  },
  noise(dur, vol) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime, len = Math.floor(this.ctx.sampleRate * dur);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const s = this.ctx.createBufferSource(), g = this.ctx.createGain();
    s.buffer = buf; g.gain.setValueAtTime(vol || 0.15, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(g); g.connect(this.ctx.destination); s.start(t);
  },
  jump() { this.tone(280, 0.16, 'square', 0.07, 620); },
  land() { this.tone(140, 0.08, 'triangle', 0.06, 90); },
  pickup() { this.tone(660, 0.07, 'sine', 0.09); setTimeout(() => this.tone(990, 0.09, 'sine', 0.09), 60); },
  nearMiss() { this.tone(1200, 0.08, 'sine', 0.06, 1600); },
  hit() { this.noise(0.18, 0.2); this.tone(160, 0.25, 'sawtooth', 0.12, 60); },
  dash() { this.noise(0.14, 0.1); this.tone(500, 0.12, 'sawtooth', 0.05, 180); },
  hide() { this.tone(220, 0.12, 'triangle', 0.07, 140); },
  click() { this.tone(520, 0.05, 'square', 0.06); },
  escape() { const n = [523, 659, 784, 1047]; n.forEach((f, i) => setTimeout(() => this.tone(f, 0.22, 'triangle', 0.1), i * 130)); },
  caught() { const n = [392, 330, 262, 196]; n.forEach((f, i) => setTimeout(() => this.tone(f, 0.25, 'sawtooth', 0.08), i * 150)); },
};

// --- stage palettes: own dusk palette + landmarks per stage ---
const STAGES = [
  { name: 'FARMYARD', sky: ['#3a1c5e', '#7a2d6d', '#c65a3c', '#f2a541'], sun: '#ffd76a', hillFar: '#5a2d5e', hillNear: '#3f6b3a', ground: '#8a6a2f', groundTop: '#c9a13b', grass: '#7fae4e', accent: '#e8e0c8' },
  { name: 'BARN', sky: ['#241040', '#5a1f4d', '#93383e', '#d97b3f'], sun: '#ffb347', hillFar: '#3d1f4d', hillNear: '#4d3a24', ground: '#6e4f28', groundTop: '#a87c3a', grass: '#c2a15a', accent: '#d8c9a3' },
  { name: 'KITCHEN', sky: ['#1d0b26', '#471631', '#7c2f2a', '#b85c33'], sun: '#ffe9a8', hillFar: '#33142e', hillNear: '#3a2418', ground: '#5c3a22', groundTop: '#96683c', grass: '#b98a4e', accent: '#e8d5b0' },
];
const STAGE_M = [0, 400, 900, 1500];

function stageAt(m) { return m < 400 ? 0 : m < 900 ? 1 : 2; }
function stageProg(m) {
  const s = stageAt(m), a = STAGE_M[s], b = STAGE_M[s + 1];
  return Math.min(1, Math.max(0, (m - a) / (b - a)));
}
// Difficulty sawtooth: speed + density rise inside a stage, ease at its start.
function speedPx(s, prog) { return 460 + s * 30 + prog * 110; }
function spawnGap(s, prog, rnd) {
  // px gap between consecutive spawns must exceed the 1s jump travel plus a
  // solid's width, or the turkey lands inside the next solid after jumping
  // one — so the time gap has a floor of 1s + 150px worth of travel
  return Math.max((1.15 - s * 0.1 - prog * 0.35) * (0.85 + rnd() * 0.3), 1 + 150 / speedPx(s, prog));
}

let uid = 1;
function newState(seed) {
  return {
    seed, rnd: mulberry32(seed), mode: 'title', paused: false,
    t: 0, tick: 0, distPx: 0, distM: 0, score: 0, lives: 3,
    gap: START_GAP, speed: 360, trauma: 0, hitStop: 0,
    turkey: { x: TURKEY_X, feet: GROUND_Y, vy: 0, air: false, duck: false, dashT: 0, dashCd: 0, hideT: 0, hideCd: 0, hidden: false, squash: 0, stretch: 0, legT: 0, invuln: 0, phased: new Set() },
    solids: [], corns: [], hays: [], knives: [], parts: [], lands: [],
    spawnT: 0.6, hayT: 5, knifeT: 4, cornT: 1.2, landT: 0, pairCd: 0, lastSolidX: -999,
    breather: 0, best: 0, msg: '', msgT: 0, flash: 0,
    stats: { dodges: 0, nearMiss: 0, hayDodge: 0, corn: 0, hits: 0 },
    autopilot: false, fast: false, shot: null,
  };
}
let S = newState(1);

function stage() { return stageAt(S.distM); }
function gapLabel() { return S.gap > 6 ? 'SAFE' : S.gap > 3 ? 'CLOSING IN' : 'RUN!'; }
function gapColor() { return S.gap > 6 ? '#7ddb5a' : S.gap > 3 ? '#ffb347' : '#ff5a4e'; }

// --- spawning: paired 25%, beams keep 280px, max 6 solids on screen ---
const SOLID_DEFS = {
  fence: { w: 46, h: 78, lane: 'ground' },
  pot: { w: 54, h: 52, lane: 'ground' },
  beam: { w: 110, h: 40, yTop: GROUND_Y - 100, lane: 'air' },
  oven: { w: 64, h: 88, lane: 'ground' },
  arc: { w: 100, h: 150, lane: 'air' },
};
function solidsOnScreen() { return S.solids.filter((o) => o.x > -160 && o.x < 1400).length; }
function spawnSolid(kind, x) {
  const d = SOLID_DEFS[kind];
  const o = { id: uid++, kind, x, w: d.w, h: d.h, lane: d.lane, passed: false, clean: false, minGap: 999, hit: false };
  if (kind === 'beam') { o.y = d.yTop; }
  else if (kind === 'oven') { o.y = GROUND_Y - d.h; o.prime = 0; o.jet = 0; o.cool = 0; }
  else if (kind === 'arc') { o.y = GROUND_Y - d.h; o.phase = S.rnd() * 6.28; }
  else { o.y = GROUND_Y - d.h; }
  S.solids.push(o); return o;
}
function pickKind() {
  const r = S.rnd(), s = stage();
  if (r < 0.24) return 'fence';
  if (r < 0.42) return 'pot';
  if (r < 0.58) return 'beam';
  if (r < 0.74) return 'oven';
  if (r < 0.86) return 'arc';
  return s === 2 ? 'oven' : 'fence';
}
function trySpawn() {
  if (S.breather > 0 || solidsOnScreen() >= 6) return;
  const kind = pickKind();
  const x = W + 60;
  if (kind === 'beam' && S.solids.some((o) => Math.abs(o.x - x) < 280)) return; // beams keep 280px clear
  spawnSolid(kind, x);
  if (kind !== 'beam' && S.pairCd <= 0 && S.rnd() < 0.7) { // paired pattern: second solid 160-220px behind, opposite lane
    // (a beam never pairs: its 280px clearance exceeds the pair offset)
    // pair pacing: at least 3.0s between pairs, so the 3s dash is ready for each
    const k2 = pickKind();
    const firstLane = SOLID_DEFS[kind].lane, secondLane = SOLID_DEFS[k2].lane;
    if (firstLane !== secondLane) {
      const off = 160 + S.rnd() * 60;
      if (!(k2 === 'beam' && off < 280)) { spawnSolid(k2, x + off); S.pairCd = 3.0; }
    }
  }
}
function spawnCorn() {
  const x = W + 60, r = S.rnd();
  if (r < 0.45) { for (let i = 0; i < 4; i++) S.corns.push({ x: x + i * 46, y: GROUND_Y - 30, got: false }); }
  else { for (let i = 0; i < 5; i++) S.corns.push({ x: x + i * 52, y: GROUND_Y - 190 + Math.abs(i - 2) * 42, got: false }); }
}
function spawnHay() { S.hays.push({ x: W + 80, y: GROUND_Y - 62, w: 84, h: 62, used: false }); }
function spawnKnife() {
  const tx = TURKEY_X + 700 + S.rnd() * 140;
  S.knives.push({ x: tx, y: -40, target: tx, fall: 0, fallDur: 0.65, stuck: 0, gone: false });
}
function spawnLandmark() {
  const s = stage(), r = S.rnd();
  const kinds = s === 0 ? ['barn', 'windmill', 'tree', 'fencepost'] : s === 1 ? ['haybale', 'barnwall', 'lantern', 'tree'] : ['table', 'hangpot', 'window', 'ovenstack'];
  S.lands.push({ kind: kinds[Math.floor(r * kinds.length)], x: W + 40, s });
}

// --- particles: fixed pool, no allocation in step ---
function burst(x, y, n, cols, spd, up) {
  for (let i = 0; i < n; i++) {
    if (S.parts.length >= 120) return;
    const a = S.rnd() * 6.283, v = (spd || 120) * (0.4 + S.rnd() * 0.8);
    S.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - (up || 60), life: 0.5 + S.rnd() * 0.5, t: 0, c: cols[Math.floor(S.rnd() * cols.length)], sz: 2 + Math.floor(S.rnd() * 3) });
  }
}
function addTrauma(v) { S.trauma = Math.min(1, S.trauma + v); }

// --- verbs ---
function actLog(a) {
  const l = (S.stats.actLog = S.stats.actLog || []);
  l.push(a + '@' + Math.floor(S.distM) + 'm');
  if (l.length > 40) l.shift();
}
function doJump() {
  const k = S.turkey;
  if (S.mode !== 'play' || k.air || k.hidden) return false;
  k.air = true; k.vy = -JUMP_VY; k.duck = false; k.stretch = 0.14;
  actLog('jump');
  AudioFX.ensure(); AudioFX.jump();
  return true;
}
function doDash() {
  const k = S.turkey;
  if (S.mode !== 'play' || k.dashCd > 0 || S.gap <= 1.5) return false;
  k.dashT = DASH_TIME; k.dashCd = DASH_CD; S.gap = Math.max(0.5, S.gap - 1);
  (S.stats.dashLog = S.stats.dashLog || []).push('dash@' + Math.floor(S.distM) + 'm');
  actLog('dash');
  k.phased.clear(); AudioFX.dash(); burst(k.x + 30, k.feet - 30, 8, ['#ffe9a8', '#fff'], 160, 0);
  return true;
}
function doHide() {
  const k = S.turkey;
  if (S.mode !== 'play' || k.hideCd > 0 || k.air) return false;
  const hay = S.hays.find((h) => Math.abs(h.x - k.x) < 150 && !h.used);
  if (!hay) return false;
  k.hidden = true; k.hideT = HIDE_MAX; hay.used = true;
  AudioFX.hide(); return true;
}
function startGame() {
  const ap = S.autopilot, f = S.fast, seed = S.seed, best = S.best;
  S = newState(seed); S.mode = 'play'; S.autopilot = ap; S.fast = f; S.best = best;
  AudioFX.ensure(); AudioFX.click();
}
function endGame(escaped) {
  S.mode = escaped ? 'escaped' : 'caught'; S.endT = S.t;
  S.best = Math.max(S.best, Math.floor(S.distM));
  if (escaped) { AudioFX.escape(); burst(640, 300, 60, ['#ffd76a', '#ff5a4e', '#7ddb5a', '#fff'], 220, 120); }
  else AudioFX.caught();
}
function hurt(fromX, force) {
  const k = S.turkey;
  if (k.hidden) return;
  if (k.invuln > 0) return;
  if (k.dashT > 0 && !force) return; // dash phases exactly one solid; a second one still hurts
  S.lives--; S.stats.hits++; S.gap = Math.max(0, S.gap - 1);
  k.invuln = 1.2; S.breather = 1.5; S.hitStop = 0.06; S.flash = 0.18;
  addTrauma(0.7); AudioFX.hit();
  burst(k.x + 32, k.feet - 40, 16, ['#fff', '#c98a4b', '#8a5a2a'], 200, 140);
  if (S.lives <= 0 || S.gap <= 0) endGame(false);
}

// --- simulation step (fixed 1/60s) ---
function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}
function turkeyRect() {
  const k = S.turkey, h = k.duck && !k.air ? 36 : 72;
  return { x: TURKEY_X + 6, y: k.feet - h, w: 52, h };
}
function logHit(o, how) {
  (S.stats.hitLog = S.stats.hitLog || []).push(how + ':' + o.kind + '@' + Math.floor(S.distM) + 'm air=' + (S.turkey.air ? 1 : 0) + ' duck=' + (S.turkey.duck ? 1 : 0));
}
function step(dt) {
  S.t += dt; S.tick++;
  const k = S.turkey;
  if (S.hitStop > 0) { S.hitStop -= dt; return; } // 60ms hit-stop freezes the world
  if (S.mode !== 'play' || S.paused) return;
  const s = stage(), prog = stageProg(S.distM);
  S.speed = speedPx(s, prog);
  if (S.msgT > 0) S.msgT -= dt;
  const dashing = k.dashT > 0;
  const scroll = S.speed + (dashing ? 260 : 0);

  // distance freezes while hidden; the farmer keeps closing at half rate
  if (!k.hidden) { S.distPx += scroll * dt; S.distM = S.distPx / PX_PER_M; }
  const closeRate = (0.7 + 0.25 * s) * (k.hidden ? 0.5 : 1);
  S.gap = Math.max(0, S.gap - closeRate * dt);
  if (S.gap <= 0) { endGame(false); return; }
  if (S.distM >= GATE_M) { S.distM = GATE_M; endGame(true); return; }

  // timers
  if (k.dashT > 0) k.dashT -= dt;
  if (k.dashCd > 0) k.dashCd -= dt;
  if (k.hideCd > 0) k.hideCd -= dt;
  if (k.invuln > 0) k.invuln -= dt;
  if (S.breather > 0) S.breather -= dt;
  if (S.flash > 0) S.flash -= dt;
  if (k.squash > 0) k.squash -= dt;
  if (k.stretch > 0) k.stretch -= dt;
  if (k.hidden) {
    k.hideT -= dt;
    if (k.hideT <= 0 || !keys.h) { k.hidden = false; k.hideCd = HIDE_CD; keys.h = false; }
  }
  S.trauma = Math.max(0, S.trauma - dt * 1.4);

  // jump physics: 1.0s arc, 225px apex
  if (k.air) {
    k.vy += GRAVITY * dt; k.feet += k.vy * dt;
    if (k.feet >= GROUND_Y) { k.feet = GROUND_Y; k.air = false; k.vy = 0; k.squash = 0.12; AudioFX.land(); burst(k.x + 32, GROUND_Y, 5, ['#c9a13b', '#8a6a2f'], 90, 20); }
  }
  // duck applies once grounded (so landing under a beam ducks in the same frame)
  k.duck = !!keys.duck && !k.air && !k.hidden;
  if (!k.air && !k.hidden) k.legT += dt * (S.speed / 60);

  // spawns (breather suppresses spawns only, never the farmer)
  S.spawnT -= dt;
  if (S.spawnT <= 0) { trySpawn(); S.spawnT = spawnGap(s, prog, S.rnd); }
  if (S.pairCd > 0) S.pairCd -= dt;
  S.cornT -= dt; if (S.cornT <= 0) { spawnCorn(); S.cornT = 2.2 + S.rnd() * 2.4; }
  S.hayT -= dt; if (S.hayT <= 0) { spawnHay(); S.hayT = 5 + S.rnd() * 3; }
  S.knifeT -= dt; if (S.knifeT <= 0) { spawnKnife(); S.knifeT = 4 + S.rnd() * 4; }
  S.landT -= dt; if (S.landT <= 0) { spawnLandmark(); S.landT = 1.6 + S.rnd(); }

  // move world
  const move = (o) => { o.x -= scroll * dt; };
  S.solids.forEach(move); S.corns.forEach(move); S.hays.forEach(move); S.lands.forEach((o) => { o.x -= scroll * 0.45 * dt; });
  S.solids = S.solids.filter((o) => o.x + o.w > -200);
  S.corns = S.corns.filter((o) => o.x > -60 && !o.got);
  S.hays = S.hays.filter((o) => o.x + o.w > -160);
  S.lands = S.lands.filter((o) => o.x > -320);

  // ovens: 0.4s priming glow, then a flame jet
  for (const o of S.solids) {
    if (o.kind !== 'oven') continue;
    const d = o.x - (TURKEY_X + 64);
    if (o.cool > 0) o.cool -= dt;
    else if (o.jet > 0) { o.jet -= dt; if (o.jet <= 0) o.cool = 1.2; }
    else if (o.prime > 0) { o.prime -= dt; if (o.prime <= 0) o.jet = 0.7; }
    else if (d < 260 && d > -80) o.prime = 0.4;
  }
  // falling knives: marker, fall, stick 1.0s as a solid, fade
  for (const kn of S.knives) {
    if (kn.stuck <= 0) { kn.x -= scroll * dt; kn.target -= scroll * dt; } // marker rides the scrolling ground
    if (kn.stuck > 0) { kn.stuck -= dt; if (kn.stuck <= 0) kn.gone = true; continue; }
    if (kn.fall < kn.fallDur) { kn.fall += dt; kn.y = -40 + (GROUND_Y - 40) * Math.min(1, kn.fall / kn.fallDur); }
    else {
      kn.stuck = 1.0;
      const o = { id: uid++, kind: 'knife', x: kn.target - 13, y: GROUND_Y - 64, w: 26, h: 64, lane: 'ground', passed: false, clean: false, minGap: 999, hit: false };
      S.solids.push(o);
    }
  }
  S.knives = S.knives.filter((kn) => !kn.gone);

  // collisions
  const tr = turkeyRect();
  for (const o of S.solids) {
    if (o.passed) continue;
    const ox = o.x, oy = o.y, ow = o.w, oh = o.h;
    const hOverlap = tr.x < ox + ow && tr.x + tr.w > ox;
    if (hOverlap && !k.hidden) {
      // track clean-dodge quality + near-miss gap while overlapping
      if (k.air || k.duck || dashing) o.clean = true;
      const vGap = k.feet < oy ? oy - k.feet : (o.kind === 'beam' ? tr.y - (oy + oh) : 999);
      if (vGap >= 0 && vGap < o.minGap) o.minGap = vGap;
      if (o.phased) { /* already dashed through: no hit */ }
      else if (dashing) {
        if (k.phased.size >= 1) { hurt(ox, true); logHit(o, 'dash-second'); }
        else { k.phased.add(o.id); o.phased = true; o.clean = true; }
      } else if (rectsOverlap(tr.x, tr.y, tr.w, tr.h, ox, oy, ow, oh)) {
        hurt(ox, false); o.hit = true; logHit(o, 'hit');
      }
    }
    // oven flame jet: burns a turkey low over the oven (landing on it)
    if (o.kind === 'oven' && o.jet > 0 && !k.hidden) {
      const jx = o.x - 3, jw = 70;
      if (tr.x + tr.w > jx && tr.x < jx + jw && k.feet > 500 && !o.phased) { hurt(ox, false); logHit(o, 'jet'); }
    }
    // passed the solid: gap recovery
    if (!o.passed && ox + ow < TURKEY_X) {
      o.passed = true;
      if (k.hidden && !o.hayCounted) { o.hayCounted = true; S.score += 12; S.stats.hayDodge++; S.msg = 'HAY DODGE +12'; S.msgT = 1; AudioFX.nearMiss(); }
      S.gap = Math.min(MAX_GAP, S.gap + (o.clean ? 2.0 : 1.5));
      if (o.clean) { S.score += 10; S.stats.dodges++; }
      if (o.minGap < 45 && !o.hit) { S.score += 12; S.stats.nearMiss++; S.msg = 'NEAR MISS +12'; S.msgT = 1; AudioFX.nearMiss(); burst(k.x + 40, k.feet - 50, 6, ['#ffd76a', '#fff'], 120, 40); }
    }
  }
  // corn pickups: +6 score, +0.4 gap
  for (const c of S.corns) {
    if (!c.got && Math.abs(c.x - (TURKEY_X + 32)) < 34 && Math.abs(c.y - (S.turkey.feet - 36)) < 44) {
      c.got = true; S.score += 6; S.stats.corn++; S.gap = Math.min(MAX_GAP, S.gap + 0.4);
      AudioFX.pickup(); burst(c.x, c.y, 5, ['#ffd76a', '#fff2b0'], 90, 60);
    }
  }
  // score = distance + bonuses
  S.score = Math.floor(S.distM) + S.stats.corn * 6 + S.stats.nearMiss * 12 + S.stats.hayDodge * 12 + S.stats.dodges * 10;

  // particles
  for (const p of S.parts) { p.t += dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 260 * dt; }
  S.parts = S.parts.filter((p) => p.t < p.life);
  if (!k.air && !k.hidden && S.tick % 9 === 0) S.parts.push({ x: k.x + 8, y: GROUND_Y - 2, vx: -60 - S.rnd() * 40, vy: -30 - S.rnd() * 30, life: 0.4, t: 0, c: '#c9a13b', sz: 2 });
}

// --- rendering: flat-color pixel art, integer pixels, parallax ---
const cv = $('game'), ctx = cv.getContext('2d');
function px(x, y, w, h, c) { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); }
function disc(cx, cy, r, c) { // pixel disc, no arc()
  for (let dy = -r; dy <= r; dy++) { const w = Math.floor(Math.sqrt(r * r - dy * dy)); px(cx - w, cy + dy, w * 2 + 1, 1, c); }
}
function drawBackground() {
  const p = STAGES[stage()], t = S.t;
  px(0, 0, W, 240, p.sky[0]); px(0, 240, W, 160, p.sky[1]); px(0, 400, W, 120, p.sky[2]); px(0, 520, W, 80, p.sky[3]);
  // sun: low dusk sun with halo rings
  const sx = 1050, sy = 190 + Math.sin(t * 0.1) * 4;
  disc(sx, sy, 66, p.sky[1]); disc(sx, sy, 52, p.sun); disc(sx, sy, 38, '#fff2b0');
  px(sx - 4, sy - 52, 8, 104, p.sun); px(sx - 52, sy - 4, 104, 8, p.sun);
  // far hills (parallax 0.2) + near hills (0.45)
  const off1 = (S.distPx * 0.2) % 640, off2 = (S.distPx * 0.45) % 480;
  for (let i = -1; i < 3; i++) {
    const hx = i * 640 - off1;
    px(hx, 470, 640, 130, p.hillFar);
    disc(hx + 120, 470, 90, p.hillFar); disc(hx + 420, 470, 120, p.hillFar);
  }
  for (let i = -1; i < 4; i++) {
    const hx = i * 480 - off2;
    px(hx, 520, 480, 80, p.hillNear);
    disc(hx + 90, 520, 70, p.hillNear); disc(hx + 330, 520, 95, p.hillNear);
  }
  // landmarks (parallax layer)
  for (const L of S.lands) drawLandmark(L, p);
  // ground
  px(0, GROUND_Y, W, H - GROUND_Y, p.ground);
  px(0, GROUND_Y, W, 8, p.groundTop);
  const goff = S.distPx % 48;
  for (let x = -goff; x < W; x += 48) { px(x, GROUND_Y + 26, 26, 4, p.grass); px(x + 14, GROUND_Y + 58, 18, 4, p.groundTop); }
}
function drawLandmark(L, p) {
  const x = L.x, g = GROUND_Y;
  if (L.kind === 'barn') { px(x, g - 150, 150, 150, '#7c2f2a'); px(x - 8, g - 172, 166, 22, '#5c1f1c'); px(x + 58, g - 96, 34, 96, '#3a1414'); px(x + 66, g - 88, 18, 18, '#ffd76a'); }
  else if (L.kind === 'windmill') { px(x + 20, g - 190, 16, 190, '#8a6a2f'); px(x - 30, g - 250, 116, 10, '#c9a13b'); px(x + 18, g - 300, 10, 116, '#c9a13b'); disc(x + 28, g - 195, 10, '#e8e0c8'); }
  else if (L.kind === 'tree') { px(x + 14, g - 110, 14, 110, '#5c3a22'); disc(x + 21, g - 140, 46, '#3f6b3a'); disc(x - 8, g - 110, 28, '#4d7d42'); }
  else if (L.kind === 'fencepost') { for (let i = 0; i < 3; i++) px(x + i * 44, g - 44, 8, 44, '#6e4f28'); px(x, g - 40, 96, 6, '#8a6a2f'); }
  else if (L.kind === 'haybale') { disc(x + 40, g - 22, 34, '#c9a13b'); px(x + 8, g - 40, 64, 8, '#e8d5a0'); }
  else if (L.kind === 'barnwall') { px(x, g - 200, 200, 200, '#4d2a1c'); px(x + 20, g - 160, 160, 8, '#6e4f28'); px(x + 20, g - 90, 160, 8, '#6e4f28'); }
  else if (L.kind === 'lantern') { px(x + 18, g - 120, 6, 120, '#3a2418'); disc(x + 21, g - 132, 14, '#ffb347'); px(x + 13, g - 140, 16, 8, '#2a1810'); }
  else if (L.kind === 'table') { px(x, g - 90, 180, 16, '#6e4f28'); px(x + 12, g - 74, 12, 74, '#4d2a1c'); px(x + 156, g - 74, 12, 74, '#4d2a1c'); px(x + 70, g - 130, 40, 40, '#7c2f2a'); }
  else if (L.kind === 'hangpot') { px(x + 60, g - 200, 6, 90, '#2a1810'); px(x + 30, g - 110, 66, 44, '#3a3a3a'); px(x + 24, g - 118, 78, 10, '#555'); }
  else if (L.kind === 'window') { px(x, g - 190, 110, 130, '#7c5a3a'); px(x + 12, g - 178, 86, 106, '#ffd76a'); px(x + 50, g - 178, 8, 106, '#7c5a3a'); px(x + 12, g - 130, 86, 8, '#7c5a3a'); }
  else if (L.kind === 'ovenstack') { px(x, g - 120, 90, 120, '#5c2a20'); px(x + 10, g - 140, 70, 20, '#3a1a14'); px(x + 30, g - 100, 30, 16, '#ff7a2a'); }
}
function drawHaystacks() {
  for (const h of S.hays) {
    px(h.x, h.y + 18, h.w, h.h - 18, '#c9a13b');
    disc(h.x + h.w / 2, h.y + 18, 40, '#d8b45a');
    px(h.x + 12, h.y + 26, h.w - 24, 5, '#e8d5a0'); px(h.x + 20, h.y + 40, h.w - 40, 5, '#a87c3a');
    if (!h.used) { px(h.x + h.w / 2 - 16, h.y - 14, 32, 12, '#fff2b0'); }
  }
}
function drawCorn() {
  for (const c of S.corns) {
    if (c.got) continue;
    const bob = Math.sin(S.t * 3 + c.x * 0.05) * 2;
    px(c.x - 2, c.y - 12 + bob, 4, 24, '#7fae4e');
    px(c.x - 8, c.y - 14 + bob, 16, 22, '#ffd76a'); px(c.x - 8, c.y - 14 + bob, 16, 5, '#f2a541');
    px(c.x - 5, c.y - 8 + bob, 3, 3, '#e8a83a'); px(c.x + 2, c.y - 2 + bob, 3, 3, '#e8a83a');
  }
}
function drawSolids() {
  for (const o of S.solids) {
    if (o.kind === 'fence') {
      px(o.x, o.y, o.w, o.h, '#8a6a2f'); px(o.x - 4, o.y, o.w + 8, 8, '#6e4f28');
      for (let i = 0; i < 3; i++) px(o.x + 6 + i * 14, o.y + 12, 4, o.h - 12, '#6e4f28');
      px(o.x, o.y + 30, o.w, 6, '#a87c3a');
    } else if (o.kind === 'pot') {
      px(o.x, o.y, o.w, o.h, '#3a3a3a'); px(o.x - 4, o.y, o.w + 8, 10, '#555');
      px(o.x + 8, o.y + 18, o.w - 16, 8, '#777'); disc(o.x + o.w / 2, o.y - 6, 12, '#c9c9c9');
    } else if (o.kind === 'beam') {
      px(o.x, o.y, o.w, o.h, '#6e4f28'); px(o.x, o.y, o.w, 8, '#8a6a2f');
      px(o.x + 8, o.y + o.h, 6, GROUND_Y - (o.y + o.h), '#4d2a1c'); px(o.x + o.w - 14, o.y + o.h, 6, GROUND_Y - (o.y + o.h), '#4d2a1c');
      px(o.x + 20, o.y + 12, 14, 14, '#ffd76a');
    } else if (o.kind === 'oven') {
      if (o.prime > 0 && Math.floor(S.t * 12) % 2 === 0) { px(o.x - 6, o.y - 14, o.w + 12, 14, '#ff7a2a'); }
      px(o.x, o.y, o.w, o.h, '#5c2a20'); px(o.x + 6, o.y + 8, o.w - 12, 12, '#3a1a14');
      px(o.x + 12, o.y + 34, o.w - 24, 30, '#1d0b08'); px(o.x + 20, o.y + 42, 24, 14, '#ff7a2a');
      if (o.jet > 0) {
        const jx = o.x - 3;
        px(jx + 10, GROUND_Y - 190, 16, 102, '#ff7a2a'); px(jx + 26, GROUND_Y - 210, 18, 122, '#ffb347'); px(jx + 44, GROUND_Y - 170, 14, 82, '#ff5a2a');
        px(jx + 30, GROUND_Y - 220, 10, 16, '#fff2b0');
      }
    } else if (o.kind === 'arc') {
      const sw = Math.sin(S.t * 4 + o.phase) * 0.9;
      px(o.x + o.w / 2 - 6, GROUND_Y - 150, 12, 150, '#4d2a1c');
      const tipX = o.x + o.w / 2 + Math.sin(sw) * 62, tipY = GROUND_Y - 150 + Math.cos(sw) * 62;
      px(o.x + o.w / 2 - 4, GROUND_Y - 150, 8, 8, '#888');
      ctx.strokeStyle = '#d8d8d8'; ctx.lineWidth = 6; ctx.beginPath();
      ctx.moveTo(o.x + o.w / 2, GROUND_Y - 150); ctx.lineTo(tipX, tipY); ctx.stroke();
      px(tipX - 12, tipY - 4, 24, 8, '#ff5a4e');
    } else if (o.kind === 'knife') {
      px(o.x + 8, o.y, 10, o.h, '#c9c9c9'); px(o.x + 2, o.y, 22, 12, '#888');
      px(o.x, o.y + o.h - 8, o.w, 8, '#6e4f28');
    }
    if (o.phased) px(o.x, o.y - 16, o.w, 4, '#7ddb5a');
  }
  for (const kn of S.knives) {
    if (kn.stuck > 0) continue;
    // landing marker + falling blade
    const blink = Math.floor(S.t * 8) % 2 === 0;
    if (blink) { px(kn.target - 20, GROUND_Y - 6, 40, 6, '#ff5a4e'); px(kn.target - 3, GROUND_Y - 16, 6, 16, '#ff5a4e'); }
    px(kn.x - 4, kn.y - 30, 8, 34, '#c9c9c9'); px(kn.x - 10, kn.y - 38, 20, 10, '#888');
  }
}

function drawTurkey() {
  const k = S.turkey, x = k.x, feet = k.feet;
  if (k.invuln > 0 && Math.floor(S.t * 12) % 2 === 0 && S.mode === 'play') return; // blink while invulnerable
  if (k.hidden) { // tucked in hay: only eyes + beak peek out
    px(x + 6, feet - 58, 56, 58, '#c9a13b'); disc(x + 34, feet - 58, 30, '#d8b45a');
    px(x + 26, feet - 66, 5, 5, '#1a0f2e'); px(x + 40, feet - 66, 5, 5, '#1a0f2e');
    px(x + 48, feet - 62, 10, 5, '#f2a541');
    return;
  }
  const sq = k.squash > 0 ? 0.85 : k.stretch > 0 ? 1.12 : 1;
  const bodyH = Math.round(44 * sq);
  const bw = k.squash > 0 ? 58 : k.stretch > 0 ? 48 : 52;
  const top = feet - bodyH - 8;
  const swing = k.air ? 0 : Math.sin(k.legT * 10) * 8;
  // legs
  if (k.air) { px(x + 16, feet - 14, 6, 14, '#d97b3f'); px(x + 30, feet - 10, 6, 10, '#c96a2e'); }
  else { px(x + 14 + Math.round(swing), feet - 16, 6, 16, '#d97b3f'); px(x + 32 - Math.round(swing), feet - 16, 6, 16, '#c96a2e'); }
  // tail feathers (fan at the back)
  px(x - 12, feet - 62, 8, 26, '#6e4520'); px(x - 5, feet - 68, 8, 32, '#8a5a2a'); px(x + 2, feet - 64, 8, 28, '#6e4520');
  px(x - 12, feet - 62, 8, 6, '#c98a4b'); px(x - 5, feet - 68, 8, 6, '#e8b45a');
  // body + belly
  px(x + 2, top, bw, bodyH, '#8a5a2a');
  px(x + 12, top + 10, 30, bodyH - 14, '#c98a4b');
  // wing (raised while jumping, tucked while ducking)
  if (k.air) px(x + 12, top - 12, 26, 14, '#6e4520');
  else if (k.duck) px(x + 10, top + 6, 28, 10, '#6e4520');
  else px(x + 12, top + 8, 26, 16, '#6e4520');
  // head, beak, wattle, eye
  const hy = k.duck ? feet - 44 : top - 14;
  px(x + 36, hy, 22, 20, '#8a5a2a');
  px(x + 56, hy + 6, 12, 6, '#f2a541');
  px(x + 50, hy + 14, 6, 10, '#d43d2a');
  px(x + 48, hy + 4, 5, 5, '#fff'); px(x + 50, hy + 5, 3, 3, '#1a0f2e');
  if (k.dashT > 0) { px(x - 30, top + 8, 24, 3, '#fff'); px(x - 22, top + 20, 18, 3, '#ffe9a8'); }
}
function drawFarmer() {
  const fx = TURKEY_X - 90 - S.gap * 16;
  if (fx < -140) return;
  const feet = GROUND_Y, swing = Math.sin(S.t * 11) * 9;
  // pitchfork
  px(fx + 78, feet - 120, 5, 120, '#6e4f28');
  px(fx + 70, feet - 128, 22, 6, '#c9c9c9'); px(fx + 70, feet - 140, 4, 14, '#c9c9c9'); px(fx + 80, feet - 142, 4, 16, '#c9c9c9'); px(fx + 90, feet - 140, 4, 14, '#c9c9c9');
  // legs (overalls)
  px(fx + 18 + Math.round(swing), feet - 26, 10, 26, '#3a5a8a'); px(fx + 40 - Math.round(swing), feet - 26, 10, 26, '#2e4a72');
  // body: shirt + overalls
  px(fx + 12, feet - 62, 52, 38, '#a83a2a'); px(fx + 16, feet - 56, 44, 30, '#3a5a8a');
  px(fx + 16, feet - 56, 44, 6, '#2e4a72');
  // arms
  px(fx + 58, feet - 58, 20, 8, '#a83a2a');
  // head + straw hat
  px(fx + 22, feet - 86, 26, 24, '#e8b88a');
  px(fx + 16, feet - 92, 38, 8, '#e8d5a0'); px(fx + 24, feet - 104, 22, 12, '#e8d5a0');
  px(fx + 34, feet - 80, 5, 5, '#1a0f2e'); px(fx + 42, feet - 80, 5, 5, '#1a0f2e');
  px(fx + 34, feet - 68, 12, 4, '#7c2f2a');
  if (S.gap <= 3) { px(fx + 44, feet - 130, 22, 22, '#ff5a4e'); px(fx + 52, feet - 122, 6, 6, '#fff'); }
}
function drawParticles() {
  for (const p of S.parts) px(p.x, p.y, p.sz, p.sz, p.c);
}
function drawHUD() {
  ctx.textBaseline = 'top';
  // score, big
  ctx.fillStyle = '#fff'; ctx.font = 'bold 34px monospace';
  ctx.fillText('SCORE ' + S.score, 24, 18);
  ctx.font = '16px monospace'; ctx.fillStyle = '#ffe9a8';
  ctx.fillText('BEST ' + Math.max(S.best, Math.floor(S.distM)), 24, 58);
  // distance bar with stage ticks + gate
  const bx = 440, bw = 400, by = 24;
  px(bx - 2, by - 2, bw + 4, 20, '#1a0f2e'); px(bx, by, bw, 16, '#3a2a4d');
  px(bx, by, bw * (S.distM / GATE_M), 16, '#7ddb5a');
  px(bx + bw * (400 / 1500) - 1, by, 2, 16, '#fff'); px(bx + bw * (900 / 1500) - 1, by, 2, 16, '#fff');
  ctx.fillStyle = '#fff'; ctx.font = 'bold 16px monospace';
  ctx.fillText(Math.floor(S.distM) + 'm / 1500m  ' + STAGES[stage()].name, bx, by + 24);
  px(bx + bw - 4, by - 12, 8, 12, '#ffd76a'); // gate flag
  // feather lives
  for (let i = 0; i < 3; i++) {
    const lx = 1080 + i * 44, ly = 22;
    if (i < S.lives) { px(lx, ly, 26, 30, '#fff'); px(lx + 6, ly + 4, 14, 22, '#c98a4b'); px(lx + 11, ly - 6, 4, 10, '#e8b45a'); }
    else { px(lx, ly, 26, 30, '#4a3a55'); }
  }
  // farmer gap meter
  const gx = 24, gy = 648, gw = 260;
  ctx.fillStyle = '#fff'; ctx.font = 'bold 15px monospace';
  ctx.fillText('FARMER  ' + gapLabel(), gx, gy - 22);
  px(gx - 2, gy - 2, gw + 4, 18, '#1a0f2e'); px(gx, gy, gw, 14, '#3a2a4d');
  px(gx, gy, gw * (S.gap / MAX_GAP), 14, gapColor());
  // cooldowns
  ctx.font = '15px monospace';
  const dc = S.turkey.dashCd > 0 ? 'DASH ' + S.turkey.dashCd.toFixed(1) + 's' : 'DASH READY [SHIFT]';
  const hc = S.turkey.hideCd > 0 ? 'HIDE ' + S.turkey.hideCd.toFixed(1) + 's' : 'HIDE READY [H]';
  ctx.fillStyle = S.turkey.dashCd > 0 ? '#ffb347' : '#7ddb5a'; ctx.fillText(dc, 980, 648);
  ctx.fillStyle = S.turkey.hideCd > 0 ? '#ffb347' : '#7ddb5a'; ctx.fillText(hc, 980, 672);
  if (S.msgT > 0) {
    ctx.fillStyle = S.msgT > 0.5 ? '#ffd76a' : '#ffe9a8'; ctx.font = 'bold 26px monospace';
    ctx.fillText(S.msg, 520, 120);
  }
  ctx.fillStyle = '#e8e0c8'; ctx.font = '14px monospace';
  ctx.fillText('SPACE jump  ·  S duck  ·  SHIFT dash  ·  H hide in hay  ·  M mute', 400, 692);
}
function drawScreen() {
  if (S.mode === 'title') {
    px(0, 0, W, H, 'rgba(20,8,40,0.45)');
    ctx.fillStyle = '#ffd76a'; ctx.font = 'bold 84px monospace'; ctx.textAlign = 'center';
    ctx.fillText('TURKEY RUN', 640, 120);
    ctx.fillStyle = '#fff'; ctx.font = 'bold 30px monospace';
    ctx.fillText('The Great Gobble Escape', 640, 220);
    ctx.font = '20px monospace'; ctx.fillStyle = '#ffe9a8';
    ctx.fillText('Outrun the farmer for 1500m to the forest gate.', 640, 280);
    ctx.fillText('Jump fences, duck beams, dash through knives, hide in hay.', 640, 312);
    ctx.fillText('Corn +6  ·  Near miss +12  ·  Hay dodge +12  ·  3 feathers', 640, 344);
    if (Math.floor(S.t * 2) % 2 === 0) { ctx.fillStyle = '#7ddb5a'; ctx.font = 'bold 28px monospace'; ctx.fillText('PRESS SPACE OR CLICK TO RUN', 640, 420); }
    ctx.fillStyle = '#e8e0c8'; ctx.font = '18px monospace';
    ctx.fillText('Farmyard 0-400m  ·  Barn 400-900m  ·  Kitchen 900-1500m', 640, 480);
    if (S.best > 0) ctx.fillText('Best run: ' + S.best + 'm', 640, 516);
    ctx.textAlign = 'left';
  } else if (S.mode === 'caught' || S.mode === 'escaped') {
    const esc = S.mode === 'escaped';
    px(0, 0, W, H, esc ? 'rgba(20,60,20,0.45)' : 'rgba(60,8,8,0.5)');
    ctx.textAlign = 'center';
    ctx.fillStyle = esc ? '#7ddb5a' : '#ff5a4e'; ctx.font = 'bold 84px monospace';
    ctx.fillText(esc ? 'YOU ESCAPED!' : 'CAUGHT!', 640, 180);
    ctx.fillStyle = '#fff'; ctx.font = '28px monospace';
    ctx.fillText(esc ? '1500m — through the forest gate. Dinner is cancelled.' : 'The farmer got his dinner. The flock remembers you.', 640, 280);
    ctx.font = 'bold 34px monospace'; ctx.fillStyle = '#ffd76a';
    ctx.fillText('SCORE ' + S.score + '   ·   ' + Math.floor(S.distM) + 'm   ·   ' + S.stats.dodges + ' dodges', 640, 350);
    if (Math.floor(S.t * 2) % 2 === 0) { ctx.fillStyle = '#fff'; ctx.font = 'bold 26px monospace'; ctx.fillText('PRESS R TO RUN AGAIN', 640, 430); }
    ctx.textAlign = 'left';
  }
}
function render() {
  ctx.save();
  if (S.trauma > 0) {
    const sh = S.trauma * S.trauma * 13;
    ctx.translate(Math.round((Math.random() * 2 - 1) * sh), Math.round((Math.random() * 2 - 1) * sh));
  }
  drawBackground();
  drawHaystacks();
  drawCorn();
  drawSolids();
  drawFarmer();
  drawTurkey();
  drawParticles();
  ctx.restore();
  if (S.flash > 0) { ctx.fillStyle = 'rgba(255,255,255,' + Math.min(0.6, S.flash * 2) + ')'; ctx.fillRect(0, 0, W, H); }
  if (S.mode !== 'title') drawHUD();
  drawScreen();
}

// --- input: keyboard + mouse ---
const keys = { h: false, duck: false };
function pressStart() {
  if (S.mode === 'title') startGame();
  else if ((S.mode === 'caught' || S.mode === 'escaped') && S.t - (S.endT || 0) > 0.8) startGame();
}
window.addEventListener('keydown', (e) => {
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW' || e.code === 'Enter') {
    e.preventDefault(); AudioFX.ensure();
    if (S.mode === 'title' || S.mode === 'caught' || S.mode === 'escaped') pressStart();
    else doJump();
  } else if (e.code === 'ArrowDown' || e.code === 'KeyS') { e.preventDefault(); keys.duck = true; }
  else if (e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyX') { doDash(); }
  else if (e.code === 'KeyH') { keys.h = true; doHide(); }
  else if (e.code === 'KeyM') { AudioFX.muted = !AudioFX.muted; }
  else if (e.code === 'KeyR') { if (S.mode !== 'title') startGame(); }
});
window.addEventListener('keyup', (e) => {
  if (e.code === 'ArrowDown' || e.code === 'KeyS') keys.duck = false;
  if (e.code === 'KeyH') keys.h = false;
});
cv.addEventListener('mousedown', () => {
  AudioFX.ensure();
  if (S.mode === 'title' || S.mode === 'caught' || S.mode === 'escaped') pressStart();
  else doJump();
});

// --- look-ahead autopilot: plays the real rules (seed 1) ---
function dashPathClear(best) {
  // A dash travels ~204px from the turkey's front. Only a second solid whose
  // x-range falls inside that reach can be clipped mid-dash (a dash-second
  // hit); a pair partner further out is reached after the dash ends, on the
  // ground, where the turkey can jump it — so it must not block the dash.
  const reach = TURKEY_X + 58 + 204;
  return !S.solids.some((o) => o !== best && o.x < reach && o.x + o.w > TURKEY_X + 6);
}
function autopilotStep() {
  const k = S.turkey;
  if (S.mode !== 'play' || k.hidden) return;
  let best = null, bestD = 1e9;
  for (const o of S.solids) {
    if (o.x + o.w < TURKEY_X) continue;
    const d = o.x - (TURKEY_X + 58);
    if (d < bestD) { bestD = d; best = o; }
  }
  if (!best || best.kind !== 'beam') keys.duck = false;
  if (!best) return;
  const second = S.solids.find((o) => o !== best && o.x > best.x && o.x - best.x < 280);
  const canDash = k.dashCd <= 0 && S.gap > 2;
  // emergency dash: a lone solid so close a jump cannot clear it anymore
  if (!second && best.kind !== 'beam' && bestD < 40 && canDash && (!k.air || k.vy > 0) && dashPathClear(best)) { doDash(); return; }
  // air rescue: descending onto a solid — dash through it (threshold per kind top)
  const need = best.kind === 'arc' ? 430 : best.kind === 'oven' ? 480 : 500;
  if (k.air && k.vy > 0 && bestD < 140 && k.feet > need) {
    if (canDash && dashPathClear(best)) { doDash(); return; }
    if ((S.stats.rescueBlocked || []).length < 12) (S.stats.rescueBlocked = S.stats.rescueBlocked || []).push('rescue-blocked:' + best.kind + '@' + Math.floor(S.distM) + 'm cd=' + k.dashCd.toFixed(1) + ' path=' + (dashPathClear(best) ? 'ok' : 'busy'));
  }
  if (best.kind === 'beam') {
    if (!k.air && bestD < 170) keys.duck = true;
    return;
  }
  // apex-straddled jumps: wide hazards (arc/oven) earlier, narrow ones later.
  // With a pair behind the first solid, jump later so the 1s jump arc lands
  // past the second solid's right edge instead of inside it.
  const jumpAt = (best.kind === 'arc' || best.kind === 'oven')
    ? (second ? 110 : 165) : (second ? 100 : 135);
  if (!k.air && bestD < jumpAt) {
    // tight pair, dash down, hay nearby: hide through it
    if (second && k.dashCd > 0) {
      const hay = S.hays.find((h) => Math.abs(h.x - k.x) < 150 && !h.used);
      if (hay) { keys.h = true; doHide(); return; }
    }
    doJump();
  }
}

// --- deterministic self-test: 8 checks on the real update code ---
function runSelfTest() {
  const out = [];
  function T(name, fn) {
    const keep = S;
    try { out.push(name + ':' + (fn() ? 'PASS' : 'FAIL')); }
    catch (e) { out.push(name + ':FAIL'); }
    S = keep;
  }
  T('movement', () => { S = newState(1); S.mode = 'play'; const d0 = S.distM; for (let i = 0; i < 60; i++) step(1 / 60); return S.distM > d0; });
  T('jump', () => { S = newState(1); S.mode = 'play'; if (!doJump()) return false; for (let i = 0; i < 30; i++) step(1 / 60); if (!(S.turkey.air && S.turkey.feet < GROUND_Y)) return false; for (let i = 0; i < 40; i++) step(1 / 60); return !S.turkey.air && S.turkey.feet === GROUND_Y; });
  T('hit', () => { S = newState(1); S.mode = 'play'; spawnSolid('fence', TURKEY_X + 10); step(1 / 60); return S.lives === 2; });
  T('corn', () => { S = newState(1); S.mode = 'play'; S.corns.push({ x: TURKEY_X + 32, y: GROUND_Y - 36, got: false }); step(1 / 60); return S.stats.corn === 1; });
  T('catch', () => { S = newState(1); S.mode = 'play'; S.gap = 0.05; for (let i = 0; i < 30; i++) step(1 / 60); return S.mode === 'caught'; });
  T('escape', () => { S = newState(1); S.mode = 'play'; S.distPx = 1499 * PX_PER_M; S.distM = 1499; for (let i = 0; i < 5 && S.mode === 'play'; i++) step(1 / 60); return S.mode === 'escaped' && S.distM === GATE_M; });
  T('restart', () => { S = newState(1); S.mode = 'escaped'; S.distM = 1500; startGame(); return S.mode === 'play' && S.distM === 0 && S.lives === 3; });
  T('dash', () => { S = newState(1); S.mode = 'play'; S.gap = 5; if (!doDash()) return false; if (S.gap !== 4 || S.turkey.dashCd <= 0) return false; spawnSolid('fence', TURKEY_X + 10); step(1 / 60); return S.lives === 3; });
  const pass = out.filter((r) => r.endsWith('PASS')).length;
  const txt = 'SELFTEST ' + pass + '/8 ' + (pass === 8 ? 'PASS' : 'FAIL') + ' | ' + out.join(', ');
  $('selftest').textContent = txt; document.title = txt;
  return pass;
}

// --- deterministic shot fixtures (frozen frames, real renders) ---
function setupShot(shot) {
  S = newState(1); S.shot = shot; S.paused = true;
  if (shot === 'title') { S.mode = 'title'; S.t = 4; }
  else if (shot === 'chase') {
    S.mode = 'play'; S.distPx = 250 * PX_PER_M; S.distM = 250; S.lives = 3; S.gap = 8.2;
    S.score = 250; S.t = 6; S.turkey.legT = 0.5;
    spawnSolid('fence', 640); spawnSolid('beam', 900);
    for (let i = 0; i < 4; i++) S.corns.push({ x: 760 + i * 46, y: GROUND_Y - 30, got: false });
    S.hays.push({ x: 1080, y: GROUND_Y - 62, w: 84, h: 62, used: false });
  } else if (shot === 'nearmiss') {
    S.mode = 'play'; S.distPx = 557 * PX_PER_M; S.distM = 557; S.lives = 3; S.gap = 6.1;
    S.score = 590; S.t = 9; S.turkey.air = true; S.turkey.feet = GROUND_Y - 180; S.turkey.vy = 0;
    spawnSolid('arc', 430);
    S.solids.push({ id: uid++, kind: 'knife', x: 700, y: GROUND_Y - 64, w: 26, h: 64, lane: 'ground', passed: false, clean: false, minGap: 999, hit: false });
    spawnSolid('fence', 980);
    for (let i = 0; i < 3; i++) S.corns.push({ x: 840 + i * 46, y: GROUND_Y - 30, got: false });
  } else if (shot === 'escaped') {
    S.mode = 'escaped'; S.distPx = 1500 * PX_PER_M; S.distM = 1500; S.lives = 3; S.gap = 9;
    S.score = 1680; S.t = 2; S.stats.dodges = 22; S.stats.corn = 9;
    burst(500, 260, 20, ['#ffd76a', '#ff5a4e', '#7ddb5a'], 160, 100);
    burst(800, 320, 20, ['#fff', '#ffd76a', '#7ddb5a'], 160, 100);
  }
  $('shot-info').textContent = 'SHOT ' + shot + ' dist=' + Math.floor(S.distM) + 'm lives=' + S.lives + ' gap=' + S.gap.toFixed(1);
  render();
}

// --- boot + fixed-step loop ---
const params = new URLSearchParams(location.search);
const SEED = parseInt(params.get('seed') || '1', 10) || 1;
S = newState(SEED);
let last = performance.now(), acc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = (now - last) / 1000; last = now;
  if (dt > 0.1) dt = 0.1;
  if (!S.paused) {
    acc += dt;
    const perFrame = S.fast ? 10 : 5;
    let n = 0;
    while (acc >= 1 / 60 && n < perFrame) { if (S.autopilot) autopilotStep(); step(1 / 60); acc -= 1 / 60; n++; }
    if (n === perFrame) acc = 0;
  }
  render();
  if (S.autopilot) {
    if (S.mode === 'escaped' || S.mode === 'caught') {
      $('autopilot-result').textContent = 'AUTOPILOT mode=' + S.mode + ' dist=' + Math.floor(S.distM) + 'm score=' + S.score + ' lives=' + S.lives + ' gap=' + S.gap.toFixed(1) + ' dodges=' + S.stats.dodges + ' corn=' + S.stats.corn + ' hits=' + S.stats.hits + ' hitlog=[' + (S.stats.hitLog || []).join(' | ') + '] dashlog=[' + (S.stats.dashLog || []).join(',') + '] blocked=[' + (S.stats.rescueBlocked || []).join(',') + '] act=[' + (S.stats.actLog || []).join(',') + ']';
    } else {
      $('autopilot-result').textContent = 'AUTOPILOT LIVE dist=' + Math.floor(S.distM) + 'm mode=' + S.mode + ' lives=' + S.lives + ' gap=' + S.gap.toFixed(1) + ' score=' + S.score;
    }
  }
}
if (params.get('selftest') === '1') {
  runSelfTest();
  if (params.get('autopilot') === '1') { S.autopilot = true; S.fast = params.get('fast') === '1'; startGame(); }
} else if (params.get('shot')) {
  setupShot(params.get('shot'));
} else if (params.get('autopilot') === '1') {
  S.autopilot = true; S.fast = params.get('fast') === '1'; startGame();
}
requestAnimationFrame(frame);
// expose a tiny probe handle for headless verification (state only, no DOM writes)
window.GAME = { state: () => S };
