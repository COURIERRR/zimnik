import * as THREE from 'three';
import { radialTex, disposeObject } from './util.js';

const VERT = `
attribute float size;
attribute float alpha;
attribute vec3 pcolor;
uniform float scale;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = size * scale / max(0.1, -mv.z);
  // fade particles that drift right into the lens instead of drawing huge discs
  vAlpha = alpha * smoothstep(1.5, 4.0, -mv.z);
  vColor = pcolor;
}`;
const FRAG = `
uniform sampler2D map;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 t = texture2D(map, gl_PointCoord);
  float a = t.a * vAlpha;
  if (a < 0.004) discard;
  gl_FragColor = vec4(vColor, a);
}`;

class Particles {
  constructor(scene, max, additive, tex) {
    this.max = max;
    this.head = 0;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.a0 = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('pcolor', new THREE.BufferAttribute(this.col, 3));
    geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('alpha', new THREE.BufferAttribute(this.alpha, 1));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: tex }, scale: { value: 500 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
    scene.add(this.points);
    this.live = 0;
  }

  spawn(x, y, z, vx, vy, vz, life, size, r, g, b, alpha, grav = 0, grow = 0, drag = 0) {
    const i = this.head;
    this.head = (this.head + 1) % this.max;
    const j = i * 3;
    this.pos[j] = x; this.pos[j + 1] = y; this.pos[j + 2] = z;
    this.vel[j] = vx; this.vel[j + 1] = vy; this.vel[j + 2] = vz;
    this.col[j] = r; this.col[j + 1] = g; this.col[j + 2] = b;
    this.life[i] = life; this.maxLife[i] = life;
    this.size[i] = size; this.alpha[i] = alpha; this.a0[i] = alpha;
    this.grav[i] = grav; this.grow[i] = grow; this.drag[i] = drag;
    this.live = 2;
  }

  update(dt) {
    if (!this.live) return;
    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.alpha[i] = 0;
        continue;
      }
      any = true;
      const j = i * 3;
      this.vel[j + 1] -= this.grav[i] * dt;
      const k = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[j] *= k; this.vel[j + 1] *= k; this.vel[j + 2] *= k;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      if (this.pos[j + 1] < 0.04) {
        this.pos[j + 1] = 0.04;
        this.vel[j] *= 0.4; this.vel[j + 1] *= -0.2; this.vel[j + 2] *= 0.4;
      }
      this.size[i] += this.grow[i] * dt;
      this.alpha[i] = this.a0[i] * Math.min(1, (this.life[i] / this.maxLife[i]) * 2.2);
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.alpha.needsUpdate = a.size.needsUpdate = a.pcolor.needsUpdate = true;
    if (!any) this.live--;
  }
}

const R = Math.random;

export class Effects {
  constructor(scene) {
    const tex = radialTex(64, [[0, 'rgba(255,255,255,1)'], [0.4, 'rgba(255,255,255,0.6)'], [1, 'rgba(255,255,255,0)']]);
    this.add = new Particles(scene, 900, true, tex);
    this.norm = new Particles(scene, 2600, false, tex);
  }

  setScale(s) {
    this.add.mat.uniforms.scale.value = s;
    this.norm.mat.uniforms.scale.value = s;
  }

  sparks(x, y, z, nx, nz, impact) {
    const n = Math.min(70, 8 + impact * 2.5);
    for (let i = 0; i < n; i++) {
      const sp = 2 + R() * (3 + impact * 0.4);
      this.add.spawn(x, y, z,
        -nx * sp * R() + (R() - 0.5) * sp, 1 + R() * 3.5, -nz * sp * R() + (R() - 0.5) * sp,
        0.25 + R() * 0.5, 0.05 + R() * 0.04, 1, 0.55 + R() * 0.35, 0.18, 1, 9.8, 0, 0.5);
    }
  }

  snowPuff(x, z, impact) {
    const n = Math.min(90, 16 + impact * 4);
    for (let i = 0; i < n; i++) {
      this.norm.spawn(x + (R() - 0.5) * 2.5, 0.8 + R() * 5.5, z + (R() - 0.5) * 2.5,
        (R() - 0.5) * 1.2, -0.3 - R() * 0.8, (R() - 0.5) * 1.2,
        1.4 + R() * 1.6, 0.25 + R() * 0.45, 0.93, 0.96, 1, 0.75, 1.4, 0.45, 0.8);
    }
  }

