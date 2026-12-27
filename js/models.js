import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DecalGeometry } from 'three/addons/geometries/DecalGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { layout, crackTextures } from './cars.js';
import { radialTex, canvasTex, markShared } from './util.js';
import { buildCockpit, carveWheel } from './cockpit.js';

/*
 * Real car models (glTF, CC-BY, see CREDITS.md). Each model is fitted to the
 * car's real length, its parts are classified by material/node names into
 * paint, glass, lamps, rubber and so on, and the four wheels are found by
 * geometry so they can steer and spin. Physics wheelbase and wheel radius are
 * taken from the model so the car sits exactly on its tyres.
 * If a file is missing the game falls back to the procedural body (cars.js).
 */
export const MODEL_SRC = {
  bmw: {
    file: 'assets/models/bmw.glb', yaw: 0,
    credit: 'BMW_525_E34_ModLandNet — zapkolenko07, CC BY 4.0',
    rules: [
      [/prim_env|^kapot/, 'paint'],
      [/9c1a2221|78808080|grille1__spec_trans/, 'glass'],
      [/vehiclelights128__spec_r/, 'tail'],
      [/lights_lod0__spec_trans|vehiclelights128/, 'lens'],
      [/^tire/, 'tire'],
      [/ffa0a0a0/, 'rim'],
      [/ffcccccc/, 'chrome'],
      [/kozha|plastik|kovrolin|interior_lod1|speedtah|high_prib|kulisa|^lamp$/, 'interior'],
      [/undercarriage/, 'under'],
    ],
    hood: /^kapot/,
    cluster: /speedtah/,
    cockpit: { center: [0.393, 0.917, 0.446], R: 0.172, tilt: 0.5, carve: true },
    eye: [0.36, 1.12, 0.05], hoodCam: [0, 1.05, 1.05],
  },
  chrysler: {
    file: 'assets/models/chrysler.glb', yaw: Math.PI,
    credit: 'Chrysler 300c SRT8 — Ricy (ngon_3d), CC BY 4.0',
    rules: [
      [/carpaint/, 'paint'],
      [/glass_clear/, 'glass'],
      [/glass_mirror/, 'mirror'],
      [/glass_green/, 'lens'],
      [/aluminium/, 'chrome'],
      [/acrylic_opaque/, 'black'],
    ],
    nodeRules: [
      [/^tailight/, 'tail'],
      [/^headlights/, 'lens'],
      [/dashboard|int_body|steeringwheel|neddle/, 'interior'],
    ],
    hood: /300c_hood/, fbumper: /300c_front_bumper/, rbumper: /300c_rear_bumper/,
    steer: /steeringwheel/i, cluster: /neddle_003/,
    eye: [0.37, 1.18, -0.2], hoodCam: [0, 1.1, 1.0],
  },
  rav4: {
    file: 'assets/models/rav4.glb', yaw: 0, smooth: true,
    credit: 'Toyota RAV4 — Nieve5677 (niev), CC BY 4.0',
    rules: [
      [/^body$/, 'paint'],
      [/^d_glass/, 'glassDark'],
      [/^glass$/, 'glass'],
      [/^r_glass|^material_9$/, 'tail'],
      [/^o_glass|^orange$/, 'amber'],
      [/^white$/, 'lens'],
      [/^chrome|^silver|^material_0$/, 'chrome'],
      [/^gum|^material$|^black/, 'black'],
      [/dash|stwheel|default/, 'interior'],
    ],
    nodeRules: [[/^int0|^dash|^stwheel|^door01/, 'interior']],
    steer: /^stwheel01/,
    cockpit: { cluster: [0.35, 1.115, 0.645] },
    eye: [0.37, 1.3, 0.05], hoodCam: [0, 1.2, 0.95],
  },
};

export const templates = {};

