import * as THREE from 'three';
import { canvasTex, radialTex, markShared } from './util.js';

/*
 * Car definitions. Dimensions are in metres and roughly follow the real cars.
 * Body shape is generated from boxes whose vertices are reshaped (hood slope,
 * windshield rake, tumblehome) and painted with canvas textures, so every mesh
 * has enough vertices to be dented by the damage system.
 */
export const CAR_ORDER = ['bmw', 'chrysler', 'rav4'];

export const CAR_DEFS = {
  bmw: {
    id: 'bmw', name: 'BMW 525i', sub: 'E34 · рядная «шестёрка»',
    L: 4.72, W: 1.75, wb: 2.76, frontOH: 0.86, r: 0.31, clear: 0.17, bodyH: 0.66, cabinH: 0.56,
    hoodLen: 1.42, trunkLen: 1.02, rake: 0.6, rearRake: 0.5, tumble: 0.14, noseDrop: 0.13, tailDrop: 0.05,
    corner: 0.07, roofCurve: 0.035, style: 'bmw', color: '#1c2c4a',
    palette: ['#1c2c4a', '#e9e7e2', '#6e0f16', '#121315', '#46523f'],
    mass: 1480, power: 141000, top: 225, drive: 'RWD', driveLabel: 'задний привод', maxSteer: 0.62,
    weightFront: 0.5, cs: 11, tireMu: 1.0, offroadF: 0.9,
    gears: [52, 88, 126, 165, 200, 240], redline: 6500, cyl: 6, hp: 192,
    stats: { power: 0.55, handling: 0.9, offroad: 0.35 },
  },
  chrysler: {
    id: 'chrysler', name: 'Chrysler 300C', sub: '5.7 HEMI V8',
    L: 5.0, W: 1.88, wb: 3.05, frontOH: 0.95, r: 0.36, clear: 0.19, bodyH: 0.8, cabinH: 0.5,
    hoodLen: 1.62, trunkLen: 1.08, rake: 0.62, rearRake: 0.6, tumble: 0.11, noseDrop: 0.07, tailDrop: 0.05,
    corner: 0.05, roofCurve: 0.04, style: 'chrysler', color: '#0d0e11',
    palette: ['#0d0e11', '#9aa0a6', '#3a0d12', '#efeee9', '#1f2a3a'],
    mass: 1900, power: 250000, top: 250, drive: 'RWD', driveLabel: 'задний привод', maxSteer: 0.58,
    weightFront: 0.55, cs: 10.5, tireMu: 0.96, offroadF: 0.85,
    gears: [55, 95, 135, 175, 215, 255], redline: 5800, cyl: 8, hp: 340,
    stats: { power: 0.95, handling: 0.6, offroad: 0.3 },
  },
  rav4: {
    id: 'rav4', name: 'Toyota RAV4', sub: 'XA40 · 2013',
    L: 4.57, W: 1.845, wb: 2.66, frontOH: 0.93, r: 0.355, clear: 0.26, bodyH: 0.76, cabinH: 0.64,
    hoodLen: 1.08, trunkLen: 0.22, rake: 0.78, rearRake: 0.16, tumble: 0.12, noseDrop: 0.12, tailDrop: 0.0,
    corner: 0.08, roofCurve: 0.03, style: 'rav4', color: '#7a1220',
    palette: ['#7a1220', '#c7ccd1', '#1d3d5c', '#0f1012', '#e8e8e4'],
    mass: 1590, power: 132000, top: 185, drive: 'AWD', driveLabel: 'полный привод', maxSteer: 0.64,
    weightFront: 0.58, cs: 11.5, tireMu: 1.06, offroadF: 1.35,
    gears: [42, 75, 108, 140, 170, 190], redline: 6200, cyl: 4, hp: 179,
    stats: { power: 0.5, handling: 0.72, offroad: 0.92 },
  },
};

export function layout(def) {
  const L = def.L, W = def.W, hl = L / 2, hw = W / 2;
  const zFA = hl - def.frontOH, zRA = zFA - def.wb;
  const zWS = hl - def.hoodLen, zRW = -hl + def.trunkLen;
  const belt = def.clear + def.bodyH;
  const b = def.wb * def.weightFront; // CG -> rear axle
  const a = def.wb - b; // CG -> front axle
  const cgZ = zFA - a;
  const cw = W * 0.9;
  const zB = def.style === 'rav4' ? zWS - (zWS - zRW) * 0.43 : (zWS + zRW) / 2;
  return { L, W, hl, hw, zFA, zRA, zWS, zRW, belt, a, b, cgZ, cw, zB };
}

const headY = (d) => d.clear + d.bodyH * (d.style === 'rav4' ? 0.72 : 0.62);
const tailY = (d) => d.clear + d.bodyH * (d.style === 'rav4' ? 0.8 : 0.66);

// ---------- canvas textures ----------

function shade(g, w, h, top = 0.1, bottom = 0.35) {
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, `rgba(255,255,255,${top})`);
  gr.addColorStop(0.45, 'rgba(255,255,255,0)');
  gr.addColorStop(1, `rgba(0,0,0,${bottom})`);
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
}

function rrect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function drawCracks(g, x, y, w, h, heavy) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  if (heavy) {
    g.fillStyle = 'rgba(190,205,222,0.28)';
    g.fillRect(x, y, w, h);
  }
  const cx = x + w * (0.3 + Math.random() * 0.4), cy = y + h * (0.3 + Math.random() * 0.4);
  g.strokeStyle = 'rgba(235,242,250,0.85)';
  g.lineWidth = heavy ? 1.6 : 1.2;
  const rays = heavy ? 18 : 10;
  const len = Math.max(w, h);
  for (let i = 0; i < rays; i++) {
    let a = (i / rays) * Math.PI * 2 + Math.random() * 0.3;
    let px = cx, py = cy;
    g.beginPath();
    g.moveTo(px, py);
    for (let s = 0; s < 6; s++) {
      a += (Math.random() - 0.5) * 0.5;
      px += Math.cos(a) * len * 0.12;
      py += Math.sin(a) * len * 0.12;
      g.lineTo(px, py);
    }
    g.stroke();
  }
  for (let ring = 1; ring <= (heavy ? 4 : 2); ring++) {
    g.beginPath();
    const rr = ring * len * 0.08;
    for (let i = 0; i <= rays; i++) {
      const a = (i / rays) * Math.PI * 2;
      const q = rr * (0.8 + Math.random() * 0.4);
      const px = cx + Math.cos(a) * q, py = cy + Math.sin(a) * q;
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.stroke();
  }
  g.restore();
}