  glass(p, vx, vz) {
    for (let i = 0; i < 40; i++) {
      this.norm.spawn(p.x, p.y, p.z,
        vx * 0.6 + (R() - 0.5) * 4, 1 + R() * 3, vz * 0.6 + (R() - 0.5) * 4,
        0.8 + R() * 0.8, 0.035 + R() * 0.03, 0.82, 0.9, 1, 0.95, 9.8, 0, 0.3);
    }
  }

  smoke(p, vx, vz, dark, sev) {
    const c = dark ? 0.1 : 0.72;
    this.norm.spawn(p.x + (R() - 0.5) * 0.3, p.y, p.z + (R() - 0.5) * 0.3,
      vx * 0.35 + (R() - 0.5) * 0.4, 0.9 + R() * 0.8, vz * 0.35 + (R() - 0.5) * 0.4,
      1.8 + R(), 0.35 + R() * 0.2, c, c + 0.02, c + 0.05, 0.25 + sev * 0.3, -0.25, 1.2, 0.7);
  }

  spray(x, z, vx, vz, amount) {
    const n = Math.min(4, Math.ceil(amount));
    for (let i = 0; i < n; i++) {
      this.norm.spawn(x + (R() - 0.5) * 0.3, 0.12, z + (R() - 0.5) * 0.3,
        vx * 0.25 + (R() - 0.5) * 1.5, 0.6 + R() * 1.4, vz * 0.25 + (R() - 0.5) * 1.5,
        0.6 + R() * 0.5, 0.1 + R() * 0.1, 0.42, 0.38, 0.33, 0.3, 3.5, 0.7, 1.2);
    }
  }

  update(dt) {
    this.add.update(dt);
    this.norm.update(dt);
  }
}

const _box = new THREE.Box3();
const _e = new THREE.Euler();

/* Detached car parts and knocked-over posts. */
export class Debris {
  constructor(scene) {
    this.scene = scene;
    this.list = [];
  }

  add(obj, vel, ang) {
    this.scene.attach(obj);
    this.list.push({ obj, vel, ang, rest: false });
    if (this.list.length > 60) this.remove(this.list[0]);
  }

  remove(d) {
    this.scene.remove(d.obj);
    disposeObject(d.obj, { materials: false });
    this.list.splice(this.list.indexOf(d), 1);
  }

  clear() {
    while (this.list.length) this.remove(this.list[0]);
  }

  update(dt, cx, cz) {
    for (const d of [...this.list]) {
      const o = d.obj;
      if ((o.position.x - cx) ** 2 + (o.position.z - cz) ** 2 > 260 * 260) {
        this.remove(d);
        continue;
      }
      if (d.rest) continue;
      d.vel.y -= 9.81 * dt;
      o.position.addScaledVector(d.vel, dt);
      o.rotation.x += d.ang.x * dt;
      o.rotation.y += d.ang.y * dt;
      o.rotation.z += d.ang.z * dt;
      // the lowest point of the part, not its pivot, touches the road
      _box.setFromObject(o);
      const low = _box.min.y;
      if (low < 0.015) {
        o.position.y += 0.015 - low;
        if (d.vel.y < 0) d.vel.y *= -0.22;
        // sliding friction on packed snow, and it tips over onto a flat side
        const fr = Math.exp(-2.2 * dt);
        d.vel.x *= fr;
        d.vel.z *= fr;
        d.ang.multiplyScalar(Math.exp(-5 * dt));
        _e.setFromQuaternion(o.quaternion, 'YXZ');
        const flat = (a) => Math.round(a / Math.PI) * Math.PI;
        const k = 1 - Math.exp(-6 * dt);
        _e.x += (flat(_e.x) - _e.x) * k;
        _e.z += (flat(_e.z) - _e.z) * k;
        o.quaternion.setFromEuler(_e);
        if (d.vel.lengthSq() < 0.04 && Math.abs(d.vel.y) < 0.2) {
          d.settle = (d.settle || 0) + dt;
          if (d.settle > 0.6) d.rest = true;
        }
      }
    }
  }
}
