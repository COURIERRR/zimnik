import { clamp } from './util.js';

const G = 9.81;

/*
 * 2D vehicle model (bicycle model with a friction circle per axle).
 * Axes: yaw = 0 faces +z. "fwd" = (sin yaw, cos yaw), "left" = (cos yaw, -sin yaw).
 * Positive steer / yaw rate turn the car to the left.
 */
export class Vehicle {
  constructor(def, model) {
    this.def = def;
    this.model = model;
    this.m = def.mass;
    this.a = model.lay.a;
    this.b = model.lay.b;
    this.wb = def.wb;
    this.hw = def.W / 2 + 0.02;
    this.hl = def.L / 2 + 0.05;
    this.off = model.boxOff; // collision box centre relative to the CG, along fwd
    this.I = (this.m * (def.L * def.L + def.W * def.W)) / 12;
    this.input = { throttle: 0, brake: 0, steer: 0, handbrake: 0 };
    this.autoReverse = true;
    this.steerBias = 0;
    this.reset(0, 0, 0);
  }

  reset(x, z, yaw) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = 0;
    this.vz = 0;
    this.w = 0;
    this.steer = 0;
    this.vf = 0;
    this.vl = 0;
    this.rpm = 900;
    this.gear = 1;
    this.accLong = 0;
    this.accLat = 0;
    this.spin = 0;
    this.spinR = 0;
    this.slip = 0;
    this.wheelspin = 0;
    this.braking = false;
    this.reversing = false;
    this.load = 0;
  }

  get speed() {
    return Math.hypot(this.vx, this.vz);
  }

  step(dt, mu, offroad) {
    const d = this.def, inp = this.input;
    const s = Math.sin(this.yaw), c = Math.cos(this.yaw);
    const fx = s, fz = c, lx = c, lz = -s;
    const vf = this.vx * fx + this.vz * fz;
    const vl = this.vx * lx + this.vz * lz;

    const maxSteer = d.maxSteer / (1 + Math.abs(vf) / 20);
    const tgt = -inp.steer * maxSteer + this.steerBias;
    this.steer += clamp(tgt - this.steer, -2.8 * dt, 2.8 * dt);
    const delta = this.steer;

    let drive = 0, brake = 0;
    if (this.autoReverse) {
      if (inp.throttle > 0) {
        if (vf < -0.6) brake = inp.throttle;
        else drive = inp.throttle;
      }
      if (inp.brake > 0) {
        if (vf > 0.6) brake = Math.max(brake, inp.brake);
        else if (inp.throttle === 0) drive = -inp.brake;
      }
    } else {
      drive = inp.throttle;
      brake = inp.brake;
    }
    this.braking = brake > 0.05;
    this.reversing = drive < 0 || vf < -0.5;
    this.load = Math.abs(drive);

    const Fz = this.m * G;
    const wt = clamp((this.accLong * this.m * 0.55) / this.wb, -0.25 * Fz, 0.25 * Fz);
    const fzF = (Fz * this.b) / this.wb - wt;
    const fzR = (Fz * this.a) / this.wb + wt;
    const muF = mu;
    const muR = mu * (inp.handbrake ? 0.5 : 1);
    const maxF = muF * fzF, maxR = muR * fzR;

    const pf = this.damage ? this.damage.powerFactor() : 1;
    let Fdrive;
    if (drive >= 0) {
      Fdrive = drive * Math.min((d.power * pf) / Math.max(Math.abs(vf), 3), this.m * G * 0.9);
      if (vf * 3.6 > d.top) Fdrive = 0;
    } else {
      Fdrive = drive * this.m * G * 0.32 * pf;
      if (vf < -9) Fdrive = 0;
    }
    // light traction control keeps some lateral grip under full throttle
    const tcs = 0.86;
    let FxF = 0, FxR = 0, spinExcess = 0;
    const cap = (F, max) => {
      const lim = tcs * max;
      if (Math.abs(F) > lim) spinExcess = Math.max(spinExcess, (Math.abs(F) - lim) / max);
      return clamp(F, -lim, lim);
    };
    if (d.drive === 'RWD') FxR = cap(Fdrive, maxR);
    else if (d.drive === 'FWD') FxF = cap(Fdrive, maxF);
    else {
      FxF = cap(Fdrive * 0.45, maxF);
      FxR = cap(Fdrive * 0.55, maxR);
    }
    this.wheelspin = spinExcess;

    const sv = Math.abs(vf) > 0.05 ? Math.sign(vf) : 0;
    const bscale = Math.min(1, Math.abs(vf) / 0.8);
    const brakeF = brake * this.m * G * 0.95 * bscale;
    FxF -= sv * brakeF * 0.62;
    FxR -= sv * brakeF * 0.38;
    if (inp.handbrake) FxR -= sv * maxR * 0.9 * bscale;

    const cd = Math.cos(delta), sd = Math.sin(delta);
    const vlF = vl + this.w * this.a;
    const vlR = vl - this.w * this.b;
    const vLongF = vf * cd + vlF * sd;
    const vLatF = -vf * sd + vlF * cd;
    let FyF = -d.cs * fzF * Math.atan2(vLatF, Math.max(Math.abs(vLongF), 1.2));
    let FyR = -d.cs * fzR * Math.atan2(vlR, Math.max(Math.abs(vf), 1.2));

    FxF = clamp(FxF, -maxF, maxF);
    FxR = clamp(FxR, -maxR, maxR);
    const lyF = Math.sqrt(Math.max(maxF * maxF - FxF * FxF, (0.3 * maxF) ** 2));
    const lyR = Math.sqrt(Math.max(maxR * maxR - FxR * FxR, (0.3 * maxR) ** 2));
    FyF = clamp(FyF, -lyF, lyF);
    FyR = clamp(FyR, -lyR, lyR);
    // never apply more lateral force than needed to stop the slide this step
    const capF = ((fzF / G) * Math.abs(vLatF)) / dt;
    const capR = ((fzR / G) * Math.abs(vlR)) / dt;
    FyF = clamp(FyF, -capF, capF);
    FyR = clamp(FyR, -capR, capR);

    const FlongF = FxF * cd - FyF * sd;
    const FlatF = FxF * sd + FyF * cd;
    const cDrag = d.power / Math.pow(d.top / 3.6, 3);
    const rollRes = this.m * G * (0.013 + (offroad ? 0.055 / d.offroadF : 0));
    const Flong = FlongF + FxR - cDrag * vf * Math.abs(vf) - rollRes * clamp(vf / 1.5, -1, 1);
    const Flat = FlatF + FyR;
    const torque = this.a * FlatF - this.b * FyR;

    this.vx += ((Flong * fx + Flat * lx) / this.m) * dt;
    this.vz += ((Flong * fz + Flat * lz) / this.m) * dt;
    this.w += (torque / this.I) * dt;
    this.w *= 1 - 0.35 * dt;
    if (drive === 0 && Math.hypot(this.vx, this.vz) < 0.35) {
      const k = 1 - Math.min(1, 8 * dt);
      this.vx *= k;
      this.vz *= k;
      this.w *= k;
    }
    this.yaw += this.w * dt;
    this.x += this.vx * dt;
    this.z += this.vz * dt;

    this.accLong = Flong / this.m;
    this.accLat = Flat / this.m;
    this.vf = vf;
    this.vl = vl;
    this.slip = Math.max(Math.abs(vLatF), Math.abs(vlR)) + spinExcess * 6 + (inp.handbrake && Math.abs(vf) > 2 ? 3 : 0);
    this.spin += (vf / d.r) * dt;
    if (!inp.handbrake) this.spinR += ((vf + spinExcess * 12) / d.r) * dt;
    this.updateEngine(dt, drive, vf);
  }

  updateEngine(dt, drive, vf) {
    const d = this.def, gs = d.gears;
    const kmh = Math.abs(vf) * 3.6;
    if (vf < -0.5 || drive < 0) this.gear = 'R';
    else {
      if (this.gear === 'R') this.gear = 1;
      while (this.gear < gs.length && kmh > gs[this.gear - 1] * 0.97) this.gear++;
      while (this.gear > 1 && kmh < gs[this.gear - 2] * 0.78) this.gear--;
    }
    const top = this.gear === 'R' ? gs[0] * 0.6 : gs[this.gear - 1];
    let target = 850 + (d.redline - 850) * Math.min(1.05, kmh / top);
    if (kmh < 12) target = Math.max(target, 850 + Math.abs(drive) * 2600);
    target += this.wheelspin * 2500;
    target = Math.min(target, d.redline * 1.04);
    this.rpm += (target - this.rpm) * Math.min(1, dt * 12);
  }
}

