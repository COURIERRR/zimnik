import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { markShared } from './util.js';
import { buildRiggedHands } from './hands.js';

/*
 * Driver's view: a detailed steering wheel that turns with the front wheels,
 * gloved hands gripping it (forearms follow by simple IK), a backlit
 * instrument cluster with live needles and a rear-view mirror. Everything is
 * built in "holder" space: origin at the wheel centre, wheel plane = XY,
 * +Z towards the driver, +X to the driver's right.
 */

const M = {};
function mats() {
  if (M.leather) return M;
  M.leather = new THREE.MeshStandardMaterial({ color: 0x131313, roughness: 0.58, metalness: 0 });
  M.spoke = new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.42, metalness: 0.35 });
  M.hub = new THREE.MeshStandardMaterial({ color: 0x0e0e0f, roughness: 0.7 });
  M.trim = new THREE.MeshStandardMaterial({ color: 0xa8adb4, roughness: 0.28, metalness: 1 });
  M.stitch = new THREE.MeshStandardMaterial({ color: 0x5a5a5a, roughness: 0.8 });
  M.glove = new THREE.MeshPhysicalMaterial({ color: 0x3a3634, roughness: 0.55, metalness: 0, sheen: 0.6, sheenColor: new THREE.Color(0x6a6d72), sheenRoughness: 0.5 });
  M.glovePanel = new THREE.MeshStandardMaterial({ color: 0x4a4542, roughness: 0.42 });
  M.gloveStripe = new THREE.MeshStandardMaterial({ color: 0x74777d, roughness: 0.5 });
  M.sleeve = new THREE.MeshStandardMaterial({ color: 0x3b3833, roughness: 0.95 });
  M.panel = new THREE.MeshStandardMaterial({ color: 0x070707, roughness: 0.9 });
  M.mirrorFrame = new THREE.MeshStandardMaterial({ color: 0x0f0f10, roughness: 0.7 });
  for (const m of Object.values(M)) markShared(m);
  return M;
}

/* Three-spoke leather wheel. */
function buildWheel(R) {
  const m = mats();
  const g = new THREE.Group();
  const tube = R * 0.095;
  const rim = new THREE.TorusGeometry(R, tube, 16, 128);
  const p = rim.attributes.position;
  const v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const a = Math.atan2(v.y, v.x);
    c.set(Math.cos(a) * R, Math.sin(a) * R, 0);
    v.sub(c);
    // thumb grips at 9 and 3, a slightly oval section
    const d = Math.min(Math.abs(a), Math.abs(Math.PI - Math.abs(a)));
    const bulge = 1 + 0.2 * Math.max(0, 1 - d / 0.5) ** 2;
    v.multiplyScalar(bulge);
    v.z *= 0.86;
    p.setXYZ(i, c.x + v.x, c.y + v.y, c.z + v.z);
  }
  rim.computeVertexNormals();
  g.add(new THREE.Mesh(rim, m.leather));
  // stitching seam on the inner edge
  g.add(new THREE.Mesh(new THREE.TorusGeometry(R - tube * 0.9, tube * 0.08, 4, 128), m.stitch));

  const hubR = R * 0.36;
  for (const s of [1, -1]) {
    const len = R - hubR * 0.7;
    const sp = new THREE.Mesh(new RoundedBoxGeometry(len, R * 0.24, R * 0.09, 3, R * 0.035), m.spoke);
    sp.position.set(s * (hubR * 0.7 + len / 2), -R * 0.08, -R * 0.05);
    sp.rotation.z = s * 0.1;
    g.add(sp);
  }
  const lowLen = R - hubR * 0.6;
  for (const s of [1, -1]) {
    const sp = new THREE.Mesh(new RoundedBoxGeometry(R * 0.13, lowLen, R * 0.08, 3, R * 0.03), m.spoke);
    sp.position.set(s * R * 0.1, -(hubR * 0.6 + lowLen / 2), -R * 0.06);
    sp.rotation.z = s * -0.12;
    g.add(sp);
  }
  // padded hub with a plain round emblem
  const pad = new THREE.Mesh(new THREE.SphereGeometry(hubR, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), m.hub);
  pad.rotation.x = Math.PI / 2;
  pad.scale.set(1.12, 1, 0.38);
  pad.position.z = -R * 0.02;
  g.add(pad);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(hubR * 0.32, hubR * 0.045, 8, 40), m.trim);
  ring.position.z = hubR * 0.36;
  g.add(ring);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(hubR * 0.3, 32), m.spoke);
  disc.position.z = hubR * 0.355;
  g.add(disc);
  return { group: g, tube };
}

