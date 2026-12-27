import * as THREE from 'three';
import { World, LANE, ROAD_W } from './world.js';
import { Graphics, QUALITY } from './graphics.js';
import { loadCarModels, buildModelCar, templates } from './models.js';
import { CAR_DEFS, CAR_ORDER, buildCar, makeEnvMap, drawCluster } from './cars.js';
import { Vehicle, collideCircle, collideVehicles } from './physics.js';
import { Damage, prewarmDents } from './damage.js';
import { loadHands, setHandsSound } from './hands.js';
import { Effects, Debris } from './fx.js';
import { GameAudio } from './audio.js';
import { Traffic } from './traffic.js';
import { clamp, damp, dampAngle, wrapAngle, disposeObject, fmtDist, fmtTime } from './util.js';

// ---------- renderer & scene ----------
const canvas = document.getElementById('scene');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
} catch (e) {
  document.getElementById('boot').textContent = 'Нужен браузер с поддержкой WebGL.';
  throw e;
}
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
// warm, overcast snowy haze instead of a clear starry sky
const FOG = new THREE.Color(0x1a1410);
scene.background = FOG;
scene.fog = new THREE.FogExp2(FOG, 0.017);
const camera = new THREE.PerspectiveCamera(65, innerWidth / innerHeight, 0.05, 900);
scene.add(new THREE.HemisphereLight(0x8a7f74, 0x2a221c, 0.12));
const moon = new THREE.DirectionalLight(0x9aa3b0, 0.12);
const MOON_DIR = new THREE.Vector3(-0.45, 0.8, 0.35).normalize();
moon.shadow.camera.left = moon.shadow.camera.bottom = -45;
moon.shadow.camera.right = moon.shadow.camera.top = 45;
moon.shadow.camera.near = 1;
moon.shadow.camera.far = 160;
scene.add(moon, moon.target);

const gfx = new Graphics(renderer, scene, camera);
gfx.addShadowLight(moon, 'moon');
// procedural env until the HDRI arrives
scene.environment = makeEnvMap(renderer);
scene.environmentIntensity = 0.8;
const envMap = null; // cars use scene.environment
const world = new World(scene, renderer);
const fx = new Effects(scene);
const debris = new Debris(scene);
const audio = new GameAudio();

// Two fixed spot lights for the player's headlights. Their count never changes,
// so materials never recompile when cars are rebuilt or lamps break.
const SPOT_I = 320;
// warm halogen headlights
const spots = { L: new THREE.SpotLight(0xffcf98, SPOT_I, 170, 0.56, 0.9, 1.2), R: new THREE.SpotLight(0xffcf98, SPOT_I, 170, 0.56, 0.9, 1.2) };
for (const s of Object.values(spots)) {
  s.target = new THREE.Object3D();
  scene.add(s, s.target);
  gfx.addShadowLight(s, 'spot');
}
// soft fill from the camera onto the player's car, and a dim dashboard glow
// for the cockpit view; both always exist so the light count never changes
const fill = new THREE.SpotLight(0xe8d8c4, 0, 18, 0.45, 0.9, 2);
fill.target = new THREE.Object3D();
scene.add(fill, fill.target);
const dash = new THREE.PointLight(0x9fc4ff, 0, 1.6, 2);
scene.add(dash);

// ---------- state ----------
const DAMAGE_SCALE = { real: 1, arcade: 0.45, off: 0 };
const CAMS = [
  { id: 'cockpit', name: 'Из салона' },
  { id: 'chase', name: 'От 3-го лица' },
  { id: 'far', name: 'Дальняя камера' },
  { id: 'hood', name: 'С капота' },
];
const store = {
  get: (k, d) => localStorage.getItem('zimnik.' + k) ?? d,
  set: (k, v) => localStorage.setItem('zimnik.' + k, v),
};
const state = {
  mode: 'menu',
  paused: false,
  carId: CAR_DEFS[store.get('car', 'bmw')] ? store.get('car', 'bmw') : 'bmw',
  damage: store.get('damage', 'real'),
  gfx: QUALITY[store.get('gfx', 'high')] ? store.get('gfx', 'high') : 'high',
  cam: +store.get('cam2', 0) % CAMS.length,
  time: 0,
  dist: 0,
  best: +store.get('best', 0),
  started: false,
  wreckShown: false,
  wreckT: 0,
  hud: true,
};
const colorOf = (id) => store.get('color.' + id, CAR_DEFS[id].color);

const game = {
  scene, world, fx, debris, audio,
  vehicles: [],
  player: null,
  trafficOn: true,
  toast,
  shake: (k) => { cam.shake = Math.max(cam.shake, k); },
  onWrecked: (v) => { if (v.isPlayer) state.wreckT = 0; },
  createVehicle,
  removeVehicle,
};
const traffic = new Traffic(game);