function drawLowerSide(g, w, h, d, lay, color, left) {
  const zu = (z) => ((left ? lay.hl - z : z + lay.hl) / lay.L) * w;
  const yv = (y) => ((lay.belt - y) / d.bodyH) * h;
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  shade(g, w, h, 0.12, 0.4);
  const st = d.style;
  if (st === 'rav4') {
    g.fillStyle = '#17181b';
    g.fillRect(0, yv(d.clear + 0.2), w, h);
  } else {
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, yv(d.clear + 0.06), w, h);
  }
  if (st === 'bmw') {
    g.fillStyle = '#0c0d0f';
    g.fillRect(0, yv(d.clear + 0.3), w, h * 0.045);
  }
  const doors = st === 'rav4' ? [lay.zWS + 0.02, lay.zB, lay.zRW + 0.6] : [lay.zWS + 0.05, lay.zB, lay.zRW + 0.18];
  if (st === 'chrysler') {
    g.fillStyle = '#c9ced4';
    const a = zu(doors[0]), b = zu(doors[2]);
    g.fillRect(Math.min(a, b), yv(d.clear + 0.13), Math.abs(a - b), 4);
  }
  g.strokeStyle = 'rgba(0,0,0,0.65)';
  g.lineWidth = 2;
  for (const z of doors) {
    const x = zu(z);
    g.beginPath();
    g.moveTo(x, 2);
    g.lineTo(x, yv(d.clear + 0.05));
    g.stroke();
  }
  g.fillStyle = st === 'chrysler' ? '#d5d9de' : 'rgba(0,0,0,0.6)';
  for (const z of [lay.zB + 0.16, doors[2] + 0.16]) {
    const x0 = zu(z + 0.07), x1 = zu(z - 0.07);
    g.fillRect(Math.min(x0, x1), yv(lay.belt - 0.09), Math.abs(x1 - x0), Math.max(4, (0.035 / d.bodyH) * h));
  }
  for (const z of [lay.zFA, lay.zRA]) {
    const R = d.r + 0.055;
    if (st === 'rav4') {
      g.fillStyle = '#17181b';
      g.beginPath();
      g.ellipse(zu(z), yv(d.r), ((R + 0.06) * w) / lay.L, ((R + 0.06) * h) / d.bodyH, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.fillStyle = '#030304';
    g.beginPath();
    g.ellipse(zu(z), yv(d.r), (R * w) / lay.L, (R * h) / d.bodyH, 0, 0, Math.PI * 2);
    g.fill();
  }
}

function drawCabinSide(g, w, h, d, color, left, broken) {
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  let wins = d.style === 'rav4'
    ? [[0.03, 0.4], [0.445, 0.735], [0.775, 0.965]]
    : [[0.03, 0.47], [0.52, 0.955]];
  if (!left) wins = wins.map(([a, b]) => [1 - b, 1 - a]);
  const top = h * 0.14, bot = h * 0.94;
  const lo = Math.min(...wins.flat()), hi = Math.max(...wins.flat());
  g.fillStyle = '#08090a';
  g.fillRect(lo * w - 5, top - 6, (hi - lo) * w + 10, bot - top + 12);
  for (const [a, b] of wins) {
    const x0 = a * w, x1 = b * w;
    const gr = g.createLinearGradient(0, top, 0, bot);
    gr.addColorStop(0, '#1b2531');
    gr.addColorStop(1, '#05080c');
    g.fillStyle = gr;
    g.fillRect(x0, top, x1 - x0, bot - top);
    g.fillStyle = 'rgba(160,185,215,0.10)';
    g.beginPath();
    g.moveTo(x0 + (x1 - x0) * 0.25, top);
    g.lineTo(x0 + (x1 - x0) * 0.45, top);
    g.lineTo(x0 + (x1 - x0) * 0.25, bot);
    g.lineTo(x0 + (x1 - x0) * 0.05, bot);
    g.fill();
    if (d.style === 'chrysler') {
      g.strokeStyle = '#cfd4da';
      g.lineWidth = 4;
      g.strokeRect(x0 - 2, top - 2, x1 - x0 + 4, bot - top + 4);
    }
    if (broken) drawCracks(g, x0, top, x1 - x0, bot - top, true);
  }
}

function drawGlass(g, w, h, color, rear, broken) {
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  const x0 = w * 0.035, x1 = w * 0.965, y0 = h * 0.07, y1 = h * 0.97;
  g.fillStyle = '#060708';
  g.fillRect(x0 - 3, y0 - 3, x1 - x0 + 6, y1 - y0 + 6);
  const gr = g.createLinearGradient(0, y0, 0, y1);
  gr.addColorStop(0, '#202b38');
  gr.addColorStop(1, '#06090d');
  g.fillStyle = gr;
  g.fillRect(x0 + 6, y0 + 6, x1 - x0 - 12, y1 - y0 - 12);
  g.fillStyle = 'rgba(170,195,225,0.09)';
  g.beginPath();
  g.moveTo(w * 0.55, y0);
  g.lineTo(w * 0.75, y0);
  g.lineTo(w * 0.4, y1);
  g.lineTo(w * 0.2, y1);
  g.fill();
  if (rear && !broken) {
    g.strokeStyle = 'rgba(120,60,40,0.35)';
    g.lineWidth = 1;
    for (let i = 0; i < 7; i++) {
      const y = y0 + (y1 - y0) * (0.25 + i * 0.08);
      g.beginPath();
      g.moveTo(w * 0.12, y);
      g.lineTo(w * 0.88, y);
      g.stroke();
    }
  }
  if (broken) drawCracks(g, x0, y0, x1 - x0, y1 - y0, true);
}

function drawFront(g, w, h, d, lay, color) {
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  shade(g, w, h, 0.08, 0.45);
  const X = (x) => ((x + lay.hw) / lay.W) * w;
  const Y = (y) => ((lay.belt - y) / d.bodyH) * h;
  const yH = headY(d);
  const housing = (x0, x1, y0, y1, r = 10) => {
    g.fillStyle = '#0d0f12';
    rrect(g, Math.min(X(x0), X(x1)), Y(y1), Math.abs(X(x1) - X(x0)), Y(y0) - Y(y1), r);
    g.fill();
  };
  if (d.style === 'bmw') {
    for (const s of [1, -1]) housing(s * 0.2, s * (lay.hw - 0.05), yH - 0.11, yH + 0.11, 8);
    for (const s of [1, -1]) {
      const x0 = X(s * 0.02), x1 = X(s * 0.16);
      const kx = Math.min(x0, x1), kw = Math.abs(x1 - x0);
      const ky = Y(yH + 0.12), kh = Y(yH - 0.1) - ky;
      g.fillStyle = '#d3d7dc';
      rrect(g, kx - 4, ky - 4, kw + 8, kh + 8, 14);
      g.fill();
      g.fillStyle = '#060607';
      rrect(g, kx, ky, kw, kh, 11);
      g.fill();
      g.fillStyle = '#3a3e44';
      for (let i = 1; i < 6; i++) g.fillRect(kx + (kw * i) / 6 - 1, ky + 3, 2, kh - 6);
    }
  } else if (d.style === 'chrysler') {
    for (const s of [1, -1]) housing(s * 0.5, s * (lay.hw - 0.05), yH - 0.1, yH + 0.1, 6);
    const x0 = X(-0.44), x1 = X(0.44), y0 = Y(yH + 0.2), y1 = Y(d.clear + 0.2);
    g.fillStyle = '#dfe3e8';
    rrect(g, x0 - 10, y0 - 10, x1 - x0 + 20, y1 - y0 + 20, 14);
    g.fill();
    g.fillStyle = '#08090b';
    g.fillRect(x0, y0, x1 - x0, y1 - y0);
    g.strokeStyle = '#8f959c';
    g.lineWidth = 2;
    for (let x = x0 + 14; x < x1; x += 22) {
      g.beginPath();
      g.moveTo(x, y0);
      g.lineTo(x, y1);
      g.stroke();
    }
    for (let y = y0 + 12; y < y1; y += 18) {
      g.beginPath();
      g.moveTo(x0, y);
      g.lineTo(x1, y);
      g.stroke();
    }
    g.fillStyle = '#e8ebef';
    g.fillRect(X(-0.12), (y0 + y1) / 2 - 5, X(0.12) - X(-0.12), 10);
  } else {
    for (const s of [1, -1]) housing(s * 0.36, s * (lay.hw - 0.04), yH - 0.07, yH + 0.06, 12);
    g.fillStyle = '#0b0c0e';
    g.fillRect(X(-0.37), Y(yH + 0.05), X(0.37) - X(-0.37), Y(yH - 0.06) - Y(yH + 0.05));
    g.fillStyle = '#cfd4da';
    g.fillRect(X(-0.37), Y(yH + 0.05), X(0.37) - X(-0.37), 5);
    g.fillStyle = '#0b0c0e';
    g.beginPath();
    g.moveTo(X(-0.5), Y(d.clear + 0.34));
    g.lineTo(X(0.5), Y(d.clear + 0.34));
    g.lineTo(X(0.62), Y(d.clear + 0.02));
    g.lineTo(X(-0.62), Y(d.clear + 0.02));
    g.fill();
  }
}

function drawRear(g, w, h, d, lay, color) {
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  shade(g, w, h, 0.08, 0.45);
  const X = (x) => ((x + lay.hw) / lay.W) * w;
  const Y = (y) => ((lay.belt - y) / d.bodyH) * h;
  const yT = tailY(d);
  g.fillStyle = '#2a0506';
  for (const s of [1, -1]) {
    const [tx, tw, th] = tailSpec(d, lay);
    const x0 = X(s * tx - tw / 2 - 0.02), x1 = X(s * tx + tw / 2 + 0.02);
    g.fillRect(Math.min(x0, x1), Y(yT + th / 2 + 0.02), Math.abs(x1 - x0), ((th + 0.04) / d.bodyH) * h);
  }
  const py = d.style === 'rav4' ? d.clear + 0.4 : d.clear + 0.3;
  const px0 = X(-0.26), px1 = X(0.26);
  g.fillStyle = '#f1f1ee';
  g.fillRect(px0, Y(py + 0.055), px1 - px0, (0.11 / d.bodyH) * h);
  g.strokeStyle = '#111';
  g.lineWidth = 2;
  g.strokeRect(px0, Y(py + 0.055), px1 - px0, (0.11 / d.bodyH) * h);
  g.fillStyle = '#111';
  g.font = `bold ${Math.round((0.08 / d.bodyH) * h)}px Arial`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('А 034 ВС 77', (px0 + px1) / 2, Y(py));
  g.strokeStyle = 'rgba(0,0,0,0.55)';
  g.lineWidth = 2;
  if (d.style === 'rav4') {
    for (const s of [1, -1]) {
      g.beginPath();
      g.moveTo(X(s * 0.68), 0);
      g.lineTo(X(s * 0.68), Y(d.clear + 0.22));
      g.stroke();
    }
  } else {
    g.beginPath();
    g.moveTo(X(-lay.hw + 0.25), Y(lay.belt - 0.06));
    g.lineTo(X(lay.hw - 0.25), Y(lay.belt - 0.06));
    g.stroke();
  }
}

function drawTop(g, w, h, d, lay, color) {
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
  const gr = g.createLinearGradient(0, 0, w, 0);
  gr.addColorStop(0, 'rgba(0,0,0,0.25)');
  gr.addColorStop(0.5, 'rgba(255,255,255,0.08)');
  gr.addColorStop(1, 'rgba(0,0,0,0.25)');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  // canvas top = rear of the car, bottom = nose. Engine bay is hidden under the hood.
  const y0 = h * (1 - d.hoodLen / lay.L);
  g.fillStyle = '#141517';
  g.fillRect(w * 0.04, y0, w * 0.92, h - y0);
  g.fillStyle = '#3b3e43';
  g.fillRect(w * 0.3, y0 + (h - y0) * 0.2, w * 0.4, (h - y0) * 0.45);
  g.fillStyle = '#26282c';
  g.fillRect(w * 0.08, y0 + (h - y0) * 0.15, w * 0.16, (h - y0) * 0.22);
  g.fillStyle = '#5a5f66';
  for (const x of [0.15, 0.85]) {
    g.beginPath();
    g.arc(w * x, y0 + (h - y0) * 0.12, w * 0.05, 0, Math.PI * 2);
    g.fill();
  }
  if (d.style !== 'rav4') {
    g.strokeStyle = 'rgba(0,0,0,0.6)';
    g.lineWidth = 2;
    g.strokeRect(w * 0.06, 2, w * 0.88, h * (d.trunkLen / lay.L) - 4);
  }
}

function tailSpec(d, lay) {
  if (d.style === 'bmw') return [lay.hw - 0.3, 0.46, 0.14];
  if (d.style === 'chrysler') return [lay.hw - 0.16, 0.22, 0.26];
  return [lay.hw - 0.12, 0.14, 0.3];
}

const texCache = new Map();
function getTextures(def, lay, color) {
  const key = def.id + color;
  if (texCache.has(key)) return texCache.get(key);
  const T = {
    sideL: canvasTex(1024, 256, (g, w, h) => drawLowerSide(g, w, h, def, lay, color, true)),
    sideR: canvasTex(1024, 256, (g, w, h) => drawLowerSide(g, w, h, def, lay, color, false)),
    front: canvasTex(512, 256, (g, w, h) => drawFront(g, w, h, def, lay, color)),
    rear: canvasTex(512, 256, (g, w, h) => drawRear(g, w, h, def, lay, color)),
    top: canvasTex(256, 512, (g, w, h) => drawTop(g, w, h, def, lay, color)),
    cabL: canvasTex(512, 128, (g, w, h) => drawCabinSide(g, w, h, def, color, true, false)),
    cabR: canvasTex(512, 128, (g, w, h) => drawCabinSide(g, w, h, def, color, false, false)),
    ws: canvasTex(256, 256, (g, w, h) => drawGlass(g, w, h, color, false, false)),
    rw: canvasTex(256, 256, (g, w, h) => drawGlass(g, w, h, color, true, false)),
    broken: {},
  };
  texCache.set(key, T);
  return T;
}

export function brokenTexture(def, color, which) {
  const T = getTextures(def, layout(def), color);
  if (!T.broken[which]) {
    T.broken[which] = which === 'rear'
      ? canvasTex(256, 256, (g, w, h) => drawGlass(g, w, h, color, true, true))
      : canvasTex(512, 128, (g, w, h) => drawCabinSide(g, w, h, def, color, which === 'L', true));
  }
  return T.broken[which];
}

let crackTex = null;
export function crackTextures() {
  if (!crackTex) {
    crackTex = [1, 2].map((lvl) => canvasTex(1024, 512, (g, w, h) => {
      g.clearRect(0, 0, w, h);
      drawWeb(g, w * (0.28 + Math.random() * 0.12), h * (0.38 + Math.random() * 0.2), w, h, lvl > 1 ? 0.95 : 0.45);
      if (lvl > 1) drawWeb(g, w * (0.62 + Math.random() * 0.12), h * (0.5 + Math.random() * 0.2), w, h, 0.6);
    }));
    // tempered side and rear glass: the whole pane crazes into small cubes
    crackTex.push(canvasTex(1024, 512, (g, w, h) => drawTempered(g, w, h)));
  }
  return crackTex;
}

/* Laminated windscreen: a crushed star at the impact, long radial runs and a few rings. */
function drawWeb(g, cx, cy, w, h, size) {
  const len = Math.max(w, h) * size;
  const R = Math.random;
  const crush = g.createRadialGradient(cx, cy, 0, cx, cy, len * 0.07);
  crush.addColorStop(0, 'rgba(225,232,238,0.75)');
  crush.addColorStop(1, 'rgba(225,232,238,0)');
  g.fillStyle = crush;
  g.beginPath();
  g.arc(cx, cy, len * 0.07, 0, Math.PI * 2);
  g.fill();
  const rays = 14 + Math.floor(R() * 8);
  const ends = [];
  for (let i = 0; i < rays; i++) {
    let a = (i / rays) * Math.PI * 2 + (R() - 0.5) * 0.35;
    let px = cx, py = cy;
    const pts = [[px, py]];
    const L = len * (0.35 + R() * 0.65);
    for (let d = 0; d < L;) {
      const st = 6 + R() * 16;
      d += st;
      a += (R() - 0.5) * 0.22;
      px += Math.cos(a) * st;
      py += Math.sin(a) * st;
      pts.push([px, py]);
    }
    ends.push(pts);
    for (let s = 1; s < pts.length; s++) {
      const t = s / pts.length;
      g.strokeStyle = `rgba(220,228,236,${0.55 * (1 - t) + 0.12})`;
      g.lineWidth = 1.4 * (1 - t) + 0.5;
      g.beginPath();
      g.moveTo(pts[s - 1][0], pts[s - 1][1]);
      g.lineTo(pts[s][0], pts[s][1]);
      g.stroke();
      // fine side branches
      if (R() < 0.12) {
        const b = Math.atan2(pts[s][1] - pts[s - 1][1], pts[s][0] - pts[s - 1][0]) + (R() < 0.5 ? 1 : -1) * (0.5 + R() * 0.6);
        g.lineWidth = 0.6;
        g.beginPath();
        g.moveTo(pts[s][0], pts[s][1]);
        g.lineTo(pts[s][0] + Math.cos(b) * (10 + R() * 30), pts[s][1] + Math.sin(b) * (10 + R() * 30));
        g.stroke();
      }
    }
  }
  // concentric rings between neighbouring rays, close to the centre
  for (let ring = 1; ring <= 5; ring++) {
    g.strokeStyle = `rgba(215,224,232,${0.4 - ring * 0.06})`;
    g.lineWidth = 0.8;
    for (let i = 0; i < ends.length; i++) {
      const A = ends[i], B = ends[(i + 1) % ends.length];
      const k = Math.min(ring * 2, A.length - 1, B.length - 1);
      if (k < 1 || R() < 0.3) continue;
      g.beginPath();
      g.moveTo(A[k][0], A[k][1]);
      g.quadraticCurveTo((A[k][0] + B[k][0]) / 2 + (R() - 0.5) * 8, (A[k][1] + B[k][1]) / 2 + (R() - 0.5) * 8, B[k][0], B[k][1]);
      g.stroke();
    }
  }
}

function drawTempered(g, w, h) {
  const R = Math.random;
  g.fillStyle = 'rgba(200,210,220,0.22)';
  g.fillRect(0, 0, w, h);
  const step = 14;
  const nx = Math.ceil(w / step) + 1, ny = Math.ceil(h / step) + 1;
  const P = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) P.push([i * step + (R() - 0.5) * step * 0.8, j * step + (R() - 0.5) * step * 0.8]);
  g.strokeStyle = 'rgba(225,232,240,0.38)';
  g.lineWidth = 0.7;
  g.beginPath();
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const p = P[j * nx + i];
    if (i + 1 < nx && R() < 0.85) { const q = P[j * nx + i + 1]; g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); }
    if (j + 1 < ny && R() < 0.85) { const q = P[(j + 1) * nx + i]; g.moveTo(p[0], p[1]); g.lineTo(q[0], q[1]); }
  }
  g.stroke();
  // the hole where the glass fell out
  const cx = w * (0.3 + R() * 0.4), cy = h * (0.35 + R() * 0.3);
  g.globalCompositeOperation = 'destination-out';
  g.beginPath();
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2, r = h * (0.22 + R() * 0.12);
    const px = cx + Math.cos(a) * r * 1.6, py = cy + Math.sin(a) * r;
    i ? g.lineTo(px, py) : g.moveTo(px, py);
  }
  g.fill();
  g.globalCompositeOperation = 'source-over';
}