/*
 * Right hand gripping the rim at 3 o'clock, in a frame centred on the rim
 * tube: X outward, Y along the rim (up), Z towards the driver. On the tube's
 * circle the angle t=0 points outward and t=pi/2 towards the driver.
 */
function buildHand(tube) {
  const m = mats();
  const h = new THREE.Group();
  const dirAt = (t) => new THREE.Vector3(Math.cos(t), 0, Math.sin(t));
  const beta = 0.75; // the back of the hand faces outward and towards the driver
  const n = dirAt(beta);
  // knuckles -> wrist: towards the driver and down a little
  const u = new THREE.Vector3(-Math.sin(beta), -0.45, Math.cos(beta));
  u.addScaledVector(n, -u.dot(n)).normalize();
  const side = new THREE.Vector3().crossVectors(u, n).normalize();
  const basis = new THREE.Matrix4().makeBasis(n, side, u);
  const q = new THREE.Quaternion().setFromRotationMatrix(basis);
  const lift = tube + 0.013;

  // back of the hand
  const plate = new THREE.Mesh(new RoundedBoxGeometry(0.026, 0.078, 0.085, 4, 0.012), m.glove);
  plate.quaternion.copy(q);
  plate.position.copy(n).multiplyScalar(lift).addScaledVector(u, 0.03);
  h.add(plate);
  // padded panel with two light stripes, like a driving glove
  const pad = new THREE.Mesh(new RoundedBoxGeometry(0.006, 0.058, 0.06, 2, 0.003), m.glovePanel);
  pad.quaternion.copy(q);
  pad.position.copy(plate.position).addScaledVector(n, 0.0135).addScaledVector(u, 0.004);
  h.add(pad);
  for (const y of [-0.016, 0.016]) {
    const st = new THREE.Mesh(new THREE.BoxGeometry(0.0015, 0.0035, 0.045), m.gloveStripe);
    st.quaternion.copy(q);
    st.position.copy(pad.position).addScaledVector(n, 0.0032).addScaledVector(side, y);
    h.add(st);
  }

  // four fingers curled around the rim, knuckle bumps where they start
  const fr = 0.0092;
  const fingers = [[0.0285, 2.75, 0.95], [0.0095, 2.95, 1.0], [-0.0095, 2.9, 1.0], [-0.0285, 2.6, 0.88]];
  const t0 = beta - 0.15;
  for (const [y, arc, s] of fingers) {
    const R = tube + fr * s * 0.9;
    // the torus arc covers t in [0, arc]; rotating about Y by phi shifts it to [-phi, arc - phi]
    const f = new THREE.Mesh(new THREE.TorusGeometry(R, fr * s, 10, 24, arc).rotateX(Math.PI / 2), m.glove);
    f.rotation.y = arc - t0;
    f.position.y = y;
    h.add(f);
    const tip = new THREE.Mesh(new THREE.SphereGeometry(fr * s, 12, 8), m.glove);
    tip.position.copy(dirAt(t0 - arc)).multiplyScalar(R).setY(y);
    h.add(tip);
    const knuckle = new THREE.Mesh(new THREE.SphereGeometry(fr * s * 1.18, 12, 8), m.glove);
    knuckle.position.copy(dirAt(t0)).multiplyScalar(R + 0.002).setY(y);
    h.add(knuckle);
  }

  // thumb across the driver's side of the rim, pointing up and inward
  const thumbBase = new THREE.Vector3(0.004, 0.03, tube + 0.016);
  const thumbDir = new THREE.Vector3(-0.55, 0.83, -0.08).normalize();
  for (const [len, r, off] of [[0.034, 0.0115, 0], [0.026, 0.0102, 0.036]]) {
    const ph = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 6, 12), m.glove);
    ph.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), thumbDir);
    ph.position.copy(thumbBase).addScaledVector(thumbDir, off + len / 2);
    h.add(ph);
  }
  // fleshy part of the thumb joining it to the palm
  const web = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 12), m.glove);
  web.scale.set(0.02, 0.03, 0.016);
  web.position.set(0.012, 0.012, tube + 0.02);
  h.add(web);

  // cuff with a light strap
  const wristPos = plate.position.clone().addScaledVector(u, 0.05).addScaledVector(n, -0.004);
  const strap = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.031, 0.012, 16, 1, true), m.gloveStripe);
  strap.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), u);
  strap.position.copy(wristPos).addScaledVector(u, -0.004);
  h.add(strap);
  const wrist = new THREE.Object3D();
  wrist.position.copy(wristPos);
  h.add(wrist);
  return { group: h, wrist };
}

