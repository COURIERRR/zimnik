import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { canvasTex, markShared } from './util.js';

/*
 * Rigged first-person arms (CC BY 4.0, David Fischer, see CREDITS.md).
 *
 * Both hands are glued to the rim and turn with it. When a hand has gone too
 * far round, it lets go and re-grips further back (hand over hand), the way a
 * driver feeds the wheel. Fingers and thumb curl round the rim and a two-bone
 * IK bends each arm from a fixed shoulder.
 *
 * Press F to smoke: the left hand moves to the top of the wheel and steers
 * alone, the right hand brings a cigarette up, lights it, takes drags (the
 * ember flares) and rests it by the wheel, smoke curling off the tip.
 */

let template = null;
let playSound = () => {};

export async function loadHands(url = 'assets/models/hands.glb') {
  const gltf = await new GLTFLoader().loadAsync(url);
  template = gltf.scene;
  return template;
}

export const setHandsSound = (fn) => { playSound = fn; };

const key = (name) => name.replace(/_\d+$/, '');
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const ease = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

/* Recolour by skin weights: hand bones get glove leather, the rest a sleeve. */
function gloveColours(mesh) {
  const g = mesh.geometry;
  const idx = g.attributes.skinIndex, wt = g.attributes.skinWeight;
  const bones = mesh.skeleton.bones;
  const isHand = bones.map((b) => /hand|palm|f_|thumb/.test(key(b.name)));
  const glove = new THREE.Color(0x1f2023), sleeve = new THREE.Color(0x17191d), c = new THREE.Color();
  const col = new Float32Array(idx.count * 3);
  for (let i = 0; i < idx.count; i++) {
    let h = 0;
    for (let k = 0; k < 4; k++) if (isHand[idx.getComponent(i, k)]) h += wt.getComponent(i, k);
    c.copy(sleeve).lerp(glove, THREE.MathUtils.smoothstep(h, 0.35, 0.65));
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

const FINGERS = ['index', 'middle', 'ring', 'pinky'];

// rim angles in holder space: 0 = driver's right (3 o'clock), pi/2 = top
const HOME = { R: 0.8, L: Math.PI - 0.8 };
const TOP = Math.PI / 2 + 0.06;
const REACH = 1.3; // how far round a hand follows the wheel before it re-grips
const MOVE_T = 0.32;

/*
 * holder: wheel frame: origin at the centre, wheel plane XY, +Z to the driver,
 *         +X to the driver's right
 * parent: car-space group the arms (and the smoke) are added to
 */
export function buildRiggedHands({ holder, parent, R, tube }) {
  if (!template) return null;
  const rig = cloneSkinned(template);
  rig.scale.setScalar(0.01); // the rig is authored in centimetres
  const material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.48, metalness: 0, sheen: 0.6, sheenColor: new THREE.Color(0x9aa2ae), sheenRoughness: 0.4 });
  rig.traverse((o) => {
    if (o.isSkinnedMesh) {
      o.frustumCulled = false;
      o.castShadow = false;
      if (o.geometry.attributes.skinIndex) {
        o.geometry = o.geometry.clone();
        gloveColours(o);
      }
      o.material = material;
    }
  });
  const B = {};
  rig.traverse((o) => { if (o.isBone) B[key(o.name)] = o; });

  // rest pose, measured before the rig is parented (so world = rig space, in metres)
  rig.updateWorldMatrix(true, true);
  const wp = (n) => B[n].getWorldPosition(V());
  const restQ = {};
  for (const n in B) restQ[n] = B[n].getWorldQuaternion(Q());
  const sides = { R: 1, L: -1 };
  const arm = {};
  for (const s of ['R', 'L']) {
    const up = wp(`upper_arm${s}`), el = wp(`forearm${s}`), wr = wp(`forearm${s}_end`);
    const hand = wp(`hand${s}`);
    // rest hand frame: fingers, knuckle line towards the thumb, back of the hand
    const F = wp(`f_middle01${s}`).sub(hand).normalize();
    const T = wp(`f_index01${s}`).sub(wp(`f_pinky01${s}`)).normalize();
    const Bk = V().crossVectors(F, T).normalize();
    if (Bk.y < 0) Bk.negate(); // palms face down in the rest pose
    T.crossVectors(Bk, F).normalize();
    arm[s] = {
      a: up.distanceTo(el), b: el.distanceTo(wr),
      palm: wp(`f_middle01${s}`).distanceTo(hand),
      restFrame: new THREE.Matrix4().makeBasis(F, T, Bk),
      restHandQ: restQ[`hand${s}`].clone(),
    };
  }
  const restMid = wp('upper_armR').add(wp('upper_armL')).multiplyScalar(0.5);
  parent.add(rig);
  for (const n in B) { B[n].userData.q0 = B[n].quaternion.clone(); B[n].userData.p0 = B[n].position.clone(); }
  const rigQ = Q();
  const rigRot = new THREE.Matrix4();

  const _m = new THREE.Matrix4(), _q = Q(), _q2 = Q(), _v2 = V(), _pw = Q();
  const setWorldQuat = (bone, q) => {
    bone.parent.getWorldQuaternion(_pw);
    bone.quaternion.copy(_pw.invert()).multiply(q);
    bone.updateWorldMatrix(false, true);
  };
  const setWorldPos = (bone, p) => {
    bone.parent.updateWorldMatrix(true, false);
    bone.position.copy(bone.parent.worldToLocal(_v2.copy(p)));
    bone.updateWorldMatrix(false, true);
  };
  // turn a bone so its +Y points along dir, with the smallest change from rest
  const aim = (name, dir) => {
    const rq = Q().multiplyQuaternions(rigQ, restQ[name]);
    const restY = V(0, 1, 0).applyQuaternion(rq);
    _q.setFromUnitVectors(restY, dir).multiply(rq);
    setWorldQuat(B[name], _q);
  };

  // holder space <-> world
  const ho = (v) => holder.localToWorld(v.clone());
  const hd = (v) => v.clone().transformDirection(holder.matrixWorld);

  const pose = { roll: 0.9, curl: [1.0, 1.05, 0.65], thumb: [0.15, 0.35, 0.3] };

  /* Hand on the rim at angle phi (holder space), lifted off by `lift` (0..1). */
  function gripFrame(s, phi, lift) {
    const sx = sides[s];
    const th = s === 'R' ? phi : Math.PI - phi;
    const r = V(Math.cos(th), Math.sin(th), 0);
    const t = V(-Math.sin(th), Math.cos(th), 0);
    const z = V(0, 0, 1);
    const back = r.clone().multiplyScalar(Math.cos(pose.roll)).addScaledVector(z, Math.sin(pose.roll));
    const fing = V().crossVectors(t, back).normalize();
    const wrist = r.clone().multiplyScalar(R).addScaledVector(back, tube + 0.016).addScaledVector(fing, -arm[s].palm * 0.62);
    // a hand changing grip comes off the rim towards the driver
    wrist.addScaledVector(back, lift * 0.045).addScaledVector(z, lift * 0.05);
    for (const v of [wrist, back, fing]) v.x *= sx;
    return { w: wrist, F: fing, Bk: back };
  }

  /* Blend two holder-space hand frames. */
  function mixFrame(a, b, k) {
    const F = a.F.clone().lerp(b.F, k).normalize();
    const Bk = a.Bk.clone().lerp(b.Bk, k);
    Bk.addScaledVector(F, -Bk.dot(F)).normalize();
    return { w: a.w.clone().lerp(b.w, k), F, Bk };
  }

  const SHOULDER = { R: V(0.21, -0.2, 0.36), L: V(-0.21, -0.2, 0.36) };

  /* Pose one arm: wrist and hand frame in holder space, finger curl per joint. */
  function placeHand(s, fr, curl, thumb, spreadOpen = 0, shoulder = SHOULDER[s]) {
    const sx = sides[s];
    const A = arm[s];
    const W = ho(fr.w);
    const F = hd(fr.F), Bk = hd(fr.Bk);
    const T = V().crossVectors(Bk, F).normalize();

    // two-bone arm from the shoulder, elbow pointing down and out
    const S = ho(shoulder);
    const d = W.clone().sub(S);
    let len = d.length();
    const dir = d.clone().divideScalar(len);
    len = Math.min(len, (A.a + A.b) * 0.999);
    const x = (A.a * A.a - A.b * A.b + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, A.a * A.a - x * x));
    const pole = ho(V(sx * 0.45, -0.5, 0.2)).sub(S);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const E = S.clone().addScaledVector(dir, x).addScaledVector(pole, h);
    const Wr = S.clone().addScaledVector(dir, len);
    setWorldPos(B[`upper_arm${s}`], S);
    aim(`upper_arm${s}`, E.clone().sub(S).normalize());
    setWorldPos(B[`forearm${s}`], E);
    aim(`forearm${s}`, Wr.clone().sub(E).normalize());
    setWorldPos(B[`forearm${s}001`], Wr);

    // hand: rotate the rest frame onto the target frame
    const restWorld = rigRot.clone().multiply(A.restFrame);
    _m.makeBasis(F, T, Bk).multiply(restWorld.invert());
    _q2.setFromRotationMatrix(_m);
    setWorldQuat(B[`hand${s}`], _q2.multiply(Q().multiplyQuaternions(rigQ, A.restHandQ)));

    // fingers: curl each joint towards the palm
    const curlBone = (name, ang) => {
      const b = B[name];
      const fy = V(0, 1, 0).applyQuaternion(b.getWorldQuaternion(_q));
      const axis = V().crossVectors(Bk, fy).normalize();
      _q2.setFromAxisAngle(axis, ang).multiply(_q);
      setWorldQuat(b, _q2);
    };
    for (const f of FINGERS) {
      const c = Array.isArray(curl[0]) ? curl[FINGERS.indexOf(f)] : curl;
      const spread = Array.isArray(curl[0]) ? 1 : f === 'index' ? 0.92 : f === 'pinky' ? 1.08 : 1;
      for (let j = 0; j < 3; j++) curlBone(`f_${f}0${j + 1}${s}`, c[j] * spread * (1 - spreadOpen));
    }
    for (let j = 0; j < 3; j++) curlBone(`thumb0${j + 1}${s}`, thumb[j] * (1 - spreadOpen * 0.6));
    return { F, Bk };
  }

  // ---------------- hand over hand on the rim ----------------
  const hs = {
    R: { mode: 'grip', off: 0, phi: HOME.R, t: 0, from: 0, to: 0, lift: 0, idle: 0 },
    L: { mode: 'grip', off: 0, phi: HOME.L, t: 0, from: 0, to: 0, lift: 0, idle: 0 },
  };
  let lastA = 0, inited = false;
  const homeOf = (s) => (s === 'L' && smoke.on ? TOP : HOME[s]);
  const other = (s) => (s === 'R' ? 'L' : 'R');
  function startMove(s, to) {
    const st = hs[s];
    st.mode = 'move';
    st.t = 0;
    st.from = st.phi;
    st.to = to;
  }
  function stepGrip(s, a, dt, onWheel) {
    const st = hs[s];
    const home = homeOf(s);
    if (st.mode === 'grip') {
      st.phi = a + st.off;
      st.lift = 0;
      if (!onWheel) return;
      const dev = st.phi - home;
      const busy = hs[other(s)].mode === 'move';
      const spin = Math.abs(a - lastA) / Math.max(dt, 1e-3);
      const reach = s === 'L' && smoke.on ? REACH + 0.25 : REACH;
      if (Math.abs(dev) > reach && (!busy || Math.abs(dev) > reach + 0.5)) {
        // let go and take the rim again further back, ready for more turn
        startMove(s, home - Math.sign(dev) * 0.4);
      } else if (Math.abs(dev) > 0.35 && spin < 0.3) {
        // wheel held still: settle the hand back to its usual place
        st.idle += dt;
        if (st.idle > 0.55 && !busy) { st.idle = 0; startMove(s, home); }
      } else st.idle = 0;
    }
    if (st.mode === 'move') {
      st.t += dt / MOVE_T;
      const k = ease(clamp01(st.t));
      st.phi = st.from + (st.to - st.from) * k;
      st.lift = Math.sin(Math.PI * clamp01(st.t));
      if (st.t >= 1) {
        st.mode = 'grip';
        st.off = st.to - a;
        st.lift = 0;
      }
    }
  }

  // ---------------- cigarette and smoke ----------------
  const cig = buildCigarette();
  parent.add(cig.group);
  cig.group.visible = false;
  const puffs = new SmokePuffs(parent);
  const flameLight = new THREE.PointLight(0xff9a48, 0, 1.4, 2);
  const emberLight = new THREE.PointLight(0xff7a30, 0, 0.35, 2);
  parent.add(flameLight, emberLight);

  const smoke = {
    on: false, phase: 'off', t: 0, wait: 0, burnt: 0, drags: 0, reach: 0, free: 0, ember: 0, flame: 0, exhaleT: -1,
  };
  // smoking poses, laid out in car space (+Z forward, +X left, eye = camera) and
  // turned into holder space once the eye is known
  let REST = null, MOUTH = null, TOSS = null;
  const cfg = { rest: [-0.13, 0.04, -0.12], restF: [0.35, 0.55, 0.75], restB: [-0.8, 0.35, 0.2], mouth: [-0.01, -0.085, 0.04] };
  function smokePoses(eye) {
    holder.updateMatrix();
    const inv = holder.matrix.clone().invert();
    const toH = (w, F, Bk) => {
      F = F.normalize();
      Bk = Bk.addScaledVector(F, -Bk.dot(F)).normalize();
      return { w: w.applyMatrix4(inv), F: F.transformDirection(inv), Bk: Bk.transformDirection(inv) };
    };
    const wheel = holder.position.clone();
    // resting low by the right of the wheel, the cigarette pointing up and out
    REST = toH(wheel.clone().add(V(...cfg.rest)), V(...cfg.restF), V(...cfg.restB));
    // palm to the face: filter at the lips, the burning end out in front
    const mouth = eye.clone().add(V(...cfg.mouth));
    const F = V(0.45, 0.85, 0.15).normalize();
    const Bk = V(-0.15, 0.05, 1);
    Bk.addScaledVector(F, -Bk.dot(F)).normalize();
    const dir = Bk.clone().multiplyScalar(0.85).addScaledVector(F, 0.45).normalize();
    MOUTH = toH(mouth.clone().addScaledVector(dir, 0.03).addScaledVector(F, -0.11), F, Bk);
    TOSS = toH(wheel.clone().add(V(-0.38, -0.32, -0.2)), V(0.3, 0.2, 0.9), V(-0.9, 0.3, 0.1));
  }
  const CIG_CURL = [[0.25, 0.25, 0.1], [0.3, 0.3, 0.12], [1.0, 1.1, 0.7], [1.05, 1.15, 0.7]];
  const CIG_THUMB = [0.35, 0.5, 0.3];

  function toggleSmoke() {
    if (!smoke.on) {
      Object.assign(smoke, { on: true, phase: 'light', t: 0, burnt: 0, drags: 0, exhaleT: -1 });
      cig.group.visible = true;
      cig.setBurn(0, false);
      startMove('L', TOP);
    } else if (smoke.phase !== 'toss') {
      smoke.phase = 'toss';
      smoke.t = 0;
    }
  }

  function updateSmoke(dt) {
    if (!smoke.on) {
      smoke.free = Math.max(0, smoke.free - dt / 0.5);
      return;
    }
    smoke.t += dt;
    smoke.free = Math.min(1, smoke.free + dt / 0.5);
    const T = smoke.t;
    let reach = 0, ember = smoke.burnt > 0 || smoke.phase !== 'light' ? 0.35 : 0;
    smoke.flame = 0;
    if (smoke.phase === 'light') {
      // bring it to the lips, strike the lighter, puff it alight, lower it
      reach = T < 0.7 ? ease(T / 0.7) : T < 2.5 ? 1 : 1 - ease(clamp01((T - 2.5) / 0.6));
      if (T > 0.75 && T < 2.1) smoke.flame = 1;
      if (T > 0.75 && !smoke.clicked) { smoke.clicked = true; playSound('lighter'); }
      if (T > 1.5) ember = T < 2.4 ? 1 : 0.35;
      if (T > 1.55 && !smoke.inhaled) { smoke.inhaled = true; playSound('inhale'); }
      if (T > 3.1) { smoke.phase = 'idle'; smoke.t = 0; smoke.wait = 2.5; smoke.clicked = smoke.inhaled = false; smoke.exhaleT = 0; }
    } else if (smoke.phase === 'idle') {
      // a little sway while it rests by the wheel
      reach = 0.03 * Math.sin(T * 1.7);
      if (T > smoke.wait) { smoke.phase = 'drag'; smoke.t = 0; }
    } else if (smoke.phase === 'drag') {
      reach = T < 0.75 ? ease(T / 0.75) : T < 2.0 ? 1 : 1 - ease(clamp01((T - 2.0) / 0.7));
      ember = T > 0.8 && T < 2.0 ? 1 : 0.35;
      if (T > 0.8 && !smoke.inhaled) { smoke.inhaled = true; playSound('inhale'); }
      smoke.burnt = Math.min(1, smoke.burnt + (T > 0.8 && T < 2.0 ? dt * 0.1 : 0));
      if (T > 2.7) {
        smoke.drags++;
        smoke.inhaled = false;
        smoke.exhaleT = 0;
        smoke.phase = smoke.burnt >= 0.95 || smoke.drags >= 7 ? 'toss' : 'idle';
        smoke.t = 0;
        smoke.wait = 4 + Math.random() * 5;
      }
    } else if (smoke.phase === 'toss') {
      // flick the butt out of the window gap and take the wheel again
      reach = -Math.sin(Math.PI * clamp01(T / 0.6));
      ember = 0.3;
      if (T > 0.45) cig.group.visible = false;
      if (T > 0.6) {
        smoke.on = false;
        smoke.phase = 'off';
        hs.R.mode = 'grip';
        startMove('R', HOME.R);
        startMove('L', HOME.L);
      }
    }
    smoke.reach = reach;
    smoke.ember += (ember - smoke.ember) * Math.min(1, dt * 6);
    smoke.burnt = Math.min(1, smoke.burnt + dt * 0.004);
    cig.level = smoke.ember;
    cig.setBurn(smoke.burnt, smoke.ember > 0.05);
  }

  const _tip = V(), _mouth = V();
  return {
    rig, pose, smoke, hs, cfg,
    eye: null,
    resetPoses() { REST = null; },
    toggleSmoke,
    update(a = 0, dt = 1 / 60) {
      dt = Math.min(dt, 0.1);
      if (!inited) { lastA = a; inited = true; }
      updateSmoke(dt);
      const free = smoke.free;
      stepGrip('L', a, dt, true);
      stepGrip('R', a, dt, free < 0.01 && !smoke.on);
      lastA = a;

      puffs.update(dt);
      if (!rig.parent || !rig.parent.visible) return;
      rig.updateWorldMatrix(true, true);
      holder.updateWorldMatrix(true, false);
      // keep the rest shoulders where the IK shoulders are, so the skin never stretches across the cabin
      rig.position.copy(rig.parent.worldToLocal(ho(V(0, -0.2, 0.36)))).sub(restMid);
      for (const n in B) { B[n].quaternion.copy(B[n].userData.q0); B[n].position.copy(B[n].userData.p0); }
      rig.updateWorldMatrix(true, true);
      rig.getWorldQuaternion(rigQ);
      rigRot.makeRotationFromQuaternion(rigQ);

      const gL = gripFrame('L', hs.L.phi, hs.L.lift);
      placeHand('L', gL, pose.curl, pose.thumb, hs.L.lift * 0.7);

      const gR = gripFrame('R', hs.R.phi, hs.R.lift);
      if (free <= 0) {
        placeHand('R', gR, pose.curl, pose.thumb, hs.R.lift * 0.7);
        cig.group.visible = false;
      } else {
        // the smoking hand: between the wheel, its rest by the wheel and the lips
        const r = smoke.reach;
        if (!REST) smokePoses(this.eye);
        const sf = r >= 0 ? mixFrame(REST, MOUTH, r) : mixFrame(REST, TOSS, -r);
        const fr = mixFrame(gR, sf, ease(free));
        const curl = CIG_CURL.map((c, i) => c.map((v, j) => pose.curl[j] + (v - pose.curl[j]) * free));
        const thumb = CIG_THUMB.map((v, j) => pose.thumb[j] + (v - pose.thumb[j]) * free);
        const sh = SHOULDER.R.clone().lerp(V(0.17, -0.1, 0.46), free * Math.max(0, r));
        const { F, Bk } = placeHand('R', fr, curl, thumb, 0, sh);
        // the cigarette sits between index and middle finger, filter on the palm side
        const a1 = B.f_index02R.getWorldPosition(V()), a2 = B.f_middle02R.getWorldPosition(V());
        const centre = a1.add(a2).multiplyScalar(0.5).addScaledVector(Bk, -0.004);
        const dir = Bk.clone().multiplyScalar(0.85).addScaledVector(F, 0.45).normalize();
        cig.place(rig.parent, centre, dir);
        cig.tipWorld(_tip);
      }

      // light: lighter flame at the tip, ember glow on the fingers
      const flick = 0.75 + Math.random() * 0.25;
      flameLight.intensity = smoke.flame * 0.28 * flick;
      emberLight.intensity = smoke.on ? 0.004 + smoke.ember * 0.03 : 0;
      cig.flame.visible = smoke.flame > 0;
      cig.flame.scale.set(0.012, 0.03 * flick, 1);
      if (smoke.on && free > 0.5) {
        const tipLocal = rig.parent.worldToLocal(_tip.clone());
        flameLight.position.copy(tipLocal).y += 0.02;
        emberLight.position.copy(tipLocal);
        // a thin wisp off the tip, more after a drag
        smoke.wisp = (smoke.wisp || 0) - dt;
        if (smoke.wisp <= 0 && smoke.ember > 0.2) {
          smoke.wisp = 0.07;
          puffs.emit(tipLocal, V((Math.random() - 0.5) * 0.02, 0.08 + Math.random() * 0.05, (Math.random() - 0.5) * 0.02), 0.006, 0.05, 2.4, 0.2);
        }
      }
      // exhale: a cloud from the lips, pushed towards the windscreen
      if (smoke.exhaleT >= 0 && this.eye) {
        smoke.exhaleT += dt;
        if (smoke.exhaleT < dt * 1.5) playSound('exhale');
        _mouth.copy(this.eye).add(V(0, -0.085, 0.05));
        if (smoke.exhaleT < 1.3) {
          smoke.exN = (smoke.exN || 0) + dt * 40;
          for (; smoke.exN >= 1; smoke.exN--) {
            const v = V((Math.random() - 0.5) * 0.3, 0.02 + Math.random() * 0.12, 0.7 + Math.random() * 0.5);
            puffs.emit(_mouth, v, 0.025, 0.16 + Math.random() * 0.14, 1.8 + Math.random() * 1.2, 0.05 * (1 - smoke.exhaleT / 1.3) + 0.012);
          }
        } else smoke.exhaleT = -1;
      }
    },
  };
}

