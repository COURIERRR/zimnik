import * as THREE from 'three';
import { hash3 } from './util.js';
import { brokenTexture, crackTextures } from './cars.js';
import { glassDecal } from './models.js';

const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _d = new THREE.Vector3();
const _w = new THREE.Vector3();
const MAX_DEFORM = 0.55;

const CELL = 0.4; // world metres per grid cell

/*
 * Spatial grid over a mesh's vertices and triangles, built once at the first
 * dent, so a hit only touches the vertices and normals near the impact.
 */
function buildGrid(geo, cell) {
  const pos = geo.attributes.position;
  const idx = geo.index ? geo.index.array : null;
  const key = (x, y, z) => cellKey(Math.floor(x / cell), Math.floor(y / cell), Math.floor(z / cell));
  const verts = new Map(), tris = new Map();
  const push = (map, k, v) => { let a = map.get(k); if (!a) map.set(k, a = []); a.push(v); };
  for (let i = 0; i < pos.count; i++) push(verts, key(pos.getX(i), pos.getY(i), pos.getZ(i)), i);
  const nTri = (idx ? idx.length : pos.count) / 3;
  for (let t = 0; t < nTri; t++) {
    const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2;
    push(tris, key((pos.getX(a) + pos.getX(b) + pos.getX(c)) / 3, (pos.getY(a) + pos.getY(b) + pos.getY(c)) / 3, (pos.getZ(a) + pos.getZ(b) + pos.getZ(c)) / 3), t);
  }
  return { cell, verts, tris };
}

const cellKey = (x, y, z) => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512);

function cellsAround(grid, p, r, out) {
  out.length = 0;
  const c = grid.cell;
  const x0 = Math.floor((p.x - r) / c), x1 = Math.floor((p.x + r) / c);
  const y0 = Math.floor((p.y - r) / c), y1 = Math.floor((p.y + r) / c);
  const z0 = Math.floor((p.z - r) / c), z1 = Math.floor((p.z + r) / c);
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) for (let z = z0; z <= z1; z++) out.push(cellKey(x, y, z));
  return out;
}

/* Build dent grids for model templates up front (during loading), not on the first crash. */
export function prewarmDents(root) {
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    if (!o.isMesh || o.userData.role === 'interior' || String(o.userData.role).startsWith('wheel:')) return;
    const geo = o.geometry, src = geo.userData;
    if (src.dentGrid) return;
    const sc = 1 / o.matrixWorld.getMaxScaleOnAxis();
    const p = geo.attributes.position;
    src.dentOrig = Float32Array.from({ length: p.count * 3 }, (_, i) => p.getComponent(Math.floor(i / 3), i % 3));
    src.dentGrid = buildGrid(geo, CELL * sc);
  });
}

const _cells = [];
const addN = (n, i, v) => n.setXYZ(i, n.getX(i) + v.x, n.getY(i) + v.y, n.getZ(i) + v.z);
const _ta = new THREE.Vector3(), _tb = new THREE.Vector3(), _tc = new THREE.Vector3(), _tn = new THREE.Vector3();