function createVehicle(def, color, isPlayer) {
  const tpl = templates[def.id];
  const model = tpl ? buildModelCar(def, tpl, { color, interior: isPlayer }) : buildCar(def, { color, interior: isPlayer, envMap });
  scene.add(model.root);
  const v = new Vehicle(def, model);
  v.isPlayer = isPlayer;
  v.autoReverse = isPlayer;
  v.damage = new Damage(v, game, DAMAGE_SCALE[state.damage] ?? 1);
  v.proj = { i: 0, s: 0, lat: 0, h: 0 };
  v.vis = { roll: 0, pitch: 0 };
  if (isPlayer) {
    for (const k of ['L', 'R']) {
      const H = model.lights.head[k];
      H.group.add(spots[k], spots[k].target);
      // just ahead of the car's nose so the body never shadows its own beams
      spots[k].position.set(0, 0, Math.max(0.1, model.lay.hl + 0.12 - H.group.position.z));
      spots[k].target.position.set(k === 'L' ? 0.5 : -0.5, -1.5, 24);
      spots[k].intensity = SPOT_I;
      H.spot = spots[k];
    }
  }
  game.vehicles.push(v);
  return v;
}

function removeVehicle(v) {
  const i = game.vehicles.indexOf(v);
  if (i >= 0) game.vehicles.splice(i, 1);
  if (v.isPlayer) for (const s of Object.values(spots)) scene.add(s, s.target);
  scene.remove(v.model.root);
  disposeObject(v.model.root);
}

function spawnPlayerAt(s) {
  const p = game.player;
  const pt = world.pointAt(s, -LANE);
  p.reset(pt.x, pt.z, pt.h);
  p.proj = world.project(p.x, p.z, pt.i);
  syncVehicle(p, 0);
}

function setPlayerCar(id, keepState = false) {
  state.carId = id;
  store.set('car', id);
  const old = game.player;
  const snap = old && keepState ? { x: old.x, z: old.z, yaw: old.yaw, vx: old.vx, vz: old.vz, w: old.w, proj: old.proj } : null;
  if (old) removeVehicle(old);
  const v = createVehicle(CAR_DEFS[id], colorOf(id), true);
  game.player = v;
  if (snap) {
    Object.assign(v, snap);
    syncVehicle(v, 0);
  } else spawnPlayerAt(40);
  cam.inited = false;
}

function newWorld() {
  traffic.clear();
  debris.clear();
  world.reset((Math.random() * 1e9) | 0);
  world.update(0, true);
}

// ---------- input ----------
const keys = new Set();
const touch = { left: 0, right: 0, gas: 0, brake: 0, hb: 0 };
const PREVENT = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];

addEventListener('keydown', (e) => {
  if (PREVENT.includes(e.code)) e.preventDefault();
  audio.init();
  if (e.repeat) return;
  keys.add(e.code);
  if (state.mode === 'menu') {
    if (e.code === 'Enter') startDrive();
    return;
  }
  if (e.code === 'Escape' || e.code === 'KeyP') togglePause();
  if (state.paused) return;
  if (e.code === 'KeyC') nextCam();
  if (e.code === 'KeyR') state.wreckShown ? restartRun() : resetToRoad();
  if (e.code === 'KeyH') toggleHud();
  if (e.code === 'KeyM') setMute(!audio.muted);
  if (e.code === 'KeyF') toggleSmoke();
});
addEventListener('keyup', (e) => keys.delete(e.code));

/* F: light a cigarette (from the driver's seat) or toss it. */
function toggleSmoke() {
  const ck = game.player?.model?.cockpit;
  if (!ck?.rigged) return;
  const was = ck.rigged.smoke.on;
  ck.rigged.toggleSmoke();
  if (!was) toast(state.cam === 0 ? 'Закуриваем… F — выбросить' : 'Закуриваем — видно из салона (C)');
}
setHandsSound((name) => audio.cig(name));
addEventListener('blur', () => {
  keys.clear();
  if (state.mode === 'drive' && !state.paused && !state.wreckShown) togglePause(true);
});