/* Cigarette along +Y from the filter end: filter, paper, ash, ember, lighter flame. */
function buildCigarette() {
  const group = new THREE.Group();
  const r = 0.0042;
  const FILTER = 0.024, PAPER = 0.062;
  const filter = new THREE.Mesh(new THREE.CylinderGeometry(r, r, FILTER, 12).translate(0, FILTER / 2, 0),
    new THREE.MeshStandardMaterial({ color: 0xb07a46, roughness: 0.7 }));
  const paper = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 12).translate(0, 0.5, 0),
    new THREE.MeshStandardMaterial({ color: 0xe9e5dc, roughness: 0.8 }));
  paper.position.y = FILTER;
  const ash = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.95, r * 0.9, 1, 10).translate(0, 0.5, 0),
    new THREE.MeshStandardMaterial({ color: 0x6d6a66, roughness: 1 }));
  const emberMat = new THREE.MeshStandardMaterial({ color: 0x2a1a12, emissive: 0xff5216, emissiveIntensity: 0 });
  const ember = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.95, r * 0.95, 0.004, 10), emberMat);
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: emberTex(), color: 0xff6a24, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
  glow.scale.setScalar(0.03);
  const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: flameTex(), color: 0xffc070, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true }));
  flame.center.set(0.5, 0.1);
  flame.visible = false;
  group.add(filter, paper, ash, ember, glow, flame);
  const _up = V(0, 1, 0);
  let tipY = FILTER + PAPER;
  return {
    group, flame,
    setBurn(b, lit) {
      const left = PAPER * (1 - b * 0.75);
      paper.scale.y = left;
      const ashLen = lit ? 0.004 + b * 0.012 : 0;
      ash.position.y = FILTER + left;
      ash.scale.y = Math.max(0.0001, ashLen);
      ash.visible = ashLen > 0;
      ember.position.y = FILTER + left + 0.0015;
      tipY = FILTER + left + ashLen;
      glow.position.y = FILTER + left + 0.002;
      flame.position.y = FILTER + PAPER + 0.004;
      const e = lit ? this.level : 0;
      emberMat.emissiveIntensity = 1.2 + e * 4;
      glow.material.opacity = lit ? 0.25 + e * 0.35 : 0;
      glow.scale.setScalar(0.009 + e * 0.006);
    },
    level: 0,
    place(parent, centre, dir) {
      const p = parent.worldToLocal(centre.clone().addScaledVector(dir, -0.03));
      const q = Q().setFromUnitVectors(_up, dir);
      const pq = parent.getWorldQuaternion(Q()).invert();
      group.position.copy(p);
      group.quaternion.copy(pq.multiply(q));
    },
    tipWorld(out) {
      group.updateWorldMatrix(true, false);
      return out.set(0, tipY, 0).applyMatrix4(group.matrixWorld);
    },
  };
}