/* Push vertices of a mesh around a world-space point along a world-space direction. */
export function deformMesh(mesh, wp, wd, depth, radius) {
  _m.copy(mesh.matrixWorld).invert();
  // world -> local length factor (models carry their own node scales)
  const sc = 1 / mesh.matrixWorld.getMaxScaleOnAxis();
  const lp = _p.copy(wp).applyMatrix4(_m);
  radius *= sc;
  depth *= sc;
  const maxDef = MAX_DEFORM * sc;
  let geo = mesh.geometry;
  if (!geo.boundingSphere) geo.computeBoundingSphere();
  if (lp.distanceTo(geo.boundingSphere.center) > geo.boundingSphere.radius + radius) return;
  if (!mesh.userData.orig) {
    // geometry is shared between cars until the first dent; the original
    // positions and the grid are cached on the shared geometry for all of them
    const src = geo.userData;
    if (!src.dentGrid) {
      const p = geo.attributes.position;
      src.dentOrig = Float32Array.from({ length: p.count * 3 }, (_, i) => p.getComponent(Math.floor(i / 3), i % 3));
      src.dentGrid = buildGrid(geo, CELL * sc);
    }
    geo = mesh.geometry = geo.clone();
    geo.userData = {};
    if (!geo.attributes.normal) geo.computeVertexNormals();
    mesh.userData.orig = src.dentOrig;
    mesh.userData.grid = src.dentGrid;
  }
  const grid = mesh.userData.grid || (mesh.userData.grid = buildGrid(geo, CELL * sc));
  const ld = _d.copy(wd).transformDirection(_m);
  const pos = geo.attributes.position;
  const orig = mesh.userData.orig;
  const r2 = radius * radius;
  const nrm0 = geo.attributes.normal;
  const wear = geo.attributes.dmg || null;
  const sheet = mesh.userData.cls === 'paint';
  // vertices sit in the cell of their original position
  const moved = [];
  for (const k of cellsAround(grid, lp, radius + maxDef, _cells)) {
    const list = grid.verts.get(k);
    if (!list) continue;
    for (const i of list) {
      const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
      const dx = x - lp.x, dy = y - lp.y, dz = z - lp.z;
      const dd = dx * dx + dy * dy + dz * dz;
      if (dd > r2) continue;
      const f = 1 - Math.sqrt(dd) / radius;
      const kk = f * f * (3 - 2 * f) * depth;
      const ox = orig[i * 3], oy = orig[i * 3 + 1], oz = orig[i * 3 + 2];
      // noise keyed on the original position so split vertices on seams move together
      const n = hash3(ox * 3.1 / sc, oy * 3.1 / sc, oz * 3.1 / sc) - 0.5;
      // sheet metal buckles into folds across the push, not into a smooth bowl
      const s = (ox * ld.x + oy * ld.y + oz * ld.z) / sc;
      const fold = sheet ? Math.sin(s * 24 + n * 2.2) * kk * 0.32 + Math.sin(s * 57 + oy * 31 / sc) * kk * 0.1 : 0;
      const jit = sheet ? n : n * 0.15; // chrome and plastic bend smoothly instead of crinkling
      const vnx = nrm0.getX(i), vny = nrm0.getY(i), vnz = nrm0.getZ(i);
      let nx = x + ld.x * kk * (1 + jit * 0.7) + vnx * fold;
      let ny = y + ld.y * kk + jit * kk * 0.3 + vny * fold;
      let nz = z + ld.z * kk * (1 + jit * 0.7) + vnz * fold;
      const ex = nx - ox, ey = ny - oy, ez = nz - oz;
      const el = Math.hypot(ex, ey, ez);
      if (el > maxDef) {
        nx = ox + (ex / el) * maxDef;
        ny = oy + (ey / el) * maxDef;
        nz = oz + (ez / el) * maxDef;
      }
      pos.setXYZ(i, nx, ny, nz);
      if (wear) wear.setX(i, Math.min(1, wear.getX(i) + f * (0.35 + depth / sc * 2.5)));
      moved.push(i);
    }
  }
  if (!moved.length) return;
  pos.needsUpdate = true;
  if (wear) wear.needsUpdate = true;
  // recompute normals of the moved vertices from the triangles around them
  const nrm = geo.attributes.normal;
  const hit = grid.mark || (grid.mark = new Uint8Array(pos.count));
  for (const i of moved) hit[i] = 1;
  for (const i of moved) nrm.setXYZ(i, 0, 0, 0);
  const idx = geo.index ? geo.index.array : null;
  for (const k of cellsAround(grid, lp, radius + maxDef + grid.cell, _cells)) {
    const list = grid.tris.get(k);
    if (!list) continue;
    for (const t of list) {
      const a = idx ? idx[t * 3] : t * 3, b = idx ? idx[t * 3 + 1] : t * 3 + 1, c = idx ? idx[t * 3 + 2] : t * 3 + 2;
      if (!hit[a] && !hit[b] && !hit[c]) continue;
      _ta.fromBufferAttribute(pos, a);
      _tb.fromBufferAttribute(pos, b);
      _tc.fromBufferAttribute(pos, c);
      _tn.subVectors(_tc, _tb).cross(_ta.sub(_tb));
      if (hit[a]) addN(nrm, a, _tn);
      if (hit[b]) addN(nrm, b, _tn);
      if (hit[c]) addN(nrm, c, _tn);
    }
  }
  for (const i of moved) {
    hit[i] = 0;
    _tn.fromBufferAttribute(nrm, i);
    if (_tn.lengthSq() > 0) _tn.normalize();
    nrm.setXYZ(i, _tn.x, _tn.y, _tn.z);
  }
  nrm.needsUpdate = true;
  // dents stay within maxDef of the original surface: widen the sphere once
  if (!mesh.userData.grown) { geo.boundingSphere.radius += maxDef; mesh.userData.grown = true; }
}