const MATS = {
  glass: () => new THREE.MeshPhysicalMaterial({ color: 0x0c1014, metalness: 0, roughness: 0.04, transparent: true, opacity: 0.55, clearcoat: 1, envMapIntensity: 1.4, depthWrite: false }),
  glassDark: () => new THREE.MeshPhysicalMaterial({ color: 0x040506, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.85, clearcoat: 1, envMapIntensity: 1.2, depthWrite: false }),
  mirror: () => new THREE.MeshStandardMaterial({ color: 0xaab4c0, metalness: 1, roughness: 0.04 }),
  chrome: () => new THREE.MeshStandardMaterial({ color: 0xd6dade, metalness: 1, roughness: 0.16 }),
  rim: () => new THREE.MeshStandardMaterial({ color: 0xb9bdc2, metalness: 0.9, roughness: 0.28 }),
  tire: () => new THREE.MeshStandardMaterial({ color: 0x151517, metalness: 0, roughness: 0.92 }),
  black: () => new THREE.MeshStandardMaterial({ color: 0x0e0f11, metalness: 0.1, roughness: 0.62 }),
  under: () => new THREE.MeshStandardMaterial({ color: 0x15171a, metalness: 0.2, roughness: 0.8 }),
  interior: () => new THREE.MeshStandardMaterial({ color: 0x1c1d20, metalness: 0, roughness: 0.85 }),
  lens: () => new THREE.MeshStandardMaterial({ color: 0xf4f2ea, emissive: 0xffe2b8, emissiveIntensity: 2.4, roughness: 0.1 }),
  tail: () => new THREE.MeshStandardMaterial({ color: 0x5a0606, emissive: 0xff1608, emissiveIntensity: 0.9, roughness: 0.25 }),
  amber: () => new THREE.MeshStandardMaterial({ color: 0x7a4206, emissive: 0xff8a00, emissiveIntensity: 0, roughness: 0.25 }),
};

function classify(src, mesh) {
  const mn = (mesh.material?.name || '').toLowerCase();
  const nn = (mesh.name || '').toLowerCase();
  for (const [re, cls] of src.nodeRules || []) if (re.test(nn)) return cls;
  for (const [re, cls] of src.rules) if (re.test(mn)) return cls;
  return 'keep';
}

// colour encoded in GTA-style material names, e.g. "Matte__FF252525__spec"
function hexFromName(name) {
  const m = /__ff([0-9a-f]{6})/i.exec(name || '');
  return m ? new THREE.Color('#' + m[1]) : null;
}

const _b = new THREE.Box3();
const _v = new THREE.Vector3();
function boxOf(obj, target = new THREE.Box3()) {
  target.makeEmpty();
  obj.updateWorldMatrix(true, true);
  obj.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
    _b.copy(o.geometry.boundingBox).applyMatrix4(o.matrixWorld);
    target.union(_b);
  });
  return target;
}

export async function loadCarModels(ids, defs) {
  const loader = new GLTFLoader();
  await Promise.all(ids.map(async (id) => {
    const src = MODEL_SRC[id];
    if (!src) return;
    let gltf;
    try {
      gltf = await loader.loadAsync(src.file);
    } catch (e) {
      console.warn('model missing, using procedural body:', id);
      return;
    }
    templates[id] = prepare(gltf.scene, src, defs[id]);
  }));
  return templates;
}

/*
 * Fit, classify and analyse a loaded model once. Every source mesh gets a role
 * (body, a detachable part, a lamp, a wheel piece, interior) and meshes that
 * share role and material are merged, so a car is ~20 draw calls instead of
 * hundreds. Vehicles clone the result.
 */