// ---------- geometry ----------

function lowerBodyGeo(d, lay) {
  const geo = new THREE.BoxGeometry(lay.W, d.bodyH, lay.L, 8, 4, 20);
  geo.translate(0, d.clear + d.bodyH / 2, 0);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const ty = (y - d.clear) / d.bodyH;
    if (z > lay.zWS) {
      const t = (z - lay.zWS) / (lay.hl - lay.zWS);
      y -= ty * d.noseDrop * t * t;
    }
    if (z < lay.zRW) {
      const t = (lay.zRW - z) / (lay.zRW + lay.hl);
      y -= ty * d.tailDrop * t * t;
    }
    const ez = Math.abs(z) / lay.hl;
    const r = Math.max(0, (ez - 0.8) / 0.2);
    x *= 1 - d.corner * r * r - 0.035 * Math.pow((ty - 0.55) * 2, 2);
    if (ty < 0.15 && Math.abs(z) > lay.hl - 0.01) z -= Math.sign(z) * 0.06;
    p.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function cabinShape(d, lay) {
  const len = lay.zWS - lay.zRW;
  const zFrontTop = lay.zWS - d.rake, zRearTop = lay.zRW + d.rearRake;
  return { len, zFrontTop, zRearTop };
}

function cabinGeo(d, lay) {
  const { len, zFrontTop, zRearTop } = cabinShape(d, lay);
  const geo = new THREE.BoxGeometry(lay.cw, d.cabinH, len, 6, 3, 10);
  geo.translate(0, lay.belt + d.cabinH / 2, (lay.zWS + lay.zRW) / 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const t = (y - lay.belt) / d.cabinH;
    const u = (z - lay.zRW) / len;
    const zTop = zRearTop + u * (zFrontTop - zRearTop);
    z += (zTop - z) * t;
    const nx = x / (lay.cw / 2);
    x *= 1 - d.tumble * t;
    y += d.roofCurve * t * (1 - nx * nx);
    p.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

function hoodGeo(d, lay) {
  const len = lay.hl - lay.zWS - 0.04;
  const geo = new THREE.BoxGeometry(lay.W * 0.9, 0.03, len, 6, 1, 10);
  geo.translate(0, 0.015, len / 2 + 0.02);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const zb = lay.zWS + p.getZ(i);
    const t = (zb - lay.zWS) / (lay.hl - lay.zWS);
    const ez = Math.abs(zb) / lay.hl;
    const r = Math.max(0, (ez - 0.8) / 0.2);
    p.setX(i, p.getX(i) * (1 - d.corner * r * r - 0.028));
    p.setY(i, p.getY(i) - d.noseDrop * t * t);
  }
  geo.computeVertexNormals();
  return geo;
}

function bumperGeo(d, lay, front) {
  const w = lay.W * 0.97;
  const geo = new THREE.BoxGeometry(w, 0.22, 0.22, 10, 2, 2);
  const p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), z = p.getZ(i);
    const ex = Math.abs(x) / (w / 2);
    if (ex > 0.72) {
      const r = (ex - 0.72) / 0.28;
      const out = front ? z > 0 : z < 0;
      if (out) p.setZ(i, z - Math.sign(z) * r * r * 0.14);
      p.setX(i, x * (1 - r * r * 0.03));
    }
  }
  geo.computeVertexNormals();
  return geo;
}