/* Orange-backlit instrument cluster drawn on a canvas. */
class Cluster {
  constructor(redline) {
    this.redline = redline;
    this.w = 1024;
    this.h = 360;
    this.face = document.createElement('canvas');
    this.face.width = this.w;
    this.face.height = this.h;
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.ctx = this.canvas.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    this.dials = [
      { x: 112, y: 214, r: 82, a0: Math.PI * 0.85, a1: Math.PI * 1.65, max: 1, kind: 'fuel' },
      { x: 345, y: 186, r: 158, a0: Math.PI * 0.72, a1: Math.PI * 2.28, max: 240, kind: 'speed' },
      { x: 679, y: 186, r: 158, a0: Math.PI * 0.72, a1: Math.PI * 2.28, max: Math.ceil(redline / 1000 + 1) * 1000, kind: 'rpm' },
      { x: 912, y: 214, r: 82, a0: Math.PI * 1.35, a1: Math.PI * 2.15, max: 1, kind: 'temp' },
    ];
    this.drawFace();
    this.t = 1;
  }

  drawFace() {
    const g = this.face.getContext('2d');
    g.fillStyle = '#030303';
    g.fillRect(0, 0, this.w, this.h);
    const ORANGE = '#ff8a2c', RED = '#ff3a1c';
    g.shadowColor = 'rgba(255,120,30,0.9)';
    for (const d of this.dials) {
      // dial face
      const grad = g.createRadialGradient(d.x, d.y, d.r * 0.2, d.x, d.y, d.r * 1.05);
      grad.addColorStop(0, '#0d0a08');
      grad.addColorStop(1, '#050404');
      g.shadowBlur = 0;
      g.fillStyle = grad;
      g.beginPath();
      g.arc(d.x, d.y, d.r + 8, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = '#26201a';
      g.lineWidth = 4;
      g.stroke();
      g.shadowBlur = 10;
      const big = d.r > 100;
      const steps = d.kind === 'speed' ? 24 : d.kind === 'rpm' ? d.max / 500 : 4;
      for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const a = d.a0 + f * (d.a1 - d.a0);
        const major = d.kind === 'speed' ? i % 2 === 0 : d.kind === 'rpm' ? i % 2 === 0 : true;
        const red = d.kind === 'rpm' && f * d.max >= this.redline;
        g.strokeStyle = red ? RED : ORANGE;
        g.lineWidth = major ? (big ? 5 : 4) : 2.5;
        const r0 = d.r - 6, r1 = d.r - (major ? (big ? 26 : 16) : 14);
        g.beginPath();
        g.moveTo(d.x + Math.cos(a) * r0, d.y + Math.sin(a) * r0);
        g.lineTo(d.x + Math.cos(a) * r1, d.y + Math.sin(a) * r1);
        g.stroke();
        if (big && major) {
          const val = d.kind === 'speed' ? i * 10 : i / 2;
          g.fillStyle = red ? RED : ORANGE;
          g.font = '600 25px Arial';
          g.textAlign = 'center';
          g.textBaseline = 'middle';
          const rt = d.r - 50;
          g.fillText(String(val), d.x + Math.cos(a) * rt, d.y + Math.sin(a) * rt);
        }
      }
      g.fillStyle = ORANGE;
      g.textAlign = 'center';
      if (d.kind === 'speed') {
        g.font = '20px Arial';
        g.fillText('km/h', d.x, d.y + 62);
      } else if (d.kind === 'rpm') {
        g.font = '20px Arial';
        g.fillText('1/min x1000', d.x, d.y + 62);
      } else {
        g.font = 'bold 22px Arial';
        const a0 = d.a0, a1 = d.a1;
        const lo = d.kind === 'fuel' ? 'E' : 'C', hi = d.kind === 'fuel' ? 'F' : 'H';
        g.fillText(lo, d.x + Math.cos(a0) * (d.r - 36), d.y + Math.sin(a0) * (d.r - 36));
        g.fillText(hi, d.x + Math.cos(a1) * (d.r - 36), d.y + Math.sin(a1) * (d.r - 36));
        // small pictogram
        g.font = '24px Arial';
        g.fillText(d.kind === 'fuel' ? '⛽' : '🌡', d.x, d.y + 34);
      }
    }
    g.shadowBlur = 0;
  }

