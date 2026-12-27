import * as THREE from 'three';
import { canvasTex, markShared } from './util.js';

/*
 * Night illumination of the cabin, like a real car with the lights on: every
 * control carries its own amber backlight, not just the gauges. The radio,
 * climate panel, hazard switch, light switch, window switches, gear knob and
 * the wheel buttons are drawn as backlit panels and placed onto the model's
 * own dashboard by ray casts from the driver's eye, so they sit flush on any
 * of the cars.
 */

const AMBER = '#ffa040', AMBER_DIM = '#c86a22', RED = '#ff3a22', GREEN = '#7dff6a';
const BG = '#0b0b0c';

function glowText(g, text, x, y, size, color = AMBER, align = 'center', weight = 600) {
  g.font = `${weight} ${size}px "Segoe UI", Arial, sans-serif`;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.shadowColor = color;
  g.shadowBlur = size * 0.45;
  g.fillStyle = color;
  g.fillText(text, x, y);
  g.shadowBlur = 0;
}

function plate(g, w, h) {
  g.fillStyle = BG;
  g.fillRect(0, 0, w, h);
  const gr = g.createLinearGradient(0, 0, 0, h);
  gr.addColorStop(0, 'rgba(255,255,255,0.05)');
  gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = '#1c1c1f';
  g.lineWidth = 4;
  g.strokeRect(2, 2, w - 4, h - 4);
}

function knob(g, x, y, r) {
  const gr = g.createRadialGradient(x - r * 0.3, y - r * 0.3, r * 0.1, x, y, r);
  gr.addColorStop(0, '#2c2c30');
  gr.addColorStop(1, '#101012');
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
  g.strokeStyle = '#2a2a2e';
  g.lineWidth = 2;
  g.stroke();
}

function button(g, x, y, w, h, label, size, led) {
  g.fillStyle = '#141416';
  g.fillRect(x, y, w, h);
  g.strokeStyle = '#232326';
  g.lineWidth = 2;
  g.strokeRect(x, y, w, h);
  glowText(g, label, x + w / 2, y + h / 2 + (led ? 4 : 0), size, AMBER_DIM);
  if (led) {
    g.shadowColor = led;
    g.shadowBlur = 8;
    g.fillStyle = led;
    g.fillRect(x + w / 2 - 7, y + 6, 14, 4);
    g.shadowBlur = 0;
  }
}

/* Radio with a dot-matrix display, preset buttons and the hazard switch on top. */
function radioTex(time) {
  return canvasTex(512, 256, (g, w, h) => {
    plate(g, w, h);
    // hazard switch
    g.fillStyle = '#1a1214';
    g.fillRect(w / 2 - 34, 10, 68, 40);
    g.shadowColor = RED;
    g.shadowBlur = 12;
    g.strokeStyle = RED;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(w / 2, 17); g.lineTo(w / 2 + 16, 43); g.lineTo(w / 2 - 16, 43); g.closePath();
    g.stroke();
    g.shadowBlur = 0;
    // display
    g.fillStyle = '#140a02';
    g.fillRect(110, 62, 292, 86);
    g.strokeStyle = '#2a1a0c';
    g.strokeRect(110, 62, 292, 86);
    glowText(g, 'FM1', 130, 88, 22, AMBER, 'left');
    glowText(g, '102.4', 356, 100, 52, AMBER, 'right', 700);
    glowText(g, 'MHz', 392, 128, 16, AMBER_DIM, 'right');
    glowText(g, 'ST', 130, 128, 16, AMBER_DIM, 'left');
    glowText(g, time, 230, 128, 16, AMBER_DIM, 'center');
    // knobs
    knob(g, 56, 104, 38);
    knob(g, 456, 104, 38);
    for (const x of [56, 456]) {
      g.shadowColor = AMBER; g.shadowBlur = 6; g.fillStyle = AMBER;
      g.fillRect(x - 2, 70, 4, 10);
      g.shadowBlur = 0;
    }
    glowText(g, 'VOL', 56, 158, 15, AMBER_DIM);
    glowText(g, 'TUNE', 456, 158, 15, AMBER_DIM);
    // presets
    for (let i = 0; i < 6; i++) button(g, 104 + i * 51, 176, 45, 40, String(i + 1), 22);
    glowText(g, 'AM·FM', 56, 200, 14, AMBER_DIM);
    glowText(g, 'SCAN', 456, 200, 14, AMBER_DIM);
  });
}