// mouse / touch drag to look around
const look = { active: false, id: null, x: 0, y: 0, last: 0 };
canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'touch' && state.mode === 'drive') return;
  look.active = true;
  look.id = e.pointerId;
  look.x = e.clientX;
  look.y = e.clientY;
  canvas.setPointerCapture(e.pointerId);
  audio.init();
});
canvas.addEventListener('pointermove', (e) => {
  if (!look.active || e.pointerId !== look.id) return;
  const dx = e.clientX - look.x, dy = e.clientY - look.y;
  look.x = e.clientX;
  look.y = e.clientY;
  cam.orbitYaw -= dx * 0.006;
  cam.orbitPitch = clamp(cam.orbitPitch + dy * 0.004, -0.5, 0.9);
  look.last = performance.now();
});
const endLook = (e) => { if (e.pointerId === look.id) { look.active = false; look.last = performance.now(); } };
canvas.addEventListener('pointerup', endLook);
canvas.addEventListener('pointercancel', endLook);
canvas.addEventListener('wheel', (e) => { cam.zoom = clamp(cam.zoom * (e.deltaY > 0 ? 1.08 : 0.92), 0.65, 1.8); }, { passive: true });

for (const btn of document.querySelectorAll('#touch [data-act]')) {
  const act = btn.dataset.act;
  const on = (e) => {
    e.preventDefault();
    audio.init();
    if (act === 'cam') return nextCam();
    if (act === 'pause') return togglePause();
    touch[act] = 1;
    btn.classList.add('on');
  };
  const off = (e) => { e.preventDefault(); touch[act] = 0; btn.classList.remove('on'); };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('pointerleave', off);
}

let padCamLatch = false;
function readInput(dt) {
  const v = game.player, inp = v.input;
  if (state.mode !== 'drive' || state.paused || v.damage.wrecked) {
    inp.throttle = inp.brake = inp.handbrake = 0;
    inp.steer = damp(inp.steer, 0, 8, dt);
    return;
  }
  const k = (...c) => (c.some((x) => keys.has(x)) ? 1 : 0);
  let thr = Math.max(k('KeyW', 'ArrowUp'), touch.gas);
  let brk = Math.max(k('KeyS', 'ArrowDown'), touch.brake);
  let st = Math.max(k('KeyD', 'ArrowRight'), touch.right) - Math.max(k('KeyA', 'ArrowLeft'), touch.left);
  let hb = Math.max(k('Space'), touch.hb);
  let analog = false;
  const pad = navigator.getGamepads ? [...navigator.getGamepads()].find((p) => p && p.connected) : null;
  if (pad) {
    const ax = pad.axes[0] || 0;
    if (Math.abs(ax) > 0.12) { st = ax; analog = true; }
    thr = Math.max(thr, pad.buttons[7]?.value || 0);
    brk = Math.max(brk, pad.buttons[6]?.value || 0);
    hb = Math.max(hb, pad.buttons[0]?.pressed ? 1 : 0);
    const camBtn = pad.buttons[3]?.pressed;
    if (camBtn && !padCamLatch) nextCam();
    padCamLatch = !!camBtn;
  }
  if (analog) inp.steer = st;
  else {
    const rate = st === 0 ? 7 : Math.sign(st) !== Math.sign(inp.steer) ? 9 : 3.2;
    inp.steer += clamp(st - inp.steer, -rate * dt, rate * dt);
  }
  inp.throttle = thr;
  inp.brake = brk;
  inp.handbrake = hb;
  if (!state.started && (thr || brk)) state.started = true;
}

// ---------- simulation ----------
function surface(v) {
  v.proj = world.project(v.x, v.z, v.proj.i);
  const onRoad = Math.abs(v.proj.lat) < ROAD_W / 2 + 0.3;
  const mu = (onRoad ? 0.8 : 0.56 * Math.min(1.25, v.def.offroadF)) * v.def.tireMu;
  return { mu, off: !onRoad };
}

function collide() {
  const vs = game.vehicles;
  for (const v of vs) {
    const r = Math.hypot(v.hw, v.hl) + 0.5;
    const bx = v.x + Math.sin(v.yaw) * v.off, bz = v.z + Math.cos(v.yaw) * v.off;
    world.forTrees(bx, bz, r, (t) => {
      const c = collideCircle(v, t.x, t.z, t.r, 0.12);
      if (c && c.impact > 0) v.damage.hit(c.px, c.pz, c.nx, c.nz, c.impact, 'tree');
    });
    for (const p of world.poles) {
      if (!p.alive || (p.x - bx) ** 2 + (p.z - bz) ** 2 > r * r) continue;
      const c = collideCircle(v, p.x, p.z, 0.08, 0, false);
      if (c) knockPole(v, p, c);
    }
  }
  for (let i = 0; i < vs.length; i++) {
    for (let j = i + 1; j < vs.length; j++) {
      const c = collideVehicles(vs[i], vs[j]);
      if (c && c.impact > 0) {
        vs[i].damage.hit(c.px, c.pz, c.nx, c.nz, c.impact, 'car');
        vs[j].damage.hit(c.px, c.pz, -c.nx, -c.nz, c.impact, 'car');
      }
    }
  }
}