  draw(kmh, rpm, gear, fuel, temp, warn) {
    const g = this.ctx;
    g.drawImage(this.face, 0, 0);
    const vals = [fuel, kmh, rpm, temp];
    g.shadowColor = 'rgba(255,60,20,0.9)';
    this.dials.forEach((d, i) => {
      const f = Math.max(0, Math.min(1, vals[i] / d.max));
      const a = d.a0 + f * (d.a1 - d.a0);
      const r = d.r - (d.r > 100 ? 14 : 12);
      g.shadowBlur = 8;
      g.strokeStyle = '#ff4a1a';
      g.lineWidth = d.r > 100 ? 6 : 4.5;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(d.x - Math.cos(a) * r * 0.16, d.y - Math.sin(a) * r * 0.16);
      g.lineTo(d.x + Math.cos(a) * r, d.y + Math.sin(a) * r);
      g.stroke();
      g.shadowBlur = 0;
      g.fillStyle = '#121212';
      g.beginPath();
      g.arc(d.x, d.y, d.r > 100 ? 17 : 11, 0, Math.PI * 2);
      g.fill();
    });
    // odometer-style LCD between the big dials: gear and speed
    g.fillStyle = '#1a0d04';
    g.fillRect(470, 292, 84, 44);
    g.fillStyle = '#ffa04a';
    g.shadowColor = 'rgba(255,140,40,0.8)';
    g.shadowBlur = 6;
    g.font = 'bold 34px Arial';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(gear, 512, 315);
    g.shadowBlur = 0;
    // warning lamps
    const lamp = (x, on, col, txt) => {
      g.fillStyle = on ? col : '#140c08';
      g.beginPath();
      g.arc(x, 330, 11, 0, Math.PI * 2);
      g.fill();
      if (on) {
        g.fillStyle = '#000';
        g.font = 'bold 13px Arial';
        g.fillText(txt, x, 331);
      }
    };
    lamp(420, warn.brake, '#ff3020', 'P');
    lamp(604, warn.engine, '#ffb020', '!');
    lamp(640, warn.battery, '#ff3020', 'B');
    this.tex.needsUpdate = true;
  }
}

/*
 * Build the cockpit for a model car. `info` holds optional boxes of the
 * model's own steering wheel and gauges (in car space) to place things.
 */