/* Climate panel: temperature, fan and air-flow knobs with lit scales, three buttons. */
function climateTex() {
  return canvasTex(512, 200, (g, w, h) => {
    plate(g, w, h);
    const knobs = [[96, 82], [256, 82], [416, 82]];
    for (const [x, y] of knobs) knob(g, x, y, 46);
    // temperature arc, blue to red dots
    for (let i = 0; i <= 12; i++) {
      const a = Math.PI * (0.8 + (1.4 * i) / 12);
      const t = i / 12;
      const col = `rgb(${Math.round(80 + 175 * t)},${Math.round(150 - 80 * t)},${Math.round(255 - 215 * t)})`;
      g.shadowColor = col; g.shadowBlur = 6; g.fillStyle = col;
      g.beginPath(); g.arc(96 + Math.cos(a) * 62, 82 + Math.sin(a) * 62, 3.2, 0, Math.PI * 2); g.fill();
    }
    g.shadowBlur = 0;
    // fan speeds
    ['0', '1', '2', '3', '4'].forEach((s, i) => {
      const a = Math.PI * (0.85 + (1.3 * i) / 4);
      glowText(g, s, 256 + Math.cos(a) * 64, 82 + Math.sin(a) * 64, 16, AMBER);
    });
    // air flow icons as short strokes
    for (let i = 0; i < 4; i++) {
      const a = Math.PI * (0.85 + (1.3 * i) / 3);
      const x = 416 + Math.cos(a) * 64, y = 82 + Math.sin(a) * 64;
      g.shadowColor = AMBER; g.shadowBlur = 6; g.strokeStyle = AMBER; g.lineWidth = 2.5;
      g.beginPath(); g.moveTo(x - 7, y + 4); g.lineTo(x + 6, y - 4 + i); g.stroke();
      g.shadowBlur = 0;
    }
    // knob pointers
    for (const [x, y] of knobs) {
      g.shadowColor = AMBER; g.shadowBlur = 6; g.fillStyle = AMBER;
      g.fillRect(x - 2, y - 40, 4, 14);
      g.shadowBlur = 0;
    }
    button(g, 150, 150, 64, 38, 'A/C', 17, GREEN);
    button(g, 224, 150, 64, 38, '⟲', 20, null);
    button(g, 298, 150, 64, 38, 'REAR', 15, AMBER);
  });
}

function lightSwitchTex() {
  return canvasTex(128, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = BG;
    g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
    knob(g, 64, 64, 34);
    const marks = [['0', -2.3], ['≡D', -1.57], ['≡O', -0.85]];
    for (const [s, a] of marks) glowText(g, s, 64 + Math.cos(a) * 48, 64 + Math.sin(a) * 48, 15, AMBER);
    g.shadowColor = AMBER; g.shadowBlur = 6; g.fillStyle = AMBER;
    g.save(); g.translate(64, 64); g.rotate(-0.85 + Math.PI / 2); g.fillRect(-2, -32, 4, 14); g.restore();
    g.shadowBlur = 0;
  });
}

function windowSwitchTex() {
  return canvasTex(256, 96, (g, w, h) => {
    plate(g, w, h);
    for (let i = 0; i < 4; i++) {
      const x = 14 + i * 60;
      g.fillStyle = '#141416';
      g.fillRect(x, 18, 50, 60);
      glowText(g, '▲', x + 25, 36, 16, AMBER_DIM);
      glowText(g, '▼', x + 25, 62, 16, AMBER_DIM);
    }
  });
}

function gearTex() {
  return canvasTex(128, 128, (g, w, h) => {
    g.fillStyle = '#121214';
    g.beginPath(); g.arc(64, 64, 62, 0, Math.PI * 2); g.fill();
    g.shadowColor = AMBER; g.shadowBlur = 5; g.strokeStyle = AMBER; g.lineWidth = 3;
    g.beginPath();
    g.moveTo(34, 40); g.lineTo(34, 88); g.moveTo(64, 40); g.lineTo(64, 88); g.moveTo(94, 40); g.lineTo(94, 88);
    g.moveTo(34, 64); g.lineTo(94, 64);
    g.stroke();
    g.shadowBlur = 0;
    [['1', 34, 30], ['3', 64, 30], ['5', 94, 30], ['2', 34, 100], ['4', 64, 100], ['R', 94, 100]].forEach(([s, x, y]) => glowText(g, s, x, y, 18, AMBER));
  });
}

function clockTex() {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 64;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const draw = (time, temp) => {
    const g = c.getContext('2d');
    plate(g, 256, 64);
    g.fillStyle = '#140a02';
    g.fillRect(10, 10, 236, 44);
    glowText(g, time, 76, 33, 30, AMBER, 'center', 700);
    glowText(g, temp, 186, 33, 26, AMBER, 'center', 700);
    tex.needsUpdate = true;
  };
  return { tex, draw };
}

function wheelButtonsTex(side) {
  return canvasTex(128, 64, (g, w, h) => {
    g.fillStyle = '#0d0d0e';
    g.fillRect(0, 0, w, h);
    const labels = side > 0 ? ['+', '−', 'RES'] : ['◄', '►', 'VOL'];
    labels.forEach((s, i) => {
      g.fillStyle = '#151517';
      g.fillRect(6 + i * 41, 10, 35, 44);
      glowText(g, s, 23 + i * 41, 32, s.length > 1 ? 11 : 22, AMBER_DIM);
    });
  });
}

const litMat = (map, bright = 1.5) => {
  const m = new THREE.MeshBasicMaterial({ map, transparent: true, toneMapped: true });
  m.color.setScalar(bright);
  return m;
};

const _ray = new THREE.Raycaster();