let emberTexCache = null, flameTexCache = null, smokeTexCache = null;
function emberTex() {
  return emberTexCache || (emberTexCache = markShared(canvasTex(64, 64, (g, w, h) => {
    const gr = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,200,140,0.6)');
    gr.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  })));
}
function flameTex() {
  return flameTexCache || (flameTexCache = markShared(canvasTex(64, 128, (g, w, h) => {
    g.filter = 'blur(3px)';
    const gr = g.createRadialGradient(w / 2, h * 0.78, 2, w / 2, h * 0.6, h * 0.5);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.3, 'rgba(255,214,140,0.9)');
    gr.addColorStop(0.7, 'rgba(255,120,30,0.35)');
    gr.addColorStop(1, 'rgba(255,90,20,0)');
    g.fillStyle = gr;
    g.beginPath();
    g.ellipse(w / 2, h * 0.58, w * 0.3, h * 0.42, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(90,140,255,0.5)';
    g.beginPath();
    g.ellipse(w / 2, h * 0.86, w * 0.16, h * 0.07, 0, 0, Math.PI * 2);
    g.fill();
  })));
}
function smokeTex() {
  return smokeTexCache || (smokeTexCache = markShared(canvasTex(128, 128, (g, w, h) => {
    // a soft lumpy puff
    for (let i = 0; i < 14; i++) {
      const x = w / 2 + (Math.random() - 0.5) * w * 0.35, y = h / 2 + (Math.random() - 0.5) * h * 0.35;
      const r = w * (0.16 + Math.random() * 0.16);
      const gr = g.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(255,255,255,0.22)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, w, h);
    }
  })));
}