export function buildCockpit(def, lay, info, opts = {}) {
  const m = mats();
  const root = new THREE.Group();
  root.visible = false;

  // wheel centre and size
  const center = new THREE.Vector3();
  let R = 0.19;
  if (opts.center) {
    center.set(...opts.center);
    R = opts.R ?? R;
  } else if (info.steerBox) {
    info.steerBox.getCenter(center);
    const s = info.steerBox.getSize(new THREE.Vector3());
    R = THREE.MathUtils.clamp(s.x / 2 - 0.012, 0.165, 0.2);
  } else if (info.clusterBox) {
    info.clusterBox.getCenter(center).add(new THREE.Vector3(0, -0.11, -0.2));
  } else {
    center.set(lay.hw * 0.42, def.belt + 0.02, lay.zWS - 0.66);
  }
  if (opts.wheelOffset) center.add(new THREE.Vector3(...opts.wheelOffset));
  const tilt = opts.tilt ?? 0.4;
  const holder = new THREE.Group();
  holder.position.copy(center);
  holder.rotation.set(tilt, Math.PI, 0);
  root.add(holder);

  const { group: wheel, tube } = buildWheel(R);
  const spinner = new THREE.Group();
  spinner.add(wheel);
  holder.add(spinner);
  // steering column
  const col = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 0.3, 16).rotateX(Math.PI / 2), m.hub);
  col.position.z = -0.17;
  holder.add(col);

  // hands: pivot follows the wheel up to ~70 degrees, then the wheel slides under them
  const handPivot = new THREE.Group();
  holder.add(handPivot);
  const hands = [];
  const rigged = buildRiggedHands({ holder, parent: root, R, tube });
  for (const side of rigged ? [] : [1, -1]) {
    const mirror = new THREE.Group();
    mirror.scale.x = side;
    handPivot.add(mirror);
    const hd = buildHand(tube);
    hd.group.position.set(R, 0.0, 0);
    hd.group.rotation.z = 0.1; // a touch above 3 o'clock
    mirror.add(hd.group);
    // forearm and cuff, oriented every frame towards a fixed elbow
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.046, 0.033, 1, 16, 1), m.sleeve);
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.032, 0.06, 16, 1), m.glove);
    holder.add(sleeve, cuff);
    hands.push({ side, wrist: hd.wrist, sleeve, cuff, elbow: new THREE.Vector3(side * 0.34, -0.46, 0.34) });
  }

  // instrument cluster behind the wheel, with a dark backing panel and hood
  const cluster = new Cluster(def.redline);
  const cw = 0.36, ch = cw * (cluster.h / cluster.w);
  const panel = new THREE.Group();
  if (opts.cluster) panel.position.set(...opts.cluster);
  else if (info.clusterBox) {
    info.clusterBox.getCenter(panel.position);
    panel.position.x = center.x;
    panel.position.z = info.clusterBox.min.z - 0.012;
  } else panel.position.copy(center).add(new THREE.Vector3(0, 0.05, 0.22));
  panel.rotation.set(opts.clusterTilt ?? 0.25, Math.PI, 0);
  root.add(panel);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(cw, ch), new THREE.MeshBasicMaterial({ map: cluster.tex }));
  face.material.color.setScalar(2.2);
  panel.add(face);
  const back = new THREE.Mesh(new THREE.PlaneGeometry(cw + 0.06, ch + 0.05), m.panel);
  back.position.z = -0.004;
  panel.add(back);

  // camera position relative to the wheel (car space)
  // cold snow light coming through the windscreen, so the gloves and the wheel read in the dark
  const fill = new THREE.PointLight(0xc4ccd8, 0, 1.8, 1.4);
  fill.position.copy(center).add(new THREE.Vector3(0, 0.38, 0.3));
  root.add(fill);

  const eye = center.clone().add(new THREE.Vector3(...(opts.eyeOffset || [0, 0.235, -0.5])));
  if (rigged) rigged.eye = eye;

  // rear-view mirror on the windscreen header
  const mirrorPos = new THREE.Vector3(0, eye.y + 0.13, eye.z + 0.56);
  if (opts.mirrorOffset) mirrorPos.add(new THREE.Vector3(...opts.mirrorOffset));
  const mirrorGroup = new THREE.Group();
  mirrorGroup.position.copy(mirrorPos);
  mirrorGroup.rotation.set(-0.06, Math.PI + 0.16, 0);
  const frame = new THREE.Mesh(new RoundedBoxGeometry(0.27, 0.085, 0.03, 3, 0.012), m.mirrorFrame);
  mirrorGroup.add(frame);
  const mirrorRT = opts.mirrorRT || null;
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(0.255, 0.07), new THREE.MeshBasicMaterial({ color: 0x9aa4ae, map: mirrorRT ? mirrorRT.texture : null }));
  glass.position.z = 0.016;
  if (mirrorRT) glass.material.color.setScalar(1.0);
  mirrorGroup.add(glass);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.07, 8), m.mirrorFrame);
  stem.position.set(0, 0.07, -0.01);
  mirrorGroup.add(stem);
  root.add(mirrorGroup);

  const _w = new THREE.Vector3(), _d = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0);
  let angle = 0;
  return {
    root, eye, holder, center, R, tilt, cluster, fill, rigged, spinner, mirror: mirrorGroup, mirrorGlass: glass,
    setSteer(a) {
      angle = a;
      spinner.rotation.z = a;
      handPivot.rotation.z = THREE.MathUtils.clamp(a, -1.25, 1.25);
    },
    update(dt) {
      // hands keep their grip state even while the cabin is hidden
      if (rigged) { holder.updateWorldMatrix(true, true); rigged.update(angle, dt); }
      if (!root.visible) return;
      holder.updateWorldMatrix(true, true);
      for (const h of hands) {
        h.wrist.getWorldPosition(_w);
        holder.worldToLocal(_w);
        _d.subVectors(h.elbow, _w);
        const len = _d.length();
        _d.divideScalar(len);
        h.sleeve.position.copy(_w).addScaledVector(_d, len / 2 + 0.05);
        h.sleeve.quaternion.setFromUnitVectors(_up, _d);
        h.sleeve.scale.set(1, len, 1);
        h.cuff.position.copy(_w).addScaledVector(_d, 0.015);
        h.cuff.quaternion.copy(h.sleeve.quaternion);
      }
    },
    get angle() { return angle; },
  };
}