function knockPole(v, p, c) {
  p.alive = false;
  const sp = v.speed;
  const vel = new THREE.Vector3(v.vx * 1.1 - c.nx * 2, 2 + sp * 0.15, v.vz * 1.1 - c.nz * 2);
  debris.add(p.obj, vel, new THREE.Vector3((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 4, (Math.random() - 0.5) * 10));
  v.vx *= 0.97;
  v.vz *= 0.97;
  v.damage.hit(c.px, c.pz, c.nx, c.nz, sp * 0.3, 'pole');
}

function simulate(dt) {
  const SUB = 4, h = dt / SUB;
  const surf = new Map();
  for (const v of game.vehicles) surf.set(v, surface(v));
  for (let s = 0; s < SUB; s++) {
    for (const v of game.vehicles) {
      const su = surf.get(v);
      v.step(h, su.mu, su.off);
    }
    collide();
  }
  for (const v of game.vehicles) {
    v.damage.update(dt);
    const su = surf.get(v);
    const sp = v.speed;
    if ((v.slip > 2.5 && sp > 3) || (su.off && sp > 4)) {
      const m = v.model;
      for (const w of m.wheels) {
        if (w.front && !su.off) continue;
        const p = w.pivot.getWorldPosition(tmpV);
        fx.spray(p.x, p.z, v.vx, v.vz, su.off ? sp * 0.08 : v.slip * 0.25);
      }
    }
  }
  traffic.update(dt);
  const p = game.player;
  if (state.started && !p.damage.wrecked) state.time += dt;
  state.dist = Math.max(state.dist, p.proj.s - state.startS);
}

// ---------- visuals ----------
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
let blink = 0;
function syncVehicle(v, dt) {
  const m = v.model;
  m.root.position.set(v.x, 0, v.z);
  m.root.rotation.y = v.yaw;
  v.vis.roll = damp(v.vis.roll, clamp(v.accLat * 0.011, -0.07, 0.07), 8, dt || 1);
  v.vis.pitch = damp(v.vis.pitch, clamp(-v.accLong * 0.007, -0.05, 0.05), 8, dt || 1);
  m.body.rotation.set(v.vis.pitch, 0, v.vis.roll);
  m.body.position.y = v.surfOff ? Math.sin(performance.now() * 0.02) * 0.01 : 0;
  const bent = v.damage.bent;
  for (const w of m.wheels) {
    w.pivot.rotation.y = w.front ? v.steer : 0;
    w.pivot.rotation.z = bent[w.id] * w.side;
    w.spin.rotation.x = w.front ? v.spin : v.spinR;
  }
  const L = m.lights;
  L.tailMat.emissiveIntensity = v.braking ? 4.5 : 1.1;
  L.revMat.emissiveIntensity = v.reversing && v.vf < 0.5 ? 2 : 0;
  if (L.revs) for (const r of L.revs) r.visible = L.revMat.emissiveIntensity > 0;
  const haz = v.ai?.crashed || v.damage.wrecked;
  L.hazMat.emissiveIntensity = haz && blink % 1 < 0.5 ? 3 : 0;
  if (L.revs) for (const h of L.hazards) h.visible = L.hazMat.emissiveIntensity > 0;
  // headlamp glow only when the lamp actually faces the camera
  if (L.revs) {
    const fwdX = Math.sin(v.yaw), fwdZ = Math.cos(v.yaw);
    const dx = camera.position.x - v.x, dz = camera.position.z - v.z;
    const d = Math.hypot(dx, dz) || 1;
    const facing = THREE.MathUtils.smoothstep((dx * fwdX + dz * fwdZ) / d, 0.55, 0.95);
    const far = THREE.MathUtils.smoothstep(d, 6, 30);
    for (const k of ['L', 'R']) L.head[k].glow.material.opacity = L.head[k].broken ? 0 : facing * (0.25 + 0.6 * far);
  }
  if (v.isPlayer && m.steerWheel) m.steerWheel.rotation.z = -v.steer * 7;
  if (v.isPlayer && m.cockpit) m.cockpit.setSteer(v.steer * 7);
}

const cam = { yaw: 0, inited: false, orbitYaw: 0, orbitPitch: 0, zoom: 1, shake: 0, menuA: 0.6, fov: 65 };
const Y180 = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);
const qTmp = new THREE.Quaternion();
const eTmp = new THREE.Euler();