function axes(v) {
  const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
  return { fx: s, fz: c, lx: c, lz: -s, bx: v.x + s * v.off, bz: v.z + c * v.off };
}

/*
 * Circle (tree trunk, post) vs the car's oriented box. Moves the car out and
 * applies an impulse. Returns contact info; n points into the car.
 */
export function collideCircle(v, cx, cz, r, e = 0.15, resolve = true) {
  const A = axes(v);
  const dx = cx - A.bx, dz = cz - A.bz;
  const pl = dx * A.lx + dz * A.lz, pf = dx * A.fx + dz * A.fz;
  if (Math.abs(pl) > v.hw + r || Math.abs(pf) > v.hl + r) return null;
  let ql = clamp(pl, -v.hw, v.hw), qf = clamp(pf, -v.hl, v.hl);
  let nl, nf, pen;
  const ex = ql - pl, ez = qf - pf;
  const d2 = ex * ex + ez * ez;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2);
    if (d >= r) return null;
    nl = ex / d;
    nf = ez / d;
    pen = r - d;
  } else {
    const ox = v.hw - Math.abs(pl), oz = v.hl - Math.abs(pf);
    if (ox < oz) {
      nl = -(Math.sign(pl) || 1);
      nf = 0;
      pen = ox + r;
      ql = Math.sign(pl) * v.hw;
    } else {
      nl = 0;
      nf = -(Math.sign(pf) || 1);
      pen = oz + r;
      qf = Math.sign(pf) * v.hl;
    }
  }
  const nx = nl * A.lx + nf * A.fx, nz = nl * A.lz + nf * A.fz;
  const px = A.bx + ql * A.lx + qf * A.fx, pz = A.bz + ql * A.lz + qf * A.fz;
  if (!resolve) return { impact: 0, px, pz, nx, nz };
  v.x += nx * pen;
  v.z += nz * pen;
  const rx = px - v.x, rz = pz - v.z;
  const vpx = v.vx + v.w * rz, vpz = v.vz - v.w * rx;
  const vn = vpx * nx + vpz * nz;
  if (vn >= 0) return { impact: 0, px, pz, nx, nz };
  const rn = rz * nx - rx * nz;
  const j = (-(1 + e) * vn) / (1 / v.m + (rn * rn) / v.I);
  v.vx += (j * nx) / v.m;
  v.vz += (j * nz) / v.m;
  v.w += (rn * j) / v.I;
  // friction along the surface
  const tx = -nz, tz = nx;
  const vt = (v.vx + v.w * rz) * tx + (v.vz - v.w * rx) * tz;
  const rt = rz * tx - rx * tz;
  const jt = clamp(-vt / (1 / v.m + (rt * rt) / v.I), -0.35 * j, 0.35 * j);
  v.vx += (jt * tx) / v.m;
  v.vz += (jt * tz) / v.m;
  v.w += (rt * jt) / v.I;
  return { impact: -vn, px, pz, nx, nz };
}