function prepare(scene, src, def) {
  const holder = new THREE.Group();
  const inner = new THREE.Group();
  inner.rotation.y = src.yaw;
  inner.add(scene);
  holder.add(inner);
  let box = boxOf(holder);
  const size = box.getSize(new THREE.Vector3());
  inner.scale.setScalar(def.L / size.z);
  box = boxOf(holder);
  const c = box.getCenter(new THREE.Vector3());
  inner.position.set(-c.x, -box.min.y, -c.z);
  holder.updateWorldMatrix(true, true);
  const W = def.W, L = def.L;
  def.modelH = boxOf(holder).max.y;
  def.belt = Math.min(def.modelH * 0.6, def.clear + def.bodyH);

  // materials by class
  const shared = {};
  const info = [];
  holder.traverse((o) => {
    if (!o.isMesh) return;
    if (!o.geometry.attributes.normal) o.geometry.computeVertexNormals();
    const cls = classify(src, o);
    let mat = o.material;
    if (cls === 'paint') mat = shared.paint || (shared.paint = new THREE.MeshPhysicalMaterial({ color: 0x888888, metalness: 0.5, roughness: 0.32, clearcoat: 1 }));
    else if (MATS[cls]) mat = shared[cls] || (shared[cls] = MATS[cls]());
    else {
      const col = hexFromName(o.material?.name);
      if (col) {
        const key = 'hex' + col.getHexString();
        mat = shared[key] || (shared[key] = new THREE.MeshStandardMaterial({ color: col, roughness: 0.6, metalness: 0.1 }));
      } else if (mat) {
        mat.envMapIntensity = 1;
        if (mat.transparent) mat.depthWrite = false;
      }
    }
    const b = boxOf(o);
    info.push({ o, mat, cls, b, c: b.getCenter(new THREE.Vector3()), s: b.getSize(new THREE.Vector3()), role: 'body' });
  });

  // wheels: round, ground-touching meshes near the four corners
  const corners = {};
  for (const m of info) {
    const dia = Math.max(m.s.y, m.s.z);
    if (dia < 0.45 || dia > 0.95 || Math.abs(m.s.y - m.s.z) > dia * 0.12) continue;
    if (Math.abs(m.c.y - dia / 2) > 0.08 || Math.abs(m.c.x) < W * 0.22 || m.s.x > 0.45) continue;
    const id = (m.c.z > 0 ? 'F' : 'R') + (m.c.x > 0 ? 'L' : 'R');
    if (!corners[id] || dia > corners[id].dia) corners[id] = { m, dia };
  }
  const wheels = [];
  if (Object.keys(corners).length === 4) {
    for (const id of ['FL', 'FR', 'RL', 'RR']) {
      const t = corners[id];
      const tb = t.m.b.clone().expandByScalar(0.03);
      for (const m of info) {
        if (m.cls === 'paint' || !tb.containsBox(m.b)) continue;
        const spin = m === t.m || m.c.distanceTo(t.m.c) < t.dia * 0.06;
        m.role = `wheel:${id}:${spin ? 's' : 'p'}`;
      }
      wheels.push({ id, center: t.m.c.clone(), r: t.dia / 2 });
    }
    const zF = (wheels[0].center.z + wheels[1].center.z) / 2;
    const zR = (wheels[2].center.z + wheels[3].center.z) / 2;
    def.r = (wheels[0].r + wheels[2].r) / 2;
    def.wb = zF - zR;
    def.frontOH = L / 2 - zF;
  }

  // lamps; a lamp mesh may span both sides (one mesh for both headlights)
  const lampBox = { head: { L: new THREE.Box3(), R: new THREE.Box3() }, tail: { L: new THREE.Box3(), R: new THREE.Box3() } };
  for (const m of info) {
    if (m.role !== 'body') continue;
    const both = m.b.min.x < -0.15 && m.b.max.x > 0.15;
    const side = both ? 'B' : m.c.x > 0 ? 'L' : 'R';
    let kind = null;
    if (m.cls === 'lens' && m.c.z > L * 0.3 && m.c.y > 0.5 && m.c.y < 1.1) kind = 'head';
    else if ((m.cls === 'tail' || m.cls === 'lens') && m.c.z < -L * 0.3) kind = 'tail';
    else if (m.cls === 'lens' || m.cls === 'tail') {
      m.cls = 'chrome';
      m.mat = shared.chrome || (shared.chrome = MATS.chrome());
    }
    if (!kind) continue;
    m.cls = kind === 'head' ? 'lens' : 'tail';
    m.role = `${kind}:${side}`;
    for (const s of both ? ['L', 'R'] : [side]) {
      const bb = m.b.clone();
      if (s === 'L') bb.min.x = Math.max(bb.min.x, 0.12);
      else bb.max.x = Math.min(bb.max.x, -0.12);
      lampBox[kind][s].union(bb);
    }
  }
  for (const m of info) if (m.role === 'body' && m.cls === 'interior') m.role = 'interior';
  const unionOf = (list) => list.reduce((b, m) => b.union(m.b), new THREE.Box3());

  // the model's own steering wheel and gauges place the cockpit
  const byName = (re) => re ? info.filter((m) => (m.role === 'interior' || m.role === 'body') && (re.test(m.o.name) || re.test(m.o.material?.name || ''))) : [];
  const steerList = byName(src.steer);
  for (const m of steerList) m.role = 'steer';
  const clusterList = byName(src.cluster);
  const cockpit = {
    steerBox: steerList.length ? unionOf(steerList) : null,
    clusterBox: clusterList.length ? unionOf(clusterList) : null,
  };

  // detachable parts: named ones first, then bumpers and mirrors by position
  const free = (m) => m.role === 'body' && !['glass', 'glassDark', 'interior', 'lens', 'tail'].includes(m.cls);
  const named = (re) => re ? info.filter((m) => free(m) && (re.test(m.o.name) || re.test(m.o.material?.name || ''))) : [];
  const pivots = {};
  const assign = (name, list, pivot) => {
    if (!list.length) return;
    for (const m of list) m.role = name;
    pivots[name] = pivot;
  };
  const hood = named(src.hood);
  if (hood.length) {
    const b = unionOf(hood);
    assign('hood', hood, new THREE.Vector3(0, b.max.y, b.min.z));
  }
  const hw = W / 2, hl = L / 2;
  for (const [name, front] of [['fbumper', true], ['rbumper', false]]) {
    let list = named(src[name]);
    if (!list.length) {
      list = info.filter((m) => free(m) && m.b.max.y < def.clear + 0.55 && m.b.min.y > 0.08 && m.s.x > 0.6 &&
        (front ? m.b.min.z > hl - 0.42 : m.b.max.z < -hl + 0.42));
    }
    if (list.length) assign(name, list, unionOf(list).getCenter(new THREE.Vector3()));
  }
  for (const k of ['L', 'R']) {
    const sx = k === 'L' ? 1 : -1;
    const list = info.filter((m) => free(m) && sx * m.c.x > hw * 0.86 && m.s.x < 0.35 && m.s.y < 0.32 && m.s.z < 0.45 &&
      m.b.min.y > def.belt - 0.25 && m.b.max.y < def.belt + 0.4);
    if (list.length) assign('mirror' + k, list, unionOf(list).getCenter(new THREE.Vector3()));
  }

  // merge by role + material + attribute layout
  const groups = new Map();
  for (const m of info) {
    const g = m.o.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(name)) g.deleteAttribute(name);
    if (m.mat?.map && !g.attributes.uv) continue;
    if (!m.mat?.map && g.attributes.uv && !m.mat?.normalMap) g.deleteAttribute('uv');
    g.morphAttributes = {};
    g.applyMatrix4(m.o.matrixWorld);
    const key = [m.role, m.mat?.uuid, Object.keys(g.attributes).sort().join(','), g.index ? 'i' : 'n'].join('|');
    if (!groups.has(key)) groups.set(key, { role: m.role, cls: m.cls, mat: m.mat, geos: [] });
    groups.get(key).geos.push(g);
  }
  const fit = new THREE.Group();
  for (const g of groups.values()) {
    const geo = g.geos.length > 1 ? mergeGeometries(g.geos, false) : g.geos[0];
    if (!geo) continue;
    geo.computeBoundingBox();
    geo.computeBoundingSphere();
    markShared(geo);
    if (g.mat) markShared(g.mat);
    const mesh = new THREE.Mesh(geo, g.mat);
    mesh.userData = { role: g.role, cls: g.cls };
    fit.add(mesh);
  }
  return { fit, src, wheels, lampBox, pivots, cockpit, credit: src.credit };
}

