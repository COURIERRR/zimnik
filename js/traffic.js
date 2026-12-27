import { CAR_DEFS, CAR_ORDER } from './cars.js';
import { LANE, SPACING } from './world.js';
import { clamp, wrapAngle } from './util.js';

const PALETTE = ['#c7ccd1', '#111214', '#7a1220', '#1d3d5c', '#e8e6e1', '#2f4a2a', '#5a5f66', '#8a6d3b'];

/* Oncoming and slower same-direction cars. They use the same physics and damage as the player. */
export class Traffic {
  constructor(game) {
    this.g = game;
    this.cars = [];
    this.timer = 4;
  }

  clear() {
    for (const c of this.cars) this.g.removeVehicle(c);
    this.cars = [];
    this.timer = 4;
  }

  update(dt) {
    const g = this.g, p = g.player;
    if (!p || !g.trafficOn) return;
    this.timer -= dt;
    if (this.timer <= 0) {
      this.timer = 5 + Math.random() * 9;
      if (this.cars.length < 4) this.spawn();
    }
    for (const c of [...this.cars]) {
      const ds = c.proj.s - p.proj.s;
      if (ds < -170 || ds > 700 || c.proj.i > g.world.pts.length - 45) {
        this.cars.splice(this.cars.indexOf(c), 1);
        g.removeVehicle(c);
      } else this.drive(c, dt);
    }
  }

  spawn() {
    const g = this.g, w = g.world;
    const oncoming = Math.random() < 0.6;
    const s = g.player.proj.s + 290 + Math.random() * 60;
    const i = Math.floor(s / SPACING);
    if (i > w.pts.length - 60) return;
    const lane = oncoming ? LANE : -LANE;
    for (const c of this.cars) if (Math.abs(c.proj.s - s) < 45 && c.ai.lane === lane) return;
    const def = CAR_DEFS[CAR_ORDER[Math.floor(Math.random() * CAR_ORDER.length)]];
    const color = PALETTE[Math.floor(Math.random() * PALETTE.length)];
    const v = g.createVehicle(def, color, false);
    const pt = w.pointAt(s, lane);
    const yaw = pt.h + (oncoming ? Math.PI : 0);
    v.reset(pt.x, pt.z, yaw);
    const speed = oncoming ? 15 + Math.random() * 7 : 11 + Math.random() * 5;
    v.vx = Math.sin(yaw) * speed;
    v.vz = Math.cos(yaw) * speed;
    v.ai = { lane, dir: oncoming ? -1 : 1, cruise: speed, crashed: false, stuck: 0 };
    v.proj = w.project(v.x, v.z, i);
    this.cars.push(v);
  }

  drive(v, dt) {
    const ai = v.ai, w = this.g.world, inp = v.input;
    if (ai.crashed) {
      inp.throttle = 0;
      inp.steer = 0;
      inp.brake = 1;
      inp.handbrake = 1;
      return;
    }
    const pr = v.proj;
    const look = 7 + Math.abs(v.vf) * 0.8;
    const tgt = w.pointAt(pr.s + ai.dir * look, ai.lane);
    const s = Math.sin(v.yaw), c = Math.cos(v.yaw);
    const dx = tgt.x - v.x, dz = tgt.z - v.z;
    const ll = dx * c - dz * s, ff = dx * s + dz * c;
    const alpha = Math.atan2(ll, ff);
    const steerAngle = Math.atan((2 * v.wb * Math.sin(alpha)) / look);
    const maxSteer = v.def.maxSteer / (1 + Math.abs(v.vf) / 20);
    inp.steer = clamp(-steerAngle / maxSteer, -1, 1);

    const ahead = w.pointAt(pr.s + ai.dir * 36, 0);
    const curv = Math.abs(wrapAngle(ahead.h - pr.h)) / 36;
    let target = Math.min(ai.cruise, curv > 1e-3 ? Math.sqrt(4.2 / curv) : 99);
    for (const o of this.g.vehicles) {
      if (o === v) continue;
      const rx = o.x - v.x, rz = o.z - v.z;
      const along = rx * s + rz * c, lat = rx * c - rz * s;
      if (along > 0 && along < 9 + Math.abs(v.vf) * 1.7 && Math.abs(lat) < 2.4) target = Math.min(target, Math.max(0, (along - 7) * 0.5));
    }
    inp.throttle = clamp((target - v.vf) * 0.4, 0, 0.8);
    inp.brake = clamp((v.vf - target) * 0.25, 0, 1);
    inp.handbrake = 0;
    if (Math.abs(v.vf) < 0.5 && target > 3) {
      ai.stuck += dt;
      if (ai.stuck > 6) ai.crashed = true;
    } else ai.stuck = 0;
  }
}
