import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32, canvasTex, radialTex, hash3, clamp, wrapAngle, markShared } from './util.js';

export const SPACING = 2; // metres between centre-line points
export const CHUNK = 60; // points per chunk (120 m)
export const ROAD_W = 11;
export const LANE = ROAD_W / 4; // lane centre offset from the middle
const HW = ROAD_W / 2;
const CELL = 8; // spatial hash cell for tree colliders

function makeRoadTexture() {
  return canvasTex(256, 512, (g, w, h) => {
    g.fillStyle = '#aab3bf';
    g.fillRect(0, 0, w, h);
    const img = g.getImageData(0, 0, w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 24;
      img.data[i] += n;
      img.data[i + 1] += n;
      img.data[i + 2] += n + 2;
    }
    g.putImageData(img, 0, 0);
    // packed tyre tracks, two per lane
    for (const t of [0.15, 0.36, 0.64, 0.85]) {
      for (let k = 0; k < 160; k++) {
        g.fillStyle = `rgba(62,72,88,${0.04 + Math.random() * 0.07})`;
        const x = t * w + (Math.random() - 0.5) * 16;
        g.fillRect(x - 7, Math.random() * h, 14, 20 + Math.random() * 70);
      }
    }
    // icy glints
    for (let k = 0; k < 24; k++) {
      g.fillStyle = `rgba(205,220,240,${Math.random() * 0.16})`;
      g.beginPath();
      g.ellipse(Math.random() * w, Math.random() * h, 8 + Math.random() * 30, 20 + Math.random() * 80, 0, 0, Math.PI * 2);
      g.fill();
    }
    // loose snow towards the edges
    const gr = g.createLinearGradient(0, 0, w, 0);
    gr.addColorStop(0, 'rgba(236,241,248,0.85)');
    gr.addColorStop(0.07, 'rgba(236,241,248,0)');
    gr.addColorStop(0.47, 'rgba(236,241,248,0)');
    gr.addColorStop(0.5, 'rgba(236,241,248,0.25)');
    gr.addColorStop(0.53, 'rgba(236,241,248,0)');
    gr.addColorStop(0.93, 'rgba(236,241,248,0)');
    gr.addColorStop(1, 'rgba(236,241,248,0.85)');
    g.fillStyle = gr;
    g.fillRect(0, 0, w, h);
  });
}

function makeSnowTexture() {
  return canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#e4eaf2';
    g.fillRect(0, 0, w, h);
    const img = g.getImageData(0, 0, w, h);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = (Math.random() - 0.5) * 14;
      img.data[i] += n;
      img.data[i + 1] += n;
      img.data[i + 2] += n;
    }
    g.putImageData(img, 0, 0);
    for (let k = 0; k < 60; k++) {
      g.fillStyle = `rgba(150,170,200,${Math.random() * 0.08})`;
      const x = Math.random() * w, y = Math.random() * h, r = 6 + Math.random() * 28;
      for (const [ox, oy] of [[0, 0], [w, 0], [-w, 0], [0, h], [0, -h]]) {
        g.beginPath();
        g.ellipse(x + ox, y + oy, r, r * 0.6, 0, 0, Math.PI * 2);
        g.fill();
      }
    }
  });
}

// Tangent-space normal map from a tiling height function h(u, v) in 0..1.
function makeNormalMap(size, height, strength = 2) {
  const H = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) H[y * size + x] = height(x / size, y / size);
  return canvasTex(size, size, (g) => {
    const img = g.createImageData(size, size);
    const at = (x, y) => H[((y + size) % size) * size + ((x + size) % size)];
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = (at(x + 1, y) - at(x - 1, y)) * strength;
        const dy = (at(x, y + 1) - at(x, y - 1)) * strength;
        const l = Math.hypot(dx, dy, 1);
        const i = (y * size + x) * 4;
        img.data[i] = (-dx / l * 0.5 + 0.5) * 255;
        img.data[i + 1] = (dy / l * 0.5 + 0.5) * 255;
        img.data[i + 2] = (1 / l * 0.5 + 0.5) * 255;
        img.data[i + 3] = 255;
      }
    }
    g.putImageData(img, 0, 0);
  }, { srgb: false });
}