function displaceAttachment(obj, wp, wd, depth, radius) {
  obj.getWorldPosition(_w);
  const dist = _w.distanceTo(wp);
  if (dist >= radius || !obj.parent) return;
  const f = 1 - dist / radius;
  const k = f * f * (3 - 2 * f) * depth;
  _m.copy(obj.parent.matrixWorld).invert();
  _d.copy(wd).transformDirection(_m);
  obj.position.addScaledVector(_d, k);
  const home = obj.userData.home;
  if (home && obj.position.distanceTo(home) > MAX_DEFORM) {
    obj.position.sub(home).setLength(MAX_DEFORM).add(home);
  }
}

/*
 * Per-vehicle damage state: four body zones, engine health, bent wheels and
 * breakable parts (bumpers, hood, mirrors, lights, glass).
 */
export class Damage {
  constructor(veh, game, scale) {
    this.v = veh;
    this.g = game;
    this.scale = scale;
    this.zones = { front: 0, rear: 0, left: 0, right: 0 };
    this.engine = 100;
    this.wrecked = false;
    this.bent = { FL: 0, FR: 0, RL: 0, RR: 0 };
    this.smokeT = 0;
  }

  powerFactor() {
    return this.wrecked ? 0 : 0.35 + (0.65 * this.engine) / 100;
  }

  get bodyPct() {
    const z = this.zones;
    return Math.min(100, (z.front + z.rear + z.left + z.right) / 2.6);
  }

  say(msg) {
    if (this.v.isPlayer) this.g.toast(msg);
  }

  hit(px, pz, nx, nz, impact, kind) {
    const v = this.v, g = this.g, d = v.def, m = v.model, lay = m.lay;
    if (impact < 1.2) return;
    const y = d.clear + d.bodyH * (kind === 'car' ? 0.4 : 0.55);
    if (kind === 'tree') g.fx.snowPuff(px, pz, impact);
    if (kind === 'car' || kind === 'pole' || impact > 7) g.fx.sparks(px, y, pz, nx, nz, impact);
    g.audio.crash(Math.min(1, impact / 18), kind, v.isPlayer);
    if (v.isPlayer) g.shake(Math.min(1, impact / 14));
    if (v.ai && impact > 4.5) v.ai.crashed = true;
    if (this.scale === 0 || impact < 2.2) return;

    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const dx = px - (v.x + s * v.off), dz = pz - (v.z + c * v.off);
    const ll = dx * c - dz * s, ff = dx * s + dz * c;
    const rx = ll / v.hw, rz = ff / v.hl;
    const zone = Math.abs(rz) >= Math.abs(rx) * 0.85 ? (rz > 0 ? 'front' : 'rear') : rx > 0 ? 'left' : 'right';
    const dmg = Math.pow(impact - 2.2, 1.35) * 1.1 * this.scale;
    const z = this.zones;
    z[zone] = Math.min(100, z[zone] + dmg);
    const prevEngine = this.engine;
    this.engine = Math.max(0, this.engine - dmg * (zone === 'front' ? 0.85 : zone === 'rear' ? 0.12 : 0.22));

    m.root.updateMatrixWorld(true);
    const depth = Math.min(0.42, 0.016 * impact + 0.0006 * impact * impact) * Math.min(1, this.scale + 0.35);
    const radius = Math.min(1.15, 0.42 + impact * 0.028);
    const wp = new THREE.Vector3(px, y, pz);
    const wd = new THREE.Vector3(nx, -0.12, nz).normalize();
    for (const mesh of m.deformables) if (!mesh.userData.detached) deformMesh(mesh, wp, wd, depth, radius);
    for (const a of m.attachments) if (!a.userData.detached) displaceAttachment(a, wp, wd, depth, radius);
    if (impact > 9) {
      const up = new THREE.Vector3(px, lay.belt + d.cabinH * 0.35, pz);
      for (const mesh of m.deformables) if (!mesh.userData.detached) deformMesh(mesh, up, wd, depth * 0.45, radius * 0.8);
    }

    for (const w of m.wheels) {
      w.pivot.getWorldPosition(_w);
      _w.y = y;
      if (_w.distanceTo(wp) < 1.0 && dmg > 6) this.bent[w.id] = Math.min(0.12, this.bent[w.id] + dmg * 0.0025);
    }
    v.steerBias = (this.bent.FL - this.bent.FR) * 0.25;

    this.updateParts(zone, ll, impact, nx, nz);
    if (prevEngine >= 55 && this.engine < 55) this.say('Двигатель повреждён, из-под капота пар');
    if (this.engine <= 0 && !this.wrecked) {
      this.wrecked = true;
      this.say('Машина разбита');
      g.onWrecked(v);
    }
  }