function windshieldOverlayGeo(d, lay) {
  const { zFrontTop } = cabinShape(d, lay);
  const bw = (lay.cw / 2) * 0.93, tw = (lay.cw / 2) * (1 - d.tumble) * 0.93;
  const yb = lay.belt + 0.02, yt = lay.belt + d.cabinH - 0.02;
  const zb = lay.zWS - 0.02 * (d.rake / d.cabinH), zt = zFrontTop + 0.02 * (d.rake / d.cabinH);
  const n = new THREE.Vector3(0, d.rake, d.cabinH).normalize().multiplyScalar(0.012);
  const geo = new THREE.BufferGeometry();
  const v = [
    -bw, yb, zb, bw, yb, zb, tw, yt, zt,
    -bw, yb, zb, tw, yt, zt, -tw, yt, zt,
  ];
  for (let i = 0; i < v.length; i += 3) {
    v[i + 1] += n.y;
    v[i + 2] += n.z;
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 1, 1], 2));
  geo.computeVertexNormals();
  return geo;
}

// ---------- shared resources ----------

const shared = {};
function S(key, make) {
  if (!shared[key]) shared[key] = markShared(make());
  return shared[key];
}

export function makeEnvMap(renderer) {
  const scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    vertexShader: 'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `varying vec3 vP;
      void main(){
        vec3 d = normalize(vP);
        float y = d.y;
        vec3 horizon = vec3(0.05, 0.065, 0.09);
        vec3 sky = mix(horizon, vec3(0.006, 0.009, 0.018), smoothstep(0.0, 0.6, y));
        vec3 ground = vec3(0.09, 0.1, 0.12);
        vec3 c = y > 0.0 ? sky : mix(horizon, ground, smoothstep(0.0, -0.25, y));
        c += vec3(0.6, 0.65, 0.75) * pow(max(dot(d, normalize(vec3(-0.4, 0.6, 0.3))), 0.0), 220.0) * 5.0;
        float strip = smoothstep(0.93, 1.0, sin(atan(d.z, d.x) * 5.0) * 0.5 + 0.5) * smoothstep(0.22, 0.04, abs(y - 0.15));
        c += vec3(0.9, 0.8, 0.65) * strip * 0.8;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), mat));
  const pm = new THREE.PMREMGenerator(renderer);
  const tex = pm.fromScene(scene, 0.02).texture;
  pm.dispose();
  return tex;
}