/* Build a vehicle model with the same shape as cars.js buildCar() returns. */
export function buildModelCar(def, tpl, { color, interior }) {
  const lay = layout(def);
  const root = new THREE.Group();
  const body = new THREE.Group();
  const shell = new THREE.Group();
  root.add(body);
  body.add(shell);
  shell.position.z = -lay.cgZ;
  const wheelsRoot = new THREE.Group();
  wheelsRoot.position.z = -lay.cgZ;
  root.add(wheelsRoot);
  const car = tpl.fit.clone(true);
  shell.add(car);

  const paint = new THREE.MeshPhysicalMaterial({ color, metalness: 0.55, roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1.6 });
  const tailMat = MATS.tail();
  const headMat = { L: MATS.lens(), R: MATS.lens() };
  const hazMat = MATS.amber();
  const revMat = new THREE.MeshStandardMaterial({ color: 0xdddddd, emissive: 0xffffff, emissiveIntensity: 0, roughness: 0.3 });
  const deformables = [];
  const attachments = [];
  const parts = {};
  const glassMeshes = [];
  const head = {}, tail = {};
  const headMeshes = { L: [], R: [] }, tailMeshes = { L: [], R: [] };
  const byRole = {};

  for (const o of [...car.children]) {
    const { role, cls } = o.userData;
    if (cls === 'paint') o.material = paint;
    else if (cls === 'tail') o.material = tailMat;
    else if (cls === 'amber') o.material = hazMat;
    if (role.startsWith('head:')) {
      const s = role[5] === 'R' ? 'R' : 'L';
      o.material = headMat[s];
      if (role[5] === 'B') headMeshes.L.push(o), headMeshes.R.push(o);
      else headMeshes[s].push(o);
    }
    if (role.startsWith('tail:')) {
      if (role[5] === 'B') tailMeshes.L.push(o), tailMeshes.R.push(o);
      else tailMeshes[role[5]].push(o);
    }
    if (cls === 'glass' || cls === 'glassDark') glassMeshes.push(o);
    const isGlass = cls === 'glass' || cls === 'glassDark';
    o.castShadow = !!interior && !isGlass && role !== 'interior';
    o.receiveShadow = cls === 'paint';
    if (role === 'interior') o.visible = !!interior;
    if (!role.startsWith('wheel:') && role !== 'interior' && role !== 'steer') deformables.push(o);
    (byRole[role] ||= []).push(o);
  }

  // detachable parts get their own pivot groups
  car.updateWorldMatrix(true, true);
  for (const [name, pivot] of Object.entries(tpl.pivots)) {
    const g = new THREE.Group();
    g.position.copy(pivot);
    car.add(g);
    g.updateWorldMatrix(true, false);
    for (const o of byRole[name] || []) g.attach(o);
    parts[name] = { obj: g };
    attachments.push(g);
  }

  // lamps: glow sprites, spot anchors, reverse and hazard bulbs
  const glowTex = radialTex(128, [[0, 'rgba(255,255,255,1)'], [0.15, 'rgba(255,245,225,0.55)'], [1, 'rgba(255,240,210,0)']]);
  const flareTex = getFlareTex();
  const lampGroup = (b, fallback, front) => {
    const g = new THREE.Group();
    if (b.isEmpty()) g.position.copy(fallback);
    else {
      const p = b.getCenter(new THREE.Vector3());
      g.position.set(p.x, p.y, front ? b.max.z : b.min.z);
    }
    car.add(g);
    return g;
  };
  for (const k of ['L', 'R']) {
    const sx = k === 'L' ? 1 : -1;
    const grp = lampGroup(tpl.lampBox.head[k], new THREE.Vector3(sx * (lay.hw - 0.3), def.clear + 0.45, lay.hl), true);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: flareTex, color: 0xffe6c0, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 }));
    glow.scale.set(1.1, 1.1, 1);
    glow.position.z = 0.05;
    grp.add(glow);
    head[k] = { group: grp, meshes: headMeshes[k], mat: headMat[k], glow, broken: false, spot: null };

    const tg = lampGroup(tpl.lampBox.tail[k], new THREE.Vector3(sx * (lay.hw - 0.25), def.clear + 0.6, -lay.hl), false);
    const tglow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xff2a1a, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.3 }));
    tglow.scale.set(0.32, 0.32, 1);
    tglow.position.z = -0.04;
    const rev = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 6), revMat);
    rev.position.set(-sx * 0.12, -0.03, 0.01);
    tg.add(tglow, rev);
    tail[k] = { group: tg, meshes: tailMeshes[k], glow: tglow, broken: false };
  }
  const hazards = [];
  for (const g of [head.L.group, head.R.group, tail.L.group, tail.R.group]) {
    const h = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), hazMat);
    h.position.set(Math.sign(g.position.x) * 0.15, -0.05, 0);
    g.add(h);
    hazards.push(h);
    attachments.push(g);
  }

  // wheels: steer pivot + spin group at each wheel centre
  const wheels = [];
  root.updateWorldMatrix(true, true);
  for (const w of tpl.wheels) {
    const pivot = new THREE.Group();
    const spin = new THREE.Group();
    pivot.add(spin);
    pivot.position.set(w.center.x, w.center.y, w.center.z);
    wheelsRoot.add(pivot);
    pivot.updateWorldMatrix(true, true);
    for (const o of byRole[`wheel:${w.id}:s`] || []) spin.attach(o);
    for (const o of byRole[`wheel:${w.id}:p`] || []) pivot.attach(o);
    wheels.push({ id: w.id, front: w.id[0] === 'F', side: w.id[1] === 'L' ? 1 : -1, pivot, spin });
  }

  // contact shadow
  const shadowTex = radialTex(128, [[0, 'rgba(0,0,0,0.85)'], [0.55, 'rgba(0,0,0,0.6)'], [1, 'rgba(0,0,0,0)']]);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.75 }));
  shadow.scale.set(lay.W * 1.3, 1, lay.L * 1.15);
  shadow.position.set(0, 0.03, -lay.cgZ);
  root.add(shadow);

  for (const a of attachments) a.userData.home = a.position.clone();

  // driver's view for the player's car
  const cockpit = interior ? buildCockpit(def, lay, tpl.cockpit, tpl.src.cockpit) : null;
  if (cockpit) {
    car.add(cockpit.root);
    // single-sided body panels vanish from inside: line them with a dark backface skin
    const liner = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.95, side: THREE.BackSide });
    for (const o of [...car.children, ...Object.values(parts).flatMap((p) => p.obj.children)]) {
      if (o.isMesh && o.userData.cls === 'paint') {
        const skin = new THREE.Mesh(o.geometry, liner);
        skin.userData.liner = true;
        o.add(skin);
      }
    }
    cockpit.holder.updateMatrix();
    if (tpl.src.cockpit?.carve) carveWheel(byRole.interior || [], cockpit);
  }

  const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  return {
    def, lay, color, root, body, shell, wheels, deformables, attachments, parts,
    lights: { head, tail, tailMat, revMat, hazMat, hazards },
    glass: { gltf: true, meshes: glassMeshes, wsLevel: 0, side: [false, false], rear: false, decals: {} },
    boxOff: -lay.cgZ,
    smokePoint: new THREE.Vector3(0, def.belt + 0.05, lay.hl - 0.7),
    hoodCam: v3(tpl.src.hoodCam),
    eye: cockpit ? cockpit.eye : v3(tpl.src.eye),
    interior: cockpit ? cockpit.root : null, steerWheel: null, cluster: null,
    cockpit, steerMeshes: byRole.steer || [],
    gltf: true,
  };
}