  updateParts(zone, ll, impact, nx, nz) {
    const m = this.v.model, P = m.parts, z = this.zones;
    const off = (name, msg) => {
      const p = P[name];
      if (!p || p.gone) return;
      p.gone = true;
      this.detach(p.obj, nx, nz);
      this.say(msg);
    };
    for (const [name, zn, label] of [['fbumper', 'front', 'передний'], ['rbumper', 'rear', 'задний']]) {
      const p = P[name];
      if (z[zn] >= 28 && p && !p.droop && !p.gone) {
        // the struck corner tears off its clips and drops; the other end still holds
        p.droop = { side: ll > 0 ? 1 : -1, a: 0.17 + Math.random() * 0.06, t: Math.random() * 10 };
        p.obj.rotation.z = -p.droop.side * p.droop.a;
        p.obj.rotation.y = p.droop.side * (zn === 'front' ? 0.05 : -0.05);
        p.obj.position.y -= this.v.hw * 0.8 * Math.sin(p.droop.a);
        this.say(`Оторвало крепление: ${label} бампер волочится`);
      }
      if (z[zn] >= 58) off(name, `Оторвало ${label} бампер`);
    }
    if (z.front >= 42 && P.hood && !P.hood.open && !P.hood.gone) {
      P.hood.open = true;
      P.hood.obj.rotation.x = -(0.18 + Math.random() * 0.2);
      P.hood.obj.rotation.z = (Math.random() - 0.5) * 0.12;
    }
    if (z.front >= 82) off('hood', 'Сорвало капот');
    if (zone === 'left' && (z.left >= 24 || impact > 12)) off('mirrorL', 'Сломано левое зеркало');
    if (zone === 'right' && (z.right >= 24 || impact > 12)) off('mirrorR', 'Сломано правое зеркало');
    if (zone === 'front' && z.front >= 18) {
      const both = Math.abs(ll) < this.v.hw * 0.3 && z.front > 40;
      for (const s of both ? ['L', 'R'] : [ll > 0 ? 'L' : 'R']) this.breakLamp('head', s);
    }
    if (zone === 'rear' && z.rear >= 18) this.breakLamp('tail', ll > 0 ? 'L' : 'R');
    if ((zone === 'front' && z.front >= 30) || impact > 20) this.crackWindshield(z.front >= 65 || impact > 24 ? 2 : 1);
    if (zone === 'left' && z.left >= 40) this.breakSide(0);
    if (zone === 'right' && z.right >= 40) this.breakSide(1);
    if (zone === 'rear' && z.rear >= 45) this.breakRear();
  }

  detach(obj, nx, nz) {
    const v = this.v;
    obj.traverse((o) => (o.userData.detached = true));
    // torn off parts keep most of the car's speed, skid and tumble along the road
    const vel = new THREE.Vector3(
      v.vx * 0.7 - nx * 1.4 + (Math.random() - 0.5) * 1.2,
      0.6 + Math.random() * 1.2,
      v.vz * 0.7 - nz * 1.4 + (Math.random() - 0.5) * 1.2,
    );
    const ang = new THREE.Vector3((Math.random() - 0.5) * 3, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 3);
    this.g.debris.add(obj, vel, ang);
  }