function makeWheel(d, side) {
  const r = d.r, tw = 0.22;
  const pivot = new THREE.Group();
  const spin = new THREE.Group();
  pivot.add(spin);
  const tire = new THREE.Mesh(
    S('tire' + r, () => new THREE.CylinderGeometry(r, r, tw, 26, 1).rotateZ(Math.PI / 2)),
    S('mTire', () => new THREE.MeshStandardMaterial({ color: 0x121213, roughness: 0.9 })),
  );
  const rimMat = d.style === 'chrysler'
    ? S('mChrome', () => new THREE.MeshStandardMaterial({ color: 0xe4e7ea, metalness: 1, roughness: 0.18 }))
    : S('mRim', () => new THREE.MeshStandardMaterial({ color: 0xa9afb6, metalness: 0.85, roughness: 0.32 }));
  const rim = new THREE.Mesh(S('rim' + r, () => new THREE.CylinderGeometry(r * 0.66, r * 0.66, tw + 0.012, 20).rotateZ(Math.PI / 2)), rimMat);
  const dish = new THREE.Mesh(
    S('dish' + r, () => new THREE.CylinderGeometry(r * 0.6, r * 0.6, 0.01, 20).rotateZ(Math.PI / 2)),
    S('mDish', () => new THREE.MeshStandardMaterial({ color: 0x1c1d20, metalness: 0.4, roughness: 0.6 })),
  );
  dish.position.x = side * (tw / 2 + 0.004);
  spin.add(tire, rim, dish);
  const spokes = d.style === 'bmw' ? 10 : d.style === 'chrysler' ? 5 : 6;
  const sw = d.style === 'bmw' ? 0.018 : 0.045;
  const gSpoke = S(`spoke${r}_${sw}`, () => new THREE.BoxGeometry(0.02, r * 1.18, sw));
  for (let i = 0; i < spokes; i++) {
    const s = new THREE.Mesh(gSpoke, rimMat);
    s.rotation.x = (i / spokes) * Math.PI;
    s.position.x = side * (tw / 2 + 0.01);
    spin.add(s);
  }
  const hub = new THREE.Mesh(S('hub', () => new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12).rotateZ(Math.PI / 2)), rimMat);
  hub.position.x = side * (tw / 2 + 0.018);
  spin.add(hub);
  return { pivot, spin };
}