// let falling snow glow in the player's headlight beams and keep it out of the cabin
function updateSnowLight() {
  const u = world.snow.uniforms, m = game.player.model, L = m.lights.head;
  spots.L.getWorldPosition(u.headL.value);
  spots.R.getWorldPosition(u.headR.value);
  spots.L.target.getWorldPosition(tmpV);
  u.headDir.value.subVectors(tmpV, u.headL.value).normalize();
  u.lightOn.value = (L.L.broken ? 0 : 0.5) + (L.R.broken ? 0 : 0.5);
  m.shell.updateWorldMatrix(true, false);
  u.carInv.value.copy(m.shell.matrixWorld).invert();
  u.carBox.value.set(m.lay.hw - 0.04, (m.def.modelH || 1.45) - 0.03, m.lay.hl - 0.04);
  u.scale.value = (innerHeight * renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
}

function updateCamera(dt) {
  const v = game.player;
  const m = v.model;
  const mode = state.mode === 'menu' ? 'menu' : CAMS[state.cam].id;
  const inside = mode === 'cockpit' || mode === 'hood';
  if (m.interior) m.interior.visible = mode === 'cockpit';
  for (const o of m.steerMeshes || []) o.visible = mode !== 'cockpit';
  for (const k of ['L', 'R']) if (!m.lights.head[k].broken) m.lights.head[k].glow.visible = !inside;

  if (!look.active && performance.now() - look.last > 1400) {
    cam.orbitYaw = damp(wrapAngle(cam.orbitYaw), 0, 2.5, dt);
    cam.orbitPitch = damp(cam.orbitPitch, 0, 2.5, dt);
  }
  let fov = 65;
  if (mode === 'menu') {
    cam.menuA += dt * 0.22;
    const a = cam.menuA + cam.orbitYaw + v.yaw;
    const d = 7.2 * cam.zoom;
    camera.position.set(v.x + Math.sin(a) * d, 1.6 + cam.orbitPitch * 3 + 0.4, v.z + Math.cos(a) * d);
    camera.lookAt(v.x, 0.75, v.z);
    fov = 45;
  } else if (mode === 'chase' || mode === 'far') {
    const far = mode === 'far';
    let target = v.yaw;
    if (v.speed > 2 && v.vf > 0) target = v.yaw + wrapAngle(Math.atan2(v.vx, v.vz) - v.yaw) * 0.5;
    if (!cam.inited) { cam.yaw = target; cam.inited = true; }
    cam.yaw = dampAngle(cam.yaw, target, 4.5, dt);
    const yaw = cam.yaw + cam.orbitYaw;
    const pitch = (far ? 0.3 : 0.26) + cam.orbitPitch;
    let d = (far ? 9.8 : 4.6 + v.def.L * 0.28) * cam.zoom;
    // pull the camera in when a tree stands between it and the car
    for (let k = 0; k < 6; k++) {
      const cx = v.x - Math.sin(yaw) * d * Math.cos(pitch), cz = v.z - Math.cos(yaw) * d * Math.cos(pitch);
      let blocked = false;
      world.forTrees(cx, cz, 2.5, (t) => { if ((t.x - cx) ** 2 + (t.z - cz) ** 2 < (t.r * 9) ** 2) blocked = true; });
      if (!blocked || d < 2.5) break;
      d *= 0.78;
    }
    cam.dist = cam.dist ? (d < cam.dist ? d : damp(cam.dist, d, 2, dt)) : d;
    d = cam.dist;
    camera.position.set(
      v.x - Math.sin(yaw) * d * Math.cos(pitch),
      Math.max(0.45, 0.6 + d * Math.sin(pitch)),
      v.z - Math.cos(yaw) * d * Math.cos(pitch),
    );
    camera.lookAt(v.x + Math.sin(yaw) * 2.2, 1.0, v.z + Math.cos(yaw) * 2.2);
    fov = 62 + Math.min(16, v.speed * 0.32);
  } else {
    tmpV.copy(mode === 'hood' ? m.hoodCam : m.eye || m.hoodCam);
    m.shell.localToWorld(tmpV);
    camera.position.copy(tmpV);
    m.body.getWorldQuaternion(qTmp);
    camera.quaternion.copy(qTmp).multiply(Y180);
    // a slight nod when the cigarette comes up to the lips, so the hand stays in view
    const sm = mode === 'cockpit' ? m.cockpit?.rigged?.smoke : null;
    cam.nod = damp(cam.nod || 0, sm?.on ? Math.max(0, sm.reach) * 0.17 : 0, 5, dt || 1 / 60);
    eTmp.set(-cam.orbitPitch * 0.6 - (mode === 'cockpit' ? 0.04 : 0.02) - cam.nod, cam.orbitYaw, 0, 'YXZ');
    camera.quaternion.multiply(qTmp.setFromEuler(eTmp));
    fov = (mode === 'cockpit' ? 58 : 66) + Math.min(8, v.speed * 0.16);
  }
  // from above the camera, so its highlight lands on the roof, not the boot lid
  fill.position.copy(camera.position).y += 4;
  fill.target.position.set(v.x, 0.7, v.z);
  fill.intensity = inside ? 0 : mode === 'menu' ? 12 : 40;
  if (m.cockpit) {
    const ck = m.cockpit;
    ck.update(dt);
    ck.fill.intensity = mode === 'cockpit' ? 0.55 : 0;
    ck.cluster.t -= dt;
    if (mode === 'cockpit' && ck.cluster.t <= 0) {
      ck.cluster.t = 1 / 30;
      const D = v.damage;
      ck.cluster.draw(Math.abs(v.vf) * 3.6, v.rpm, String(v.gear), 0.78 - Math.min(0.6, state.dist / 60000), 0.48 + (1 - D.engine / 100) * 0.5,
        { brake: !!v.input.handbrake || v.speed < 0.3, engine: D.engine < 55, battery: D.engine <= 0 });
    }
  }
  if (mode === 'cockpit' && !m.cockpit) {
    tmpV.copy(m.eye).add(tmpV2.set(0, -0.25, 0.45));
    m.shell.localToWorld(tmpV);
    dash.position.copy(tmpV);
    dash.intensity = 0.35;
  } else dash.intensity = 0;
  if (cam.shake > 0.001) {
    const s = cam.shake * 0.25;
    camera.position.x += (Math.random() - 0.5) * s;
    camera.position.y += (Math.random() - 0.5) * s;
    camera.position.z += (Math.random() - 0.5) * s;
    cam.shake = damp(cam.shake, 0, 6, dt);
  }
  cam.fov = damp(cam.fov, fov, 4, dt);
  if (Math.abs(camera.fov - cam.fov) > 0.05) {
    camera.fov = cam.fov;
    camera.updateProjectionMatrix();
  }
}

function nextCam() {
  state.cam = (state.cam + 1) % CAMS.length;
  store.set('cam2', state.cam);
  cam.inited = false;
  cam.orbitYaw = cam.orbitPitch = 0;
  $('hud-cam').textContent = CAMS[state.cam].name;
  toast(CAMS[state.cam].name);
}

// ---------- UI ----------
const $ = (id) => document.getElementById(id);
let toastT = 0;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  toastT = 2.2;
}

