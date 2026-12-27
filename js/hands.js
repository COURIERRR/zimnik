import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';

/*
 * Rigged first-person arms (CC BY 4.0, David Fischer, see CREDITS.md) posed on
 * the steering wheel: each hand is laid on the rim, the fingers and thumb
 * curl around it, and a two-bone IK bends the arm from a fixed shoulder.
 * The skin is recoloured as leather driving gloves with dark jacket sleeves.
 */

let template = null;

export async function loadHands(url = 'assets/models/hands.glb') {
  const gltf = await new GLTFLoader().loadAsync(url);
  template = gltf.scene;
  return template;
}

export const handsReady = () => !!template;

const key = (name) => name.replace(/_\d+$/, '');
const V = () => new THREE.Vector3();
const Q = () => new THREE.Quaternion();

/* Recolour by skin weights: hand bones get glove leather, the rest a sleeve. */
function gloveColours(mesh) {
  const g = mesh.geometry;
  const idx = g.attributes.skinIndex, wt = g.attributes.skinWeight;
  const bones = mesh.skeleton.bones;
  const isHand = bones.map((b) => /hand|palm|f_|thumb/.test(key(b.name)));
  const glove = new THREE.Color(0x2e2e31), sleeve = new THREE.Color(0x23272d), c = new THREE.Color();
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

/*
 * pivot:   group in holder space that turns with the wheel (hands follow it)
 * holder:  wheel frame: origin at the centre, wheel plane XY, +Z to the driver,
 *          +X to the driver's right
 * parent:  car-space group the arms are added to
 */
export function buildRiggedHands({ pivot, holder, parent, R, tube }) {
  if (!template) return null;
  const rig = cloneSkinned(template);
  rig.scale.setScalar(0.01); // the rig is authored in centimetres
  const material = new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.48, metalness: 0, sheen: 0.5, sheenColor: new THREE.Color(0x8a8f96), sheenRoughness: 0.45 });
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
  const rigQ = Q();
  const rigRot = new THREE.Matrix4();

  const _m = new THREE.Matrix4(), _q = Q(), _q2 = Q(), _v = V(), _v2 = V(), _pw = Q();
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
    const b = B[name];
    const rq = Q().multiplyQuaternions(rigQ, restQ[name]);
    const restY = V().set(0, 1, 0).applyQuaternion(rq);
    _q.setFromUnitVectors(restY, dir).multiply(rq);
    setWorldQuat(b, _q);
  };

  const hp = (x, y, z) => pivot.localToWorld(V().set(x, y, z));
  const hd = (x, y, z) => V().set(x, y, z).transformDirection(pivot.matrixWorld);
  const ho = (x, y, z) => holder.localToWorld(V().set(x, y, z));

  const pose = {
    theta: 0.8, // ten to two
    roll: 0.9, // back of the hand turned towards the driver
    curl: [1.0, 1.05, 0.65],
    thumb: [0.15, 0.35, 0.3],
  };

  function placeHand(s) {
    const sx = sides[s];
    const A = arm[s];
    const th = pose.theta;
    // right-hand values in holder space, mirrored for the left hand
    const r = V().set(Math.cos(th), Math.sin(th), 0);
    const t = V().set(-Math.sin(th), Math.cos(th), 0);
    const z = V().set(0, 0, 1);
    const back = r.clone().multiplyScalar(Math.cos(pose.roll)).addScaledVector(z, Math.sin(pose.roll));
    const fing = V().crossVectors(t, back).normalize();
    const p = r.clone().multiplyScalar(R);
    const wrist = p.clone().addScaledVector(back, tube + 0.016).addScaledVector(fing, -A.palm * 0.62);
    const mir = (v) => v.set(v.x * sx, v.y, v.z);
    mir(wrist); mir(back); mir(fing); mir(t);
    const W = hp(wrist.x, wrist.y, wrist.z);
    const F = hd(fing.x, fing.y, fing.z), Bk = hd(back.x, back.y, back.z);
    const T = V().crossVectors(Bk, F).normalize();

    // two-bone arm from a fixed shoulder low beside the seat
    const S = ho(sx * 0.21, -0.2, 0.36);
    const d = _v.subVectors(W, S);
    let len = d.length();
    const dir = d.clone().divideScalar(len);
    len = Math.min(len, (A.a + A.b) * 0.999);
    const x = (A.a * A.a - A.b * A.b + len * len) / (2 * len);
    const h = Math.sqrt(Math.max(0, A.a * A.a - x * x));
    const pole = ho(sx * 0.45, -0.5, 0.2).sub(S);
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const E = S.clone().addScaledVector(dir, x).addScaledVector(pole, h);
    const Wr = S.clone().addScaledVector(dir, len);
    setWorldPos(B[`upper_arm${s}`], S);
    aim(`upper_arm${s}`, E.clone().sub(S).normalize());
    setWorldPos(B[`forearm${s}`], E);
    aim(`forearm${s}`, Wr.clone().sub(E).normalize());
    setWorldPos(B[`forearm${s}001`], Wr);

    // hand: rotate the rest frame onto the grip frame
    const restWorld = rigRot.clone().multiply(A.restFrame);
    _m.makeBasis(F, T, Bk).multiply(restWorld.invert());
    _q2.setFromRotationMatrix(_m);
    setWorldQuat(B[`hand${s}`], _q2.multiply(Q().multiplyQuaternions(rigQ, A.restHandQ)));

    // fingers wrap the rim: curl each joint towards the palm
    const curlBone = (name, ang) => {
      const b = B[name];
      const fy = V().set(0, 1, 0).applyQuaternion(b.getWorldQuaternion(_q));
      const axis = V().crossVectors(Bk, fy).normalize();
      _q2.setFromAxisAngle(axis, ang).multiply(_q);
      setWorldQuat(b, _q2);
    };
    for (const f of FINGERS) {
      const spread = f === 'index' ? 0.92 : f === 'pinky' ? 1.08 : 1;
      for (let j = 0; j < 3; j++) curlBone(`f_${f}0${j + 1}${s}`, pose.curl[j] * spread);
    }
    for (let j = 0; j < 3; j++) curlBone(`thumb0${j + 1}${s}`, pose.thumb[j]);
  }

  return {
    rig, pose,
    update() {
      if (!rig.parent || !rig.parent.visible) return;
      rig.updateWorldMatrix(true, true);
      pivot.updateWorldMatrix(true, false);
      holder.updateWorldMatrix(true, false);
      // keep the rest shoulders where the IK shoulders are, so the skin never stretches across the cabin
      const mid = ho(0, -0.2, 0.36);
      rig.position.copy(rig.parent.worldToLocal(mid)).sub(restMid);
      // fresh rest orientation each frame so poses never accumulate
      for (const n in B) B[n].quaternion.copy(B[n].userData.q0 || (B[n].userData.q0 = B[n].quaternion.clone()));
      for (const n in B) B[n].position.copy(B[n].userData.p0 || (B[n].userData.p0 = B[n].position.clone()));
      rig.updateWorldMatrix(true, true);
      rig.getWorldQuaternion(rigQ);
      rigRot.makeRotationFromQuaternion(rigQ);
      placeHand('R');
      placeHand('L');
    },
  };
}