// ---------- assembly ----------

export function buildCar(def, { color = def.color, interior = false, envMap = null } = {}) {
  const lay = layout(def);
  const T = getTextures(def, lay, color);
  const root = new THREE.Group();
  const body = new THREE.Group();
  const shell = new THREE.Group();
  root.add(body);
  body.add(shell);
  shell.position.z = -lay.cgZ;
  const wheelsRoot = new THREE.Group();
  wheelsRoot.position.z = -lay.cgZ;
  root.add(wheelsRoot);

  const paint = (map) => new THREE.MeshPhysicalMaterial({
    map: map || null, color: map ? 0xffffff : color, metalness: 0.45, roughness: 0.36,
    clearcoat: 1, clearcoatRoughness: 0.08, envMap, envMapIntensity: 0.65,
  });
  const glass = (map) => new THREE.MeshPhysicalMaterial({
    map, metalness: 0.2, roughness: 0.08, clearcoat: 1, envMap, envMapIntensity: 1.0,
  });
  const mPaint = paint(null);
  const mDark = S('mDark', () => new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.85 }));
  const mPlastic = S('mPlastic', () => new THREE.MeshStandardMaterial({ color: 0x18191c, roughness: 0.65 }));

  const deformables = [];
  const attachments = [];
  const parts = {};

  const lower = new THREE.Mesh(lowerBodyGeo(def, lay), [paint(T.sideL), paint(T.sideR), paint(T.top), mDark, paint(T.front), paint(T.rear)]);
  shell.add(lower);
  deformables.push(lower);

  const cabin = new THREE.Mesh(cabinGeo(def, lay), [glass(T.cabL), glass(T.cabR), mPaint, mDark, glass(T.ws), glass(T.rw)]);
  shell.add(cabin);
  deformables.push(cabin);

  const wsCrack = new THREE.Mesh(
    windshieldOverlayGeo(def, lay),
    new THREE.MeshBasicMaterial({ map: crackTextures()[0], transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0.9 }),
  );
  wsCrack.visible = false;
  shell.add(wsCrack);

  const hoodPivot = new THREE.Group();
  hoodPivot.position.set(0, lay.belt + 0.002, lay.zWS);
  const hood = new THREE.Mesh(hoodGeo(def, lay), mPaint);
  hoodPivot.add(hood);
  shell.add(hoodPivot);
  deformables.push(hood);
  parts.hood = { obj: hoodPivot };

  const bumperMat = def.style === 'chrysler' ? mPaint : mPlastic;
  for (const front of [true, false]) {
    const b = new THREE.Mesh(bumperGeo(def, lay, front), bumperMat);
    b.position.set(0, def.clear + 0.07, front ? lay.hl - 0.06 : -lay.hl + 0.06);
    shell.add(b);
    deformables.push(b);
    if (def.style === 'chrysler' && front) {
      const strip = new THREE.Mesh(S('chromeStrip', () => new THREE.BoxGeometry(1, 0.025, 0.01)), S('mChrome', () => new THREE.MeshStandardMaterial({ color: 0xe4e7ea, metalness: 1, roughness: 0.18 })));
      strip.scale.x = lay.W * 0.6;
      strip.position.set(0, 0.05, 0.112);
      b.add(strip);
    }
    parts[front ? 'fbumper' : 'rbumper'] = { obj: b };
  }

  for (const side of [1, -1]) {
    const m = new THREE.Group();
    m.position.set(side * (lay.cw / 2 + 0.02), lay.belt + 0.1, lay.zWS - 0.2);
    const housing = new THREE.Mesh(S('mirrorBox', () => new THREE.BoxGeometry(0.1, 0.11, 0.16)), mPaint);
    housing.position.x = side * 0.1;
    const face = new THREE.Mesh(S('mirrorFace', () => new THREE.PlaneGeometry(0.085, 0.09)), S('mMirror', () => new THREE.MeshStandardMaterial({ color: 0x8ea0b5, metalness: 1, roughness: 0.05 })));
    face.position.set(side * 0.1, 0, -0.081);
    face.rotation.y = Math.PI;
    const arm = new THREE.Mesh(S('mirrorArm', () => new THREE.BoxGeometry(0.08, 0.03, 0.06)), mDark);
    arm.position.x = side * 0.04;
    m.add(housing, face, arm);
    shell.add(m);
    attachments.push(m);
    parts[side > 0 ? 'mirrorL' : 'mirrorR'] = { obj: m };
  }

  // lights
  const glowTex = S('glowTex', () => radialTex(128, [[0, 'rgba(255,255,255,1)'], [0.15, 'rgba(255,245,225,0.55)'], [1, 'rgba(255,240,210,0)']]));
  const mBroken = S('mBrokenLamp', () => new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.4, metalness: 0.3 }));
  const yH = headY(def);
  const head = {};
  for (const side of [1, -1]) {
    const key = side > 0 ? 'L' : 'R';
    const mat = new THREE.MeshStandardMaterial({ color: 0xfffdf2, emissive: 0xfff2d2, emissiveIntensity: 6, roughness: 0.2 });
    const grp = new THREE.Group();
    const meshes = [];
    if (def.style === 'bmw') {
      grp.position.set(side * (lay.hw - 0.265), yH, lay.hl + 0.012);
      for (const ox of [-0.095, 0.095]) {
        const m = new THREE.Mesh(S('roundLamp', () => new THREE.CylinderGeometry(0.075, 0.075, 0.04, 18).rotateX(Math.PI / 2)), mat);
        m.position.x = ox;
        meshes.push(m);
      }
    } else if (def.style === 'chrysler') {
      grp.position.set(side * (lay.hw - 0.27), yH, lay.hl + 0.012);
      meshes.push(new THREE.Mesh(S('rectLamp', () => new THREE.BoxGeometry(0.34, 0.15, 0.04)), mat));
    } else {
      grp.position.set(side * (lay.hw - 0.24), yH, lay.hl + 0.01);
      const m = new THREE.Mesh(S('slimLamp', () => new THREE.BoxGeometry(0.4, 0.085, 0.04)), mat);
      m.rotation.z = side * 0.12;
      meshes.push(m);
    }
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xfff1d0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.85 }));
    glow.scale.set(1.4, 1.4, 1);
    glow.position.z = 0.06;
    grp.add(...meshes, glow);
    shell.add(grp);
    attachments.push(grp);
    head[key] = { group: grp, meshes, mat, glow, broken: false, spot: null };
  }

  const tailMat = new THREE.MeshStandardMaterial({ color: 0x5a0000, emissive: 0xff1a10, emissiveIntensity: 2.2, roughness: 0.3 });
  const revMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3 });
  const hazMat = new THREE.MeshStandardMaterial({ color: 0x8a4a00, emissive: 0xff8a00, emissiveIntensity: 0, roughness: 0.3 });
  const yT = tailY(def);
  const [tx, tw, th] = tailSpec(def, lay);
  const tail = {};
  for (const side of [1, -1]) {
    const key = side > 0 ? 'L' : 'R';
    const grp = new THREE.Group();
    grp.position.set(side * tx, yT, -lay.hl - 0.012);
    const m = new THREE.Mesh(new THREE.BoxGeometry(tw, th, 0.04), tailMat);
    const rev = new THREE.Mesh(S('revLamp', () => new THREE.BoxGeometry(0.08, 0.05, 0.045)), revMat);
    rev.position.set(-side * (tw / 2 - 0.05), -th / 2 + 0.03, 0);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff2a1a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35 }));
    glow.scale.set(0.45, 0.45, 1);
    glow.position.z = -0.05;
    grp.add(m, rev, glow);
    shell.add(grp);
    attachments.push(grp);
    tail[key] = { group: grp, meshes: [m, rev], glow, broken: false };
  }
  const hazards = [];
  for (const side of [1, -1]) {
    for (const front of [true, false]) {
      const h = new THREE.Mesh(S('hazLamp', () => new THREE.BoxGeometry(0.09, 0.04, 0.03)), hazMat);
      h.position.set(side * (lay.hw - 0.09), front ? yH - 0.12 : yT + th / 2 + 0.04, front ? lay.hl - 0.005 : -lay.hl + 0.005);
      shell.add(h);
      attachments.push(h);
      hazards.push(h);
    }
  }

  // wheels
  const wheels = [];
  for (const [id, front, side] of [['FL', true, 1], ['FR', true, -1], ['RL', false, 1], ['RR', false, -1]]) {
    const w = makeWheel(def, side);
    w.pivot.position.set(side * (lay.hw - 0.11), def.r, front ? lay.zFA : lay.zRA);
    wheelsRoot.add(w.pivot);
    wheels.push({ id, front, side, ...w });
  }

  // contact shadow
  const shadowTex = S('shadowTex', () => radialTex(128, [[0, 'rgba(0,0,0,0.85)'], [0.55, 'rgba(0,0,0,0.6)'], [1, 'rgba(0,0,0,0)']]));
  const shadow = new THREE.Mesh(
    S('shadowGeo', () => new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)),
    S('mShadow', () => new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.8 })),
  );
  shadow.scale.set(lay.W * 1.35, 1, lay.L * 1.2);
  shadow.position.set(0, 0.035, -lay.cgZ);
  root.add(shadow);

  shell.traverse((o) => { if (o.isMesh && o !== wsCrack) o.castShadow = true; });
  for (const w of wheels) w.pivot.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  for (const m of deformables) m.userData.orig = Float32Array.from(m.geometry.attributes.position.array);
  for (const a of attachments) a.userData.home = a.position.clone();

  const model = {
    def, lay, color, root, body, shell, wheels, deformables, attachments, parts,
    lights: { head, tail, tailMat, revMat, hazMat, hazards },
    glass: { ws: wsCrack, wsLevel: 0, cabin, side: [false, false], rear: false },
    boxOff: -lay.cgZ,
    smokePoint: new THREE.Vector3(0, lay.belt + 0.05, lay.hl - def.hoodLen * 0.35),
    hoodCam: new THREE.Vector3(0, lay.belt - def.noseDrop * 0.3 + 0.16, lay.zWS + 0.3),
    eye: null, interior: null, steerWheel: null, cluster: null,
    envMap,
  };
  if (interior) buildInterior(model, def, lay);
  return model;
}