/* Glass damage on real models: crack decals projected onto the glass. */
const _ray = new THREE.Raycaster();
const _m4 = new THREE.Matrix4();
export function glassDecal(model, which, level) {
  const gl = model.glass;
  if (!gl.meshes.length) return null;
  const lay = model.lay, def = model.def;
  const top = def.modelH || lay.belt + 0.5;
  const y = def.belt + (top - def.belt) * 0.42;
  const shell = model.shell;
  shell.updateWorldMatrix(true, true);
  let from, dir;
  if (which === 'ws') { from = new THREE.Vector3(0, y, lay.hl + 1.5); dir = new THREE.Vector3(0, 0, -1); }
  else if (which === 'rear') { from = new THREE.Vector3(0, y, -lay.hl - 1.5); dir = new THREE.Vector3(0, 0, 1); }
  else { const sx = which === 'L' ? 1 : -1; from = new THREE.Vector3(sx * (lay.hw + 1.5), y, 0.15); dir = new THREE.Vector3(-sx, 0, 0); }
  shell.localToWorld(from);
  dir.transformDirection(shell.matrixWorld);
  _ray.set(from, dir.normalize());
  _ray.far = 6;
  const hit = _ray.intersectObjects(gl.meshes, false)[0];
  if (!hit) return null;
  const n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : dir.clone().negate();
  const helper = new THREE.Object3D();
  helper.position.copy(hit.point);
  helper.lookAt(hit.point.clone().add(n));
  const sz = which === 'ws' ? new THREE.Vector3(1.35, 0.95, 0.6) : new THREE.Vector3(1.0, 0.75, 0.5);
  const geo = new DecalGeometry(hit.object, hit.point, helper.rotation, sz);
  // DecalGeometry is in world space: bring it into the shell
  geo.applyMatrix4(_m4.copy(shell.matrixWorld).invert());
  const tex = crackTextures()[Math.min(1, level - 1)];
  const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, opacity: which === 'ws' ? 0.9 : 1 });
  const mesh = new THREE.Mesh(geo, mat);
  if (gl.decals[which]) {
    shell.remove(gl.decals[which]);
    gl.decals[which].geometry.dispose();
  }
  gl.decals[which] = mesh;
  shell.add(mesh);
  return mesh;
}