/* Cabin smoke: sprites in car space, so the smoke rides with the car. */
class SmokePuffs {
  constructor(parent) {
    this.list = [];
    this.pool = [];
    for (let i = 0; i < 90; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: smokeTex(), color: 0x8d9196, transparent: true, depthWrite: false, opacity: 0 }));
      s.visible = false;
      s.renderOrder = 5;
      parent.add(s);
      this.pool.push(s);
    }
  }
  emit(p, v, s0, s1, life, alpha) {
    const s = this.pool.pop() || this.list.shift()?.s;
    if (!s) return;
    s.position.copy(p);
    s.visible = true;
    s.material.rotation = Math.random() * Math.PI * 2;
    this.list.push({ s, v: v.clone(), s0, s1, life, age: 0, alpha, spin: (Math.random() - 0.5) * 0.8 });
  }
  update(dt) {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.age += dt;
      const k = p.age / p.life;
      if (k >= 1) {
        p.s.visible = false;
        this.pool.push(p.s);
        this.list.splice(i, 1);
        continue;
      }
      // the cabin air stops it quickly; warm smoke drifts up and spreads
      p.v.multiplyScalar(Math.exp(-2.2 * dt));
      p.v.y += 0.03 * dt;
      p.v.x += (Math.random() - 0.5) * 0.04 * dt;
      p.s.position.addScaledVector(p.v, dt);
      const sz = p.s0 + (p.s1 - p.s0) * Math.sqrt(k);
      p.s.scale.set(sz, sz, 1);
      p.s.material.rotation += p.spin * dt;
      p.s.material.opacity = p.alpha * Math.min(1, k * 8) * (1 - k) * (1 - k);
    }
  }
}