/*
 * Remove the triangles of a model's own steering wheel from merged interior
 * meshes (car space), so the animated wheel can take its place.
 */
export function carveWheel(meshes, ck) {
  const inv = new THREE.Matrix4().copy(ck.holder.matrix).invert();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const R = ck.R + 0.035;
  for (const o of meshes) {
    const geo = o.geometry.clone();
    geo.userData = {};
    const pos = geo.attributes.position;
    const idx = geo.index ? geo.index.array : null;
    const n = (idx ? idx.length : pos.count) / 3;
    const keep = [];
    for (let t = 0; t < n; t++) {
      const i0 = idx ? idx[t * 3] : t * 3, i1 = idx ? idx[t * 3 + 1] : t * 3 + 1, i2 = idx ? idx[t * 3 + 2] : t * 3 + 2;
      a.fromBufferAttribute(pos, i0);
      b.fromBufferAttribute(pos, i1);
      c.fromBufferAttribute(pos, i2);
      a.add(b).add(c).divideScalar(3).applyMatrix4(inv);
      const r = Math.hypot(a.x, a.y);
      const inWheel = Math.abs(a.z) < 0.07 && r < R;
      const inColumn = r < 0.085 && a.z < 0 && a.z > -0.32;
      if (!inWheel && !inColumn) keep.push(i0, i1, i2);
    }
    geo.setIndex(keep);
    o.geometry = geo;
  }
}