  /* A bumper hanging by one end bounces with the body and drags sparks on the road. */
  updateHanging(dt) {
    const v = this.v, P = v.model.parts;
    for (const name of ['fbumper', 'rbumper']) {
      const p = P[name];
      if (!p || !p.droop || p.gone) continue;
      const D = p.droop;
      const sp = Math.min(1, v.speed / 25);
      D.t += dt * (6 + v.speed * 0.5);
      const bounce = Math.sin(D.t) * 0.025 * sp + Math.sin(D.t * 2.3) * 0.01 * sp - v.accLong * 0.002;
      p.obj.rotation.z = -D.side * (D.a + bounce);
      D.spark = (D.spark || 0) - dt;
      if (v.speed > 4 && D.spark <= 0) {
        D.spark = 0.05 + Math.random() * 0.08;
        p.obj.updateWorldMatrix(true, false);
        const end = new THREE.Vector3(D.side * v.hw * 0.8, -0.18, 0);
        p.obj.localToWorld(end);
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw);
        this.g.fx.sparks(end.x, 0.08, end.z, fx, fz, 1.5);
      }
    }
  }

  glassFx(obj) {
    obj.getWorldPosition(_w);
    this.g.fx.glass(_w, this.v.vx, this.v.vz);
    this.g.audio.glass(this.v.isPlayer);
  }

  breakLamp(kind, s) {
    const L = this.v.model.lights[kind][s];
    if (!L || L.broken) return;
    L.broken = true;
    const mat = this.v.model.lights.broken || (this.v.model.lights.broken = new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.4, metalness: 0.3 }));
    for (const mesh of L.meshes) mesh.material = mat;
    L.glow.visible = false;
    if (L.spot) L.spot.intensity = 0;
    this.glassFx(L.group);
    if (kind === 'head') this.say(s === 'L' ? 'Разбита левая фара' : 'Разбита правая фара');
  }

  crackWindshield(level) {
    const gl = this.v.model.glass;
    if (level <= gl.wsLevel) return;
    gl.wsLevel = level;
    if (gl.gltf) {
      const d = glassDecal(this.v.model, 'ws', level);
      if (d) this.glassFx(d);
      if (level === 1) this.say('Трещина на лобовом стекле');
      return;
    }
    gl.ws.visible = true;
    gl.ws.material.map = crackTextures()[level - 1];
    gl.ws.material.needsUpdate = true;
    this.glassFx(gl.ws);
    if (level === 1) this.say('Трещина на лобовом стекле');
  }

  breakSide(i) {
    const m = this.v.model, gl = m.glass;
    if (gl.side[i]) return;
    gl.side[i] = true;
    if (gl.gltf) {
      const d = glassDecal(m, i === 0 ? 'L' : 'R', 2);
      if (d) this.glassFx(d);
      return;
    }
    const mat = gl.cabin.material[i].clone();
    mat.map = brokenTexture(this.v.def, m.color, i === 0 ? 'L' : 'R');
    gl.cabin.material[i] = mat;
    this.glassFx(gl.cabin);
  }

  breakRear() {
    const m = this.v.model, gl = m.glass;
    if (gl.rear) return;
    gl.rear = true;
    if (gl.gltf) {
      const d = glassDecal(m, 'rear', 2);
      if (d) this.glassFx(d);
      return;
    }
    const mat = gl.cabin.material[5].clone();
    mat.map = brokenTexture(this.v.def, m.color, 'rear');
    gl.cabin.material[5] = mat;
    this.glassFx(gl.cabin);
  }

  update(dt) {
    this.updateHanging(dt);
    if (this.engine >= 55 && !this.wrecked) return;
    this.smokeT -= dt;
    if (this.smokeT > 0) return;
    const sev = this.wrecked ? 1 : (55 - this.engine) / 55;
    this.smokeT = 0.13 - sev * 0.09;
    const m = this.v.model;
    _w.copy(m.smokePoint);
    m.shell.localToWorld(_w);
    this.g.fx.smoke(_w, this.v.vx, this.v.vz, this.wrecked || this.engine < 20, sev);
  }
}