// a headlamp seen through a cold lens: a small hot core with thin star rays
let flareTexCache = null;
function getFlareTex() {
  if (flareTexCache) return flareTexCache;
  flareTexCache = markShared(canvasTex(256, 256, (g, w, h) => {
    const cx = w / 2, cy = h / 2;
    g.globalCompositeOperation = 'lighter';
    const core = g.createRadialGradient(cx, cy, 0, cx, cy, w * 0.16);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(0.18, 'rgba(255,246,228,0.9)');
    core.addColorStop(0.5, 'rgba(255,220,170,0.18)');
    core.addColorStop(1, 'rgba(255,200,140,0)');
    g.fillStyle = core;
    g.fillRect(0, 0, w, h);
    const ray = (ang, len, wid, a) => {
      g.save();
      g.translate(cx, cy);
      g.rotate(ang);
      const gr = g.createLinearGradient(-len, 0, len, 0);
      gr.addColorStop(0, 'rgba(255,230,200,0)');
      gr.addColorStop(0.5, `rgba(255,240,220,${a})`);
      gr.addColorStop(1, 'rgba(255,230,200,0)');
      g.fillStyle = gr;
      g.beginPath();
      g.moveTo(-len, 0);
      g.lineTo(0, -wid);
      g.lineTo(len, 0);
      g.lineTo(0, wid);
      g.closePath();
      g.fill();
      g.restore();
    };
    ray(0, w * 0.5, 1.6, 0.75);
    ray(Math.PI / 2, w * 0.3, 1.2, 0.45);
    ray(Math.PI / 4, w * 0.22, 1, 0.3);
    ray(-Math.PI / 4, w * 0.22, 1, 0.3);
  }));
  return flareTexCache;
}