// tiling value noise
function tileNoise(u, v, f, seed) {
  const x = u * f, y = v * f;
  const x0 = Math.floor(x), y0 = Math.floor(y);
  const sx = x - x0, sy = y - y0;
  const w = (a) => ((a % f) + f) % f;
  const r = (i, j) => hash3(w(i), w(j), seed);
  const a = r(x0, y0), b = r(x0 + 1, y0), c = r(x0, y0 + 1), d = r(x0 + 1, y0 + 1);
  const ux = sx * sx * (3 - 2 * sx), uy = sy * sy * (3 - 2 * sy);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
const fbm = (u, v, seed) => tileNoise(u, v, 4, seed) * 0.5 + tileNoise(u, v, 8, seed + 1) * 0.25 + tileNoise(u, v, 16, seed + 2) * 0.15 + tileNoise(u, v, 64, seed + 3) * 0.1;

// Snow glitter: tiny view-dependent sparkles, lit only where light actually falls.
function addSparkle(mat, density = 0.9965, scale = 55) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSparkW;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvSparkW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vSparkW;\nfloat sparkH(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }')
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        {
          vec3 cell = floor(vSparkW * ${scale.toFixed(1)});
          vec3 vdir = normalize(cameraPosition - vSparkW);
          float s = sparkH(cell + floor(vdir * 6.0));
          float sp = smoothstep(${density}, 1.0, s);
          reflectedLight.directSpecular += sp * 14.0 * reflectedLight.directDiffuse;
        }`);
  };
  mat.customProgramCacheKey = () => 'sparkle' + density + scale;
}

/*
 * A spruce branch drawn on a canvas: a feathery frond of needles on side
 * twigs with clumps of snow on top. u runs from the trunk (0) to the tip (1).
 */
function makeBranchTexture() {
  const rnd = mulberry32(7);
  return canvasTex(512, 256, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    const cy = h / 2;
    const half = (u) => Math.sin(Math.PI * Math.pow(Math.min(1, u * 1.05), 0.65)) * (1 - 0.35 * u) * h * 0.46;
    const needles = (x0, y0, x1, y1, len, dens) => {
      const n = Math.hypot(x1 - x0, y1 - y0) * dens;
      for (let i = 0; i < n; i++) {
        const f = rnd();
        const x = x0 + (x1 - x0) * f, y = y0 + (y1 - y0) * f;
        const a = Math.atan2(y1 - y0, x1 - x0) + (rnd() < 0.5 ? 1 : -1) * (0.7 + rnd() * 0.6);
        const l = len * (0.6 + rnd() * 0.6);
        const shade = 10 + Math.floor(rnd() * 18);
        g.strokeStyle = `rgb(${shade * 0.55 | 0},${shade + 10},${shade * 0.75 | 0})`;
        g.lineWidth = 1.6;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        g.stroke();
      }
    };
    // side twigs, swept towards the tip
    for (let i = 0; i < 26; i++) {
      const u = 0.05 + i * 0.036;
      const x = u * w;
      const reach = half(u);
      for (const s of [-1, 1]) {
        const ex = x + reach * 0.55, ey = cy + s * reach * (0.85 + rnd() * 0.15);
        g.strokeStyle = '#2a1d14';
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(x, cy);
        g.lineTo(ex, ey);
        g.stroke();
        needles(x, cy, ex, ey, 13 * (1 - u * 0.4), 1.5);
      }
    }
    // main twig
    g.strokeStyle = '#33241a';
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(0, cy);
    g.lineTo(w * 0.97, cy);
    g.stroke();
    needles(0, cy, w * 0.97, cy, 12, 0.6);
    // snow clumps resting on the frond
    for (let i = 0; i < 70; i++) {
      const u = 0.12 + Math.pow(rnd(), 0.8) * 0.75;
      const reach = half(u) * 0.75;
      const x = u * w + (rnd() - 0.5) * 20, y = cy + (rnd() - 0.5) * 2 * reach;
      const r = 4 + rnd() * 10 * (1 - u * 0.5);
      const grd = g.createRadialGradient(x, y - r * 0.3, 0, x, y, r);
      grd.addColorStop(0, 'rgba(244,247,252,1)');
      grd.addColorStop(0.7, 'rgba(214,224,236,0.95)');
      grd.addColorStop(1, 'rgba(200,212,228,0)');
      g.fillStyle = grd;
      g.beginPath();
      g.ellipse(x, y, r * 1.4, r, 0, 0, Math.PI * 2);
      g.fill();
    }
  });
}

function makeTreeGeometry() {
  const rnd = mulberry32(11);
  const trunk = new THREE.CylinderGeometry(0.09, 0.24, 4.5, 8);
  trunk.translate(0, 2.25, 0);

  // dark inner volume so the crown never looks hollow
  const core = new THREE.ConeGeometry(0.95, 7.0, 10, 1, true);
  core.translate(0, 1.1 + 3.6, 0);
  {
    const col = new Float32Array(core.attributes.position.count * 3);
    for (let i = 0; i < col.length; i += 3) { col[i] = 0.01; col[i + 1] = 0.022; col[i + 2] = 0.016; }
    core.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }

  // branch cards: a flat frond plus a narrower upright one, drooping towards the tip
  const parts = [];
  const tiers = 12;
  const card = (L, W, vertical) => {
    const g = new THREE.PlaneGeometry(L, W, 3, 1);
    g.translate(L / 2, 0, 0);
    if (vertical) g.scale(1, 0.62, 1);
    else g.rotateX(-Math.PI / 2);
    return g;
  };
  for (let t = 0; t < tiers; t++) {
    const k = t / (tiers - 1);
    const y = 1.0 + Math.pow(k, 0.92) * 6.9;
    const L = 2.75 * Math.pow(1 - k, 0.95) + 0.35;
    const nb = k < 0.6 ? 8 : 6;
    for (let j = 0; j < nb; j++) {
      const ang = (j / nb) * Math.PI * 2 + t * 0.93 + (rnd() - 0.5) * 0.4;
      const len = L * (0.85 + rnd() * 0.3);
      const droop = len * (0.28 + rnd() * 0.12);
      for (const vertical of [false, true]) {
        const g = card(len, len * 0.78, vertical);
        const p = g.attributes.position;
        for (let i = 0; i < p.count; i++) {
          const f = p.getX(i) / len;
          p.setY(i, p.getY(i) + 0.12 * len * f - droop * f * f);
        }
        g.rotateY(ang);
        g.translate(0, y + (rnd() - 0.5) * 0.25, 0);
        const tint = 0.85 + rnd() * 0.3;
        const col = new Float32Array(p.count * 3);
        const uv = g.attributes.uv;
        for (let i = 0; i < p.count; i++) {
          const ao = (0.3 + 0.7 * THREE.MathUtils.smoothstep(uv.getX(i), 0, 0.7)) * (0.75 + 0.25 * k) * tint;
          col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = ao;
        }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
        parts.push(g);
      }
    }
  }
  // the leader at the top
  for (const a of [0, Math.PI / 2]) {
    const g = new THREE.PlaneGeometry(1.4, 0.55, 1, 1);
    g.rotateZ(Math.PI / 2); // u runs up the leader
    g.rotateY(a);
    g.translate(0, 7.2 + 0.7, 0);
    const col = new Float32Array(g.attributes.position.count * 3).fill(0.9);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    parts.push(g);
  }
  const branches = mergeGeometries(parts);
  // normals lean outward and up so both the moon and the headlights catch the snow
  const p = branches.attributes.position;
  const n = branches.attributes.normal;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i), 0, p.getZ(i));
    if (v.lengthSq() < 1e-6) v.set(1, 0, 0);
    v.normalize().multiplyScalar(0.6);
    v.y = 0.8;
    v.normalize();
    n.setXYZ(i, v.x, v.y, v.z);
  }
  return { trunk: markShared(trunk), crown: markShared(core), branches: markShared(branches) };
}

class Snowfall {
  constructor(scene) {
    this.N = 11000;
    this.box = [40, 20, 40];
    const pos = new Float32Array(this.N * 3);
    const size = new Float32Array(this.N);
    for (let i = 0; i < this.N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * this.box[0];
      pos[i * 3 + 1] = Math.random() * this.box[1] - 6;
      pos[i * 3 + 2] = (Math.random() - 0.5) * this.box[2];
      size[i] = 0.5 + Math.pow(Math.random(), 2) * 1.6;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
    // flakes glow warm inside the headlight beams and stay out of the cabin
    this.uniforms = {
      map: { value: radialTex(64, [[0, 'rgba(255,255,255,1)'], [0.35, 'rgba(255,255,255,0.8)'], [1, 'rgba(255,255,255,0)']]) },
      scale: { value: 800 },
      headL: { value: new THREE.Vector3() },
      headR: { value: new THREE.Vector3() },
      headDir: { value: new THREE.Vector3(0, 0, 1) },
      lightOn: { value: 1 },
      carInv: { value: new THREE.Matrix4() },
      carBox: { value: new THREE.Vector3(1, 1.5, 2.5) },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute float size;
        uniform float scale, lightOn;
        uniform vec3 headL, headR, headDir, carBox;
        uniform mat4 carInv;
        varying vec3 vCol;
        varying float vAlpha;
        float beam(vec3 p, vec3 h) {
          vec3 d = p - h;
          float dist = length(d);
          float c = dot(d / max(dist, 1e-3), headDir);
          return smoothstep(0.84, 0.975, c) / (1.0 + 0.012 * dist * dist);
        }
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vec3 lp = (carInv * wp).xyz;
          bool inCar = abs(lp.x) < carBox.x && lp.y > -0.2 && lp.y < carBox.y && abs(lp.z) < carBox.z;
          vec4 mv = viewMatrix * wp;
          float depth = -mv.z;
          gl_Position = projectionMatrix * mv;
          gl_PointSize = inCar ? 0.0 : min(14.0, size * 0.038 * scale / max(depth, 0.05));
          float lit = (beam(wp.xyz, headL) + beam(wp.xyz, headR)) * lightOn;
          vCol = vec3(0.075, 0.068, 0.06) + vec3(1.0, 0.8, 0.56) * lit * 4.0;
          vAlpha = smoothstep(1.2, 3.5, depth) * (1.0 - smoothstep(18.0, 22.0, depth));
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map;
        varying vec3 vCol;
        varying float vAlpha;
        void main() {
          float a = texture2D(map, gl_PointCoord).a * vAlpha;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vCol * a, a);
        }`,
    });
    this.points = new THREE.Points(geo, mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.t = 0;
  }
  update(dt, cam) {
    this.t += dt;
    const p = this.points.geometry.attributes.position.array;
    const [bx, by, bz] = this.box;
    const wx = 0.8, wz = 0.3;
    for (let i = 0; i < this.N; i++) {
      const j = i * 3;
      p[j] += (wx + Math.sin(this.t * 0.7 + i) * 0.4) * dt;
      p[j + 1] -= (1.3 + (i % 7) * 0.12) * dt;
      p[j + 2] += (wz + Math.cos(this.t * 0.6 + i * 1.3) * 0.4) * dt;
      let r = p[j] - cam.x;
      if (r > bx / 2) p[j] -= bx;
      else if (r < -bx / 2) p[j] += bx;
      r = p[j + 1] - cam.y;
      if (r < -8) p[j + 1] += by;
      else if (r > by - 8) p[j + 1] -= by;
      r = p[j + 2] - cam.z;
      if (r > bz / 2) p[j + 2] -= bz;
      else if (r < -bz / 2) p[j + 2] += bz;
    }
    this.points.geometry.attributes.position.needsUpdate = true;
  }
}