function buildMenu() {
  const list = $('car-list');
  list.innerHTML = '';
  for (const id of CAR_ORDER) {
    const d = CAR_DEFS[id];
    const bar = (label, val) => `<div class="stat"><span>${label}</span><i><b style="width:${Math.round(val * 100)}%"></b></i></div>`;
    const el = document.createElement('button');
    el.className = 'car-card';
    el.dataset.id = id;
    el.innerHTML = `<div class="cc-head"><div class="cc-name">${d.name}</div><div class="cc-sub">${d.sub}</div></div>
      <div class="cc-tags"><span>${d.hp} л.с.</span><span>${d.driveLabel}</span><span>${d.mass} кг</span></div>
      ${bar('Мощность', d.stats.power)}${bar('Управляемость', d.stats.handling)}${bar('По снегу', d.stats.offroad)}`;
    el.addEventListener('click', () => {
      if (state.carId !== id) setPlayerCar(id);
      refreshMenu();
    });
    list.append(el);
  }
  for (const b of document.querySelectorAll('#opt-damage button')) {
    b.addEventListener('click', () => {
      state.damage = b.dataset.v;
      store.set('damage', state.damage);
      for (const v of game.vehicles) v.damage.scale = DAMAGE_SCALE[state.damage];
      refreshMenu();
    });
  }
  for (const b of document.querySelectorAll('#opt-gfx button')) {
    b.addEventListener('click', () => {
      state.gfx = b.dataset.v;
      store.set('gfx', state.gfx);
      gfx.setQuality(state.gfx);
      resize();
      refreshMenu();
    });
  }
  refreshMenu();
}

function refreshMenu() {
  for (const el of document.querySelectorAll('.car-card')) el.classList.toggle('sel', el.dataset.id === state.carId);
  for (const b of document.querySelectorAll('#opt-damage button')) b.classList.toggle('sel', b.dataset.v === state.damage);
  for (const b of document.querySelectorAll('#opt-gfx button')) b.classList.toggle('sel', b.dataset.v === state.gfx);
  const sw = $('swatches');
  sw.innerHTML = '';
  for (const c of CAR_DEFS[state.carId].palette) {
    const b = document.createElement('button');
    b.className = 'swatch' + (c === colorOf(state.carId) ? ' sel' : '');
    b.style.background = c;
    b.title = c;
    b.addEventListener('click', () => {
      store.set('color.' + state.carId, c);
      setPlayerCar(state.carId);
      refreshMenu();
    });
    sw.append(b);
  }
  $('menu-best').textContent = fmtDist(state.best);
}

function showOnly(id) {
  for (const o of ['menu', 'pause', 'wreck']) $(o).classList.toggle('hidden', o !== id);
}