function buildInterior(model, d, lay) {
  const inter = new THREE.Group();
  inter.visible = false;
  model.shell.add(inter);
  const mInt = S('mInt', () => new THREE.MeshStandardMaterial({ color: 0x16171a, roughness: 0.9 }));
  const mLiner = S('mLiner', () => new THREE.MeshStandardMaterial({ color: 0x2b2d31, roughness: 1, side: THREE.DoubleSide }));
  const { zFrontTop, zRearTop } = cabinShape(d, lay);
  const cw = lay.cw;
  const box = (w, h, l, x, y, z, mat = mInt) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, l), mat);
    m.position.set(x, y, z);
    inter.add(m);
    return m;
  };
  box(cw - 0.04, 0.24, 0.55, 0, lay.belt - 0.03, lay.zWS - 0.22);
  box(cw - 0.1, 0.05, 0.35, 0, lay.belt + 0.1, lay.zWS - 0.12);
  for (const s of [1, -1]) box(0.06, 0.36, lay.zWS - lay.zRW, s * (cw / 2 - 0.03), lay.belt - 0.1, (lay.zWS + lay.zRW) / 2);
  const pillar = (a, b, r = 0.045) => {
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    const m = new THREE.Mesh(new THREE.BoxGeometry(r * 1.6, len, r), mInt);
    m.position.copy(a).addScaledVector(dir, 0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    inter.add(m);
  };
  const xb = (cw / 2) * 0.96, xt = (cw / 2) * (1 - d.tumble) * 0.96, yTop = lay.belt + d.cabinH;
  const zTopAt = (z) => zRearTop + ((z - lay.zRW) / (lay.zWS - lay.zRW)) * (zFrontTop - zRearTop);
  for (const s of [1, -1]) {
    pillar(new THREE.Vector3(s * xb, lay.belt, lay.zWS), new THREE.Vector3(s * xt, yTop, zFrontTop), 0.05);
    pillar(new THREE.Vector3(s * xb, lay.belt, lay.zB), new THREE.Vector3(s * xt, yTop, zTopAt(lay.zB)), 0.07);
  }
  const liner = new THREE.Mesh(new THREE.PlaneGeometry(xt * 2 + 0.06, zFrontTop - zRearTop + 0.04), mLiner);
  liner.rotation.x = Math.PI / 2;
  liner.position.set(0, yTop - 0.015, (zFrontTop + zRearTop) / 2);
  inter.add(liner);
  box(xt * 2, 0.06, 0.08, 0, yTop - 0.04, zFrontTop - 0.02);
  const rvm = box(0.24, 0.065, 0.025, 0, yTop - 0.11, zFrontTop - 0.1, S('mMirror', () => new THREE.MeshStandardMaterial({ color: 0x8ea0b5, metalness: 1, roughness: 0.05 })));
  rvm.rotation.x = 0.1;

  const driverX = (cw / 2) * 0.43;
  const sw = new THREE.Group();
  sw.position.set(driverX, lay.belt + 0.04, lay.zWS - 0.66);
  sw.rotation.x = 0.35;
  const spinner = new THREE.Group();
  sw.add(spinner);
  spinner.add(new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.022, 10, 32), mInt));
  for (const a of [0, 2.1, -2.1]) {
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.18, 0.02), mInt);
    sp.rotation.z = a;
    sp.position.set(Math.sin(-a) * 0.09, Math.cos(a) * -0.09, 0);
    spinner.add(sp);
  }
  spinner.add(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 16).rotateX(Math.PI / 2), mInt));
  inter.add(sw);

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const ctx = canvas.getContext('2d');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.135), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
  cluster.position.set(driverX, lay.belt + 0.115, lay.zWS - 0.47);
  cluster.rotation.set(-0.3, Math.PI, 0);
  inter.add(cluster);

  model.interior = inter;
  model.steerWheel = spinner;
  model.cluster = { canvas, ctx, tex, t: 0 };
  model.eye = new THREE.Vector3(driverX, lay.belt + d.cabinH * 0.62, lay.zWS - 1.08);
}