export class World {
  constructor(scene, renderer) {
    this.scene = scene;
    this.chunks = new Map();
    this.cells = new Map();
    this.poles = [];
    this.pts = [];
    this.seed = 1;
    this.makeMaterials(renderer);
    const g = new THREE.PlaneGeometry(900, 900);
    g.rotateX(-Math.PI / 2);
    this.ground = new THREE.Mesh(g, this.mGround);
    this.ground.receiveShadow = true;
    scene.add(this.ground);
    this.snow = new Snowfall(scene);
  }

  makeMaterials(renderer) {
    const aniso = renderer.capabilities.getMaxAnisotropy();
    const road = makeRoadTexture();
    road.wrapT = THREE.RepeatWrapping;
    road.anisotropy = aniso;
    const snowN = makeNormalMap(256, (u, v) => fbm(u, v, 11), 3.5);
    snowN.wrapS = snowN.wrapT = THREE.RepeatWrapping;
    snowN.anisotropy = aniso;
    const roadN = makeNormalMap(256, (u, v) => {
      // ruts along the road (v runs along it) plus fine packed-snow grain
      const ruts = [0.15, 0.36, 0.64, 0.85].reduce((s, c) => s + Math.exp(-(((u - c) / 0.045) ** 2)), 0);
      return -ruts * 0.35 + fbm(u, v, 21) * 0.5;
    }, 2.5);
    roadN.wrapS = roadN.wrapT = THREE.RepeatWrapping;
    roadN.anisotropy = aniso;
    this.mRoad = markShared(new THREE.MeshStandardMaterial({
      map: road, normalMap: roadN, normalScale: new THREE.Vector2(0.8, 0.8), roughness: 0.5, metalness: 0.0,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    }));
    addSparkle(this.mRoad, 0.9975, 60);
    const snow = makeSnowTexture();
    snow.wrapS = snow.wrapT = THREE.RepeatWrapping;
    snow.anisotropy = aniso;
    const gTex = snow.clone();
    gTex.repeat.set(45, 45);
    gTex.needsUpdate = true;
    const gN = snowN.clone();
    gN.repeat.set(45, 45);
    gN.needsUpdate = true;
    this.mGround = new THREE.MeshStandardMaterial({ map: gTex, normalMap: gN, color: 0xdbe3ee, roughness: 0.9 });
    addSparkle(this.mGround);
    this.mBank = markShared(new THREE.MeshStandardMaterial({ map: snow, normalMap: snowN, color: 0xe8eef6, roughness: 0.88 }));
    addSparkle(this.mBank);
    const tg = makeTreeGeometry();
    this.gTrunk = tg.trunk;
    this.gCrown = tg.crown;
    this.gBranch = tg.branches;
    this.mBranch = markShared(new THREE.MeshStandardMaterial({
      map: makeBranchTexture(), vertexColors: true, alphaTest: 0.42, side: THREE.DoubleSide, roughness: 0.92,
    }));
    this.mBranch.alphaToCoverage = true;
    this.mTrunk = markShared(new THREE.MeshStandardMaterial({ color: 0x1f1712, roughness: 1 }));
    this.mCrown = markShared(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide }));
    this.gPost = markShared(new THREE.BoxGeometry(0.1, 1.25, 0.1).translate(0, 0.625, 0));
    this.gBand = markShared(new THREE.BoxGeometry(0.106, 0.22, 0.106).translate(0, 1.02, 0));
    this.gRefl = markShared(new THREE.BoxGeometry(0.02, 0.14, 0.06).translate(0, 1.02, 0));
    this.mPost = markShared(new THREE.MeshStandardMaterial({ color: 0xe8e8e8, roughness: 0.6 }));
    this.mBand = markShared(new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.6 }));
    this.mReflW = markShared(new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5 }));
    this.mReflR = markShared(new THREE.MeshStandardMaterial({ color: 0xff2200, emissive: 0xff2200, emissiveIntensity: 0.8 }));
  }

  reset(seed) {
    for (const c of this.chunks.values()) this.disposeChunk(c);
    this.chunks.clear();
    this.cells.clear();
    this.poles = [];
    this.seed = seed >>> 0;
    this.rng = mulberry32(this.seed);
    this.pts = [{ x: 0, z: 0, h: 0, s: 0 }];
    this.curv = 0;
    this.target = 0;
    this.segLeft = 30;
    this.straight = 45;
  }

  nextPoint() {
    const r = this.rng;
    const last = this.pts[this.pts.length - 1];
    if (this.straight > 0) {
      this.straight--;
      this.target = 0;
    } else if (--this.segLeft <= 0) {
      const k = r();
      if (k < 0.22) this.target = 0;
      else if (k < 0.62) this.target = (r() < 0.5 ? -1 : 1) * (1 / 140 + r() / 160);
      else this.target = (r() < 0.5 ? -1 : 1) * (1 / 48 + r() / 110);
      // keep the road heading roughly "north" so it never loops onto itself
      if (Math.abs(last.h) > 0.9 && Math.sign(this.target) === Math.sign(last.h)) this.target = -this.target;
      this.segLeft = 14 + Math.floor(r() * 45);
    }
    this.curv += (this.target - this.curv) * 0.05;
    const h = last.h + this.curv * SPACING;
    this.pts.push({ x: last.x + Math.sin(h) * SPACING, z: last.z + Math.cos(h) * SPACING, h, s: last.s + SPACING });
  }

  ensure(n) {
    while (this.pts.length < n) this.nextPoint();
  }

  // Point on the road at arc length s, shifted sideways by lat (positive = left).
  pointAt(s, lat = 0) {
    const f = s / SPACING;
    const i = clamp(Math.floor(f), 0, this.pts.length - 2);
    const t = clamp(f - i, 0, 1);
    const a = this.pts[i], b = this.pts[i + 1];
    const h = a.h + wrapAngle(b.h - a.h) * t;
    return {
      x: a.x + (b.x - a.x) * t + Math.cos(h) * lat,
      z: a.z + (b.z - a.z) * t - Math.sin(h) * lat,
      h,
      i,
    };
  }

  // Nearest centre-line point. Returns index, signed lateral offset (left +) and arc length.
  project(x, z, hint = 0) {
    const n = this.pts.length;
    let best = 0, bd = Infinity;
    const scan = (lo, hi) => {
      for (let i = lo; i <= hi; i++) {
        const p = this.pts[i];
        const d = (p.x - x) ** 2 + (p.z - z) ** 2;
        if (d < bd) { bd = d; best = i; }
      }
    };
    scan(Math.max(0, hint - 40), Math.min(n - 1, hint + 40));
    if (bd > 60 * 60) scan(0, n - 1);
    const p = this.pts[best];
    const dx = x - p.x, dz = z - p.z;
    return {
      i: best,
      lat: dx * Math.cos(p.h) - dz * Math.sin(p.h),
      s: p.s + dx * Math.sin(p.h) + dz * Math.cos(p.h),
      h: p.h,
    };
  }

  update(playerIndex, all = false) {
    const kMin = Math.max(0, Math.floor((playerIndex - 70) / CHUNK));
    const kMax = Math.floor((playerIndex + 240) / CHUNK);
    for (const [k, c] of this.chunks) {
      if (k < kMin || k > kMax) {
        this.disposeChunk(c);
        this.chunks.delete(k);
      }
    }
    for (let k = kMin; k <= kMax; k++) {
      if (!this.chunks.has(k)) {
        this.chunks.set(k, this.buildChunk(k));
        if (!all) break; // at most one chunk per frame to avoid hitches
      }
    }
  }

  strip(i0, i1, cols, isRoad) {
    const n = cols.length;
    const pos = [], uv = [], idx = [];
    for (let i = i0; i <= i1; i++) {
      const p = this.pts[i];
      const lx = Math.cos(p.h), lz = -Math.sin(p.h);
      for (let c = 0; c < n; c++) {
        const [o, y] = cols[c];
        const x = p.x + lx * o, z = p.z + lz * o;
        const yy = isRoad || y < 0.1 ? y : y + hash3(x * 0.7, 0, z * 0.7) * 0.18;
        pos.push(x, yy, z);
        if (isRoad) uv.push(c / (n - 1), p.s / 12);
        else uv.push(o / 4, p.s / 8);
      }
    }
    for (let j = 0; j < i1 - i0; j++) {
      for (let c = 0; c < n - 1; c++) {
        const a = j * n + c, b = (j + 1) * n + c;
        idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    return geo;
  }

  clearOfRoad(x, z, i, min) {
    const lo = Math.max(0, i - 36), hi = Math.min(this.pts.length - 1, i + 36);
    const m2 = min * min;
    for (let j = lo; j <= hi; j++) {
      const p = this.pts[j];
      if ((p.x - x) ** 2 + (p.z - z) ** 2 < m2) return false;
    }
    return true;
  }

  buildChunk(k) {
    const i0 = k * CHUNK, i1 = i0 + CHUNK;
    this.ensure(i1 + 40);
    const rng = mulberry32((this.seed * 9301 + k * 49297) >>> 0);
    const group = new THREE.Group();
    const chunk = { k, group, cellKeys: new Set(), geos: [] };

    const road = this.strip(i0, i1, [[HW, 0.02], [-HW, 0.02]], true);
    const bankL = [[HW + 3.4, 0.0], [HW + 1.2, 0.45], [HW + 0.2, 0.06], [HW - 0.25, 0.025]];
    const bankR = bankL.map(([o, y]) => [-o, y]).reverse();
    const gl = this.strip(i0, i1, bankL, false);
    const gr = this.strip(i0, i1, bankR, false);
    chunk.geos.push(road, gl, gr);
    for (const [geo, mat] of [[road, this.mRoad], [gl, this.mBank], [gr, this.mBank]]) {
      const mesh = new THREE.Mesh(geo, mat);
      mesh.receiveShadow = true;
      group.add(mesh);
    }

    // forest
    const trees = [];
    for (let i = i0; i < i1; i++) {
      const p = this.pts[i];
      const lx = Math.cos(p.h), lz = -Math.sin(p.h), fx = Math.sin(p.h), fz = Math.cos(p.h);
      for (const side of [-1, 1]) {
        const n = 2 + (rng() < 0.5 ? 1 : 0);
        for (let t = 0; t <= n; t++) {
          let lat;
          if (t === 0) {
            if (rng() > 0.7) continue;
            lat = HW + 4 + rng() * 5;
          } else lat = HW + 9 + Math.pow(rng(), 1.6) * 62;
          const along = (rng() - 0.5) * SPACING * 2;
          const x = p.x + lx * lat * side + fx * along;
          const z = p.z + lz * lat * side + fz * along;
          if (!this.clearOfRoad(x, z, i, HW + 3.4)) continue;
          trees.push({ x, z, s: 1.0 + rng() * 0.9, rot: rng() * Math.PI * 2, tint: 0.75 + rng() * 0.4, sy: 0.85 + rng() * 0.35 });
        }
      }
    }
    if (trees.length) {
      const trunks = new THREE.InstancedMesh(this.gTrunk, this.mTrunk, trees.length);
      const crowns = new THREE.InstancedMesh(this.gCrown, this.mCrown, trees.length);
      const branches = new THREE.InstancedMesh(this.gBranch, this.mBranch, trees.length);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
      const up = new THREE.Vector3(0, 1, 0), col = new THREE.Color();
      trees.forEach((t, j) => {
        q.setFromAxisAngle(up, t.rot);
        sc.set(t.s, t.s * t.sy, t.s);
        ps.set(t.x, 0, t.z);
        m.compose(ps, q, sc);
        trunks.setMatrixAt(j, m);
        crowns.setMatrixAt(j, m);
        branches.setMatrixAt(j, m);
        col.setRGB(t.tint, t.tint, t.tint);
        branches.setColorAt(j, col);
        const tree = { x: t.x, z: t.z, r: 0.2 * t.s + 0.08, chunk: k };
        const key = Math.floor(t.x / CELL) + ',' + Math.floor(t.z / CELL);
        let cell = this.cells.get(key);
        if (!cell) this.cells.set(key, (cell = []));
        cell.push(tree);
        chunk.cellKeys.add(key);
      });
      trunks.computeBoundingSphere();
      crowns.computeBoundingSphere();
      branches.computeBoundingSphere();
      trunks.castShadow = branches.castShadow = true;
      branches.receiveShadow = true;
      group.add(trunks, crowns, branches);
      chunk.instanced = [trunks, crowns, branches];
    }

    // snow marker posts with reflectors every 50 m
    for (let i = i0; i < i1; i++) {
      if (i % 25 !== 0 || i < 10) continue;
      const p = this.pts[i];
      for (const side of [1, -1]) {
        const lat = (HW + 0.55) * side;
        const x = p.x + Math.cos(p.h) * lat, z = p.z - Math.sin(p.h) * lat;
        const obj = new THREE.Group();
        obj.position.set(x, 0, z);
        obj.rotation.y = p.h;
        const refl = new THREE.Mesh(this.gRefl, side > 0 ? this.mReflW : this.mReflR);
        refl.position.x = -side * 0.06;
        const post = new THREE.Mesh(this.gPost, this.mPost);
        post.castShadow = true;
        obj.add(post, new THREE.Mesh(this.gBand, this.mBand), refl);
        group.add(obj);
        this.poles.push({ obj, x, z, alive: true, chunk: k });
      }
    }

    this.scene.add(group);
    return chunk;
  }

  disposeChunk(c) {
    this.scene.remove(c.group);
    for (const g of c.geos) g.dispose();
    if (c.instanced) for (const m of c.instanced) m.dispose();
    for (const key of c.cellKeys) {
      const cell = this.cells.get(key);
      if (!cell) continue;
      const left = cell.filter((t) => t.chunk !== c.k);
      if (left.length) this.cells.set(key, left);
      else this.cells.delete(key);
    }
    this.poles = this.poles.filter((p) => p.chunk !== c.k || !p.alive);
  }

  forTrees(x, z, r, cb) {
    const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL);
    const z0 = Math.floor((z - r) / CELL), z1 = Math.floor((z + r) / CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const cell = this.cells.get(cx + ',' + cz);
        if (cell) for (const t of cell) cb(t);
      }
    }
  }

  updateAmbient(dt, cam) {
    const s = 20;
    this.ground.position.set(Math.round(cam.x / s) * s, 0, Math.round(cam.z / s) * s);
    this.snow.update(dt, cam);
  }
}