function startDrive() {
  audio.init();
  state.mode = 'drive';
  state.paused = false;
  state.time = 0;
  state.dist = 0;
  state.started = false;
  state.wreckShown = false;
  state.startS = game.player.proj.s;
  camera.clearViewOffset();
  cam.inited = false;
  cam.orbitYaw = cam.orbitPitch = 0;
  cam.zoom = 1;
  showOnly(null);
  $('hud').classList.toggle('hidden', !state.hud);
  $('touch').classList.toggle('hidden', !isTouch);
  $('hud-cam').textContent = CAMS[state.cam].name;
  toast('W — газ · C — камера · F — закурить · Esc — пауза');
}

function saveBest() {
  if (state.dist > state.best) {
    state.best = state.dist;
    store.set('best', Math.floor(state.best));
  }
}

function toGarage() {
  saveBest();
  state.mode = 'menu';
  state.paused = false;
  state.wreckShown = false;
  audio.silence();
  newWorld();
  setPlayerCar(state.carId);
  showOnly('menu');
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  refreshMenu();
  applyMenuOffset();
}

function restartRun() {
  saveBest();
  newWorld();
  setPlayerCar(state.carId);
  startDrive();
}

function resetToRoad() {
  const p = game.player;
  if (p.damage.wrecked) return;
  const s = Math.max(10, p.proj.s);
  spawnPlayerAt(s);
  cam.inited = false;
  toast('Вернулись на дорогу');
}

function repairCar() {
  setPlayerCar(state.carId, true);
  toast('Машина отремонтирована');
}

function togglePause(force) {
  if (state.mode !== 'drive' || state.wreckShown) return;
  state.paused = force === true ? true : !state.paused;
  showOnly(state.paused ? 'pause' : null);
  if (state.paused) {
    audio.silence();
    $('btn-cam').textContent = 'Камера: ' + CAMS[state.cam].name;
    $('btn-mute').textContent = 'Звук: ' + (audio.muted ? 'выкл' : 'вкл');
  }
}

function setMute(m) {
  audio.setMuted(m);
  $('btn-mute').textContent = 'Звук: ' + (m ? 'выкл' : 'вкл');
  toast(m ? 'Звук выключен' : 'Звук включён');
}

function toggleHud() {
  state.hud = !state.hud;
  $('hud').classList.toggle('hidden', !state.hud);
}

$('btn-start').addEventListener('click', startDrive);
$('btn-resume').addEventListener('click', () => togglePause());
$('btn-repair').addEventListener('click', () => { repairCar(); togglePause(); });
$('btn-road').addEventListener('click', () => { resetToRoad(); togglePause(); });
$('btn-cam').addEventListener('click', () => { nextCam(); $('btn-cam').textContent = 'Камера: ' + CAMS[state.cam].name; });
$('btn-mute').addEventListener('click', () => setMute(!audio.muted));
$('btn-garage').addEventListener('click', toGarage);
$('btn-retry').addEventListener('click', restartRun);
$('btn-garage2').addEventListener('click', toGarage);

const ZONE_COL = (v) => {
  const t = clamp(v / 100, 0, 1);
  const h = 120 - t * 120;
  return `hsl(${h}, 75%, ${55 - t * 10}%)`;
};
let hudT = 0;
function updateHud(dt) {
  if (toastT > 0) {
    toastT -= dt;
    if (toastT <= 0) $('toast').classList.remove('show');
  }
  if (state.mode !== 'drive') return;
  hudT -= dt;
  if (hudT > 0) return;
  hudT = 0.08;
  const p = game.player, D = p.damage;
  $('hud-speed').textContent = Math.round(Math.abs(p.vf) * 3.6);
  $('hud-gear').textContent = p.gear;
  $('hud-dist').textContent = fmtDist(state.dist);
  $('hud-best').textContent = fmtDist(Math.max(state.best, state.dist));
  $('hud-time').textContent = fmtTime(state.time);
  for (const z of ['front', 'rear', 'left', 'right']) $('z-' + z).setAttribute('fill', ZONE_COL(D.zones[z]));
  $('dmg-engine').textContent = Math.round(D.engine) + '%';
  $('dmg-engine').style.color = ZONE_COL(100 - D.engine);
  $('dmg-body').textContent = Math.round(D.bodyPct) + '%';
  $('dmg-panel').classList.toggle('off', state.damage === 'off');
  if (p.model.cluster && CAMS[state.cam].id === 'cockpit') drawCluster(p.model, Math.abs(p.vf) * 3.6, p.rpm, p.def.redline, p.gear);

}

function applyMenuOffset() {
  if (state.mode === 'menu' && innerWidth > 900) camera.setViewOffset(innerWidth, innerHeight, -innerWidth * 0.17, 0, innerWidth, innerHeight);
  else camera.clearViewOffset();
}