export function drawCluster(model, kmh, rpm, redline, gear) {
  const c = model.cluster;
  if (!c) return;
  const g = c.ctx, w = c.canvas.width, h = c.canvas.height;
  g.fillStyle = '#050505';
  g.fillRect(0, 0, w, h);
  const dial = (cx, val, max, label, red) => {
    const r = 78;
    g.strokeStyle = '#3a2410';
    g.lineWidth = 3;
    g.beginPath();
    g.arc(cx, 100, r, Math.PI * 0.75, Math.PI * 2.25);
    g.stroke();
    for (let i = 0; i <= 10; i++) {
      const a = Math.PI * 0.75 + (i / 10) * Math.PI * 1.5;
      g.strokeStyle = red && i >= 8 ? '#ff3b2a' : '#ff9a3c';
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(cx + Math.cos(a) * (r - 4), 100 + Math.sin(a) * (r - 4));
      g.lineTo(cx + Math.cos(a) * (r - 16), 100 + Math.sin(a) * (r - 16));
      g.stroke();
    }
    const a = Math.PI * 0.75 + Math.min(1, val / max) * Math.PI * 1.5;
    g.strokeStyle = '#ffe2c2';
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(cx, 100);
    g.lineTo(cx + Math.cos(a) * (r - 10), 100 + Math.sin(a) * (r - 10));
    g.stroke();
    g.fillStyle = '#ff9a3c';
    g.font = '18px Arial';
    g.textAlign = 'center';
    g.fillText(label, cx, 150);
  };
  dial(120, kmh, 260, Math.round(kmh) + ' км/ч', false);
  dial(392, rpm, redline * 1.15, 'x1000', true);
  g.fillStyle = '#ffb066';
  g.font = 'bold 40px Arial';
  g.textAlign = 'center';
  g.fillText(String(gear), 256, 112);
  c.tex.needsUpdate = true;
}