function corners(v, A) {
  const out = [];
  for (const sl of [-1, 1]) for (const sf of [-1, 1]) {
    out.push([A.bx + A.lx * v.hw * sl + A.fx * v.hl * sf, A.bz + A.lz * v.hw * sl + A.fz * v.hl * sf]);
  }
  return out;
}

function inside(v, A, x, z) {
  const dx = x - A.bx, dz = z - A.bz;
  return Math.abs(dx * A.lx + dz * A.lz) <= v.hw + 0.01 && Math.abs(dx * A.fx + dz * A.fz) <= v.hl + 0.01;
}

/* Oriented box vs oriented box (SAT). n points from B to A. */
export function collideVehicles(A, B, e = 0.2) {
  const rr = Math.hypot(A.hw, A.hl) + Math.hypot(B.hw, B.hl);
  if ((A.x - B.x) ** 2 + (A.z - B.z) ** 2 > rr * rr) return null;
  const a = axes(A), b = axes(B);
  const ca = corners(A, a), cb = corners(B, b);
  let minPen = Infinity, nx = 0, nz = 0;
  for (const [ax, az] of [[a.fx, a.fz], [a.lx, a.lz], [b.fx, b.fz], [b.lx, b.lz]]) {
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const [x, z] of ca) { const p = x * ax + z * az; a0 = Math.min(a0, p); a1 = Math.max(a1, p); }
    for (const [x, z] of cb) { const p = x * ax + z * az; b0 = Math.min(b0, p); b1 = Math.max(b1, p); }
    const o = Math.min(a1, b1) - Math.max(a0, b0);
    if (o <= 0) return null;
    if (o < minPen) { minPen = o; nx = ax; nz = az; }
  }
  if ((a.bx - b.bx) * nx + (a.bz - b.bz) * nz < 0) { nx = -nx; nz = -nz; }
  let px = 0, pz = 0, cnt = 0;
  for (const [x, z] of ca) if (inside(B, b, x, z)) { px += x; pz += z; cnt++; }
  for (const [x, z] of cb) if (inside(A, a, x, z)) { px += x; pz += z; cnt++; }
  if (cnt) { px /= cnt; pz /= cnt; } else { px = (a.bx + b.bx) / 2; pz = (a.bz + b.bz) / 2; }

  const iA = 1 / A.m, iB = 1 / B.m;
  const sep = minPen / (iA + iB);
  A.x += nx * sep * iA; A.z += nz * sep * iA;
  B.x -= nx * sep * iB; B.z -= nz * sep * iB;

  const rAx = px - A.x, rAz = pz - A.z, rBx = px - B.x, rBz = pz - B.z;
  const vAx = A.vx + A.w * rAz, vAz = A.vz - A.w * rAx;
  const vBx = B.vx + B.w * rBz, vBz = B.vz - B.w * rBx;
  const vn = (vAx - vBx) * nx + (vAz - vBz) * nz;
  if (vn >= 0) return { impact: 0, px, pz, nx, nz };
  const rnA = rAz * nx - rAx * nz, rnB = rBz * nx - rBx * nz;
  const j = (-(1 + e) * vn) / (iA + iB + (rnA * rnA) / A.I + (rnB * rnB) / B.I);
  A.vx += j * nx * iA; A.vz += j * nz * iA; A.w += (rnA * j) / A.I;
  B.vx -= j * nx * iB; B.vz -= j * nz * iB; B.w -= (rnB * j) / B.I;
  const tx = -nz, tz = nx;
  const vt = (vAx - vBx) * tx + (vAz - vBz) * tz;
  const rtA = rAz * tx - rAx * tz, rtB = rBz * tx - rBx * tz;
  const jt = clamp(-vt / (iA + iB + (rtA * rtA) / A.I + (rtB * rtB) / B.I), -0.4 * j, 0.4 * j);
  A.vx += jt * tx * iA; A.vz += jt * tz * iA; A.w += (rtA * jt) / A.I;
  B.vx -= jt * tx * iB; B.vz -= jt * tz * iB; B.w -= (rtB * jt) / B.I;
  return { impact: -vn, px, pz, nx, nz };
}