function resize() {
  gfx.resize();
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  fx.setScale((innerHeight * renderer.getPixelRatio()) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2)));
  applyMenuOffset();
}
addEventListener('resize', resize);

const isTouch = matchMedia('(pointer: coarse)').matches;

// ---------- rear-view mirror ----------
const mirrorRT = new THREE.WebGLRenderTarget(384, 112, { type: THREE.HalfFloatType });
mirrorRT.texture.wrapS = THREE.RepeatWrapping;
mirrorRT.texture.repeat.x = -1;
mirrorRT.texture.offset.x = 1;
const mirrorCam = new THREE.PerspectiveCamera(20, 384 / 112, 0.08, 400);
let mirrorFrame = 0;
function renderMirror() {
  const m = game.player.model, ck = m.cockpit;
  if (!ck || state.mode !== 'drive' || CAMS[state.cam].id !== 'cockpit' || !gfx.q.shadows) {
    if (ck) ck.mirrorGlass.material.map = null;
    return;
  }
  if (ck.mirrorGlass.material.map !== mirrorRT.texture) {
    ck.mirrorGlass.material.map = mirrorRT.texture;
    ck.mirrorGlass.material.color.setScalar(0.85);
    ck.mirrorGlass.material.needsUpdate = true;
  }
  if (mirrorFrame++ % 2) return;
  ck.mirror.getWorldPosition(mirrorCam.position);
  m.body.getWorldQuaternion(mirrorCam.quaternion);
  mirrorCam.rotateX(-0.05);
  const auto = renderer.shadowMap.autoUpdate;
  renderer.shadowMap.autoUpdate = false;
  renderer.setRenderTarget(mirrorRT);
  renderer.render(scene, mirrorCam);
  renderer.setRenderTarget(null);
  renderer.shadowMap.autoUpdate = auto;
}

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  tick(dt);
  renderMirror();
  gfx.render(dt);
}

function tick(dt) {
  blink += dt * 1.6;
  const p = game.player;
  readInput(dt);
  if (state.mode === 'drive' && !state.paused) {
    simulate(dt);
    if (p.damage.wrecked && !state.wreckShown) {
      state.wreckT += dt;
      if (state.wreckT > 2.5 || (state.wreckT > 1 && p.speed < 1)) {
        state.wreckShown = true;
        saveBest();
        $('wreck-dist').textContent = fmtDist(state.dist);
        showOnly('wreck');
      }
    }
  } else if (state.mode === 'menu') {
    for (const v of game.vehicles) v.damage.update(dt);
  }
  if (!state.paused) {
    for (const v of game.vehicles) syncVehicle(v, dt);
    fx.update(dt);
    debris.update(dt, p.x, p.z);
  }
  world.update(p.proj.i);
  // moon shadow box follows the player, snapped to texels to avoid shimmering
  const snap = 90 / 2048;
  const mx = Math.round(p.x / snap) * snap, mz = Math.round(p.z / snap) * snap;
  moon.target.position.set(mx, 0, mz);
  moon.position.set(mx + MOON_DIR.x * 80, MOON_DIR.y * 80, mz + MOON_DIR.z * 80);
  updateCamera(dt);
  updateSnowLight();
  world.updateAmbient(state.paused ? 0 : dt, camera.position);
  if (state.mode === 'drive' && !state.paused) {
    const off = Math.abs(p.proj.lat) > ROAD_W / 2 + 0.3;
    audio.engine(p.rpm, p.input.throttle, p.def.cyl, p.speed, p.slip, off, !p.damage.wrecked, p.def.redline);
  }
  updateHud(dt);
}

// ---------- boot ----------
async function boot() {
  const bootEl = $('boot');
  bootEl.textContent = 'Загрузка неба и моделей…';
  gfx.setQuality(state.gfx);
  await Promise.all([
    gfx.loadSky('assets/hdri/night_sky_2k.hdr', { background: 0, env: 0.12 }).catch((e) => console.warn('HDRI', e)),
    loadHands().catch((e) => console.warn('hands', e)),
    loadCarModels(CAR_ORDER, CAR_DEFS).then((t) => { for (const tpl of Object.values(t)) prewarmDents(tpl.fit); }).catch((e) => console.warn('models', e)),
  ]);
  newWorld();
  setPlayerCar(state.carId);
  buildMenu();
  resize();
  showOnly('menu');
  bootEl.remove();
  // handy for debugging from the console: zimnik.tick(1/60) advances one frame
  window.zimnik = { game, state, scene, camera, renderer, gfx, tick, keys, cam, renderMirror, restartRun };
  requestAnimationFrame(frame);
}
boot();