/*
 * root:    cockpit root, in car space (+Z forward, +X to the left of a car)
 * eye:     driver's eye, car space
 * center:  steering wheel centre, car space
 * meshes:  the model's interior meshes to place panels on
 * spokes:  { left, right } groups on the turning wheel for the wheel buttons
 */
export function buildCabinLights({ root, eye, center, meshes, spinner, R }) {
  const group = new THREE.Group();
  root.add(group);
  root.updateWorldMatrix(true, true);
  for (const m of meshes) m.updateWorldMatrix(true, false);
  const inv = root.matrixWorld.clone().invert();
  const eyeW = root.localToWorld(eye.clone());

  // put a panel on the first surface the eye sees in that direction
  const place = (target, w, h, mat, { push = 0.004, face = 0.6, fallback = target, required = false } = {}) => {
    const tW = root.localToWorld(target.clone());
    const dir = tW.clone().sub(eyeW).normalize();
    _ray.set(eyeW, dir);
    _ray.far = 2.5;
    const hit = meshes.length ? _ray.intersectObjects(meshes, false).find((h) => h.distance > 0.25) : null;
    if (!hit && required) return null;
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    let p, n;
    if (hit) {
      p = hit.point.clone().applyMatrix4(inv);
      n = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld).transformDirection(inv) : null;
    } else p = fallback.clone();
    const toEye = eye.clone().sub(p).normalize();
    if (!n || n.dot(toEye) < 0.2) n = toEye.clone();
    // mostly flush with the panel, turned a little towards the driver so it reads
    const look = n.clone().lerp(toEye, 1 - face).normalize();
    p.addScaledVector(look, push);
    mesh.position.copy(p);
    mesh.lookAt(p.clone().add(look));
    mesh.renderOrder = 2;
    group.add(mesh);
    return mesh;
  };

  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const c = center;
  // the centre stack sits between the seats, ahead of the wheel and lower
  const radio = place(new THREE.Vector3(0, c.y - 0.03, c.z + 0.34), 0.19, 0.095, litMat(radioTex(time), 1.35));
  const climate = place(new THREE.Vector3(0, c.y - 0.16, c.z + 0.3), 0.2, 0.078, litMat(climateTex(), 1.35));
  // clock and outside temperature high in the centre of the dash
  const clock = clockTex();
  clock.draw(time, '−34°C');
  place(new THREE.Vector3(0, c.y + 0.05, c.z + 0.42), 0.12, 0.03, litMat(clock.tex, 1.4), { required: true, face: 0.3 });
  // headlight switch on the dash, outboard of the wheel
  const sideX = Math.sign(c.x || 1);
  place(new THREE.Vector3(c.x + sideX * 0.3, c.y - 0.05, c.z + 0.12), 0.06, 0.06, litMat(lightSwitchTex(), 1.4));
  // window switches on the driver's door armrest
  place(new THREE.Vector3(c.x + sideX * 0.48, c.y - 0.15, c.z - 0.1), 0.1, 0.038, litMat(windowSwitchTex(), 1.3), { face: 0.35 });

  // gear lever on the console: boot, stick and a knob with a lit shift pattern
  const lever = new THREE.Group();
  const boot = new THREE.Mesh(new THREE.ConeGeometry(0.055, 0.09, 16, 1, true), new THREE.MeshStandardMaterial({ color: 0x111112, roughness: 0.9, side: THREE.DoubleSide }));
  boot.position.y = 0.045;
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.01, 0.12, 8), new THREE.MeshStandardMaterial({ color: 0x1a1a1b, roughness: 0.6 }));
  stick.position.y = 0.1;
  const knobM = new THREE.Mesh(new THREE.SphereGeometry(0.024, 20, 12), new THREE.MeshStandardMaterial({ color: 0x141415, roughness: 0.45 }));
  knobM.scale.y = 0.85;
  knobM.position.y = 0.165;
  const top = new THREE.Mesh(new THREE.CircleGeometry(0.019, 24), litMat(gearTex(), 1.3));
  top.rotation.x = -Math.PI / 2;
  top.rotation.z = Math.PI;
  top.position.y = 0.186;
  lever.add(boot, stick, knobM, top);
  // drop it onto the console between the seats
  const above = root.localToWorld(new THREE.Vector3(c.x * 0.15, eye.y, eye.z + 0.32));
  _ray.set(above, new THREE.Vector3(0, -1, 0).transformDirection(root.matrixWorld));
  _ray.far = 1.5;
  const floor = meshes.length ? _ray.intersectObjects(meshes, false)[0] : null;
  lever.position.copy(floor ? floor.point.applyMatrix4(inv) : new THREE.Vector3(c.x * 0.15, eye.y - 0.62, eye.z + 0.32));
  group.add(lever);

  // buttons on the wheel spokes turn with the wheel
  for (const s of [1, -1]) {
    const b = new THREE.Mesh(new THREE.PlaneGeometry(R * 0.36, R * 0.18), litMat(wheelButtonsTex(s), 1.2));
    b.position.set(s * R * 0.55, -R * 0.08, -R * 0.05 + R * 0.05);
    spinner.add(b);
  }

  // no point lights here: a bare point light shows up as a hot square in the glossy windscreen
  return { group, clock, climate, radio, lever };
}
