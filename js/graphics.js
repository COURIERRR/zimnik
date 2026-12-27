import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/*
 * Rendering pipeline: HDR (half-float) scene render with MSAA, bloom on bright
 * lamps, ACES tone mapping, then a light vignette and film grain.
 * Night sky and reflections come from a real HDRI (Poly Haven, CC0).
 */
export const QUALITY = {
  high: { label: 'Высокая', pr: 1.75, samples: 4, shadows: true, spotMap: 1024, moonMap: 2048, bloom: true },
  mid: { label: 'Средняя', pr: 1.25, samples: 2, shadows: true, spotMap: 512, moonMap: 0, bloom: true },
  low: { label: 'Низкая', pr: 1, samples: 0, shadows: false, spotMap: 0, moonMap: 0, bloom: false },
};

const FinishShader = {
  uniforms: { tDiffuse: { value: null }, time: { value: 0 }, vignette: { value: 0.45 }, grain: { value: 0.055 } },
  vertexShader: /* glsl */ `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }`,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse; uniform float time, vignette, grain; varying vec2 vUv;
    float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec2 d = vUv - 0.5;
      // slight lens fringing towards the edges
      vec2 ca = d * 0.0035 * dot(d, d) * 4.0;
      vec4 c = texture2D(tDiffuse, vUv);
      c.r = texture2D(tDiffuse, vUv + ca).r;
      c.b = texture2D(tDiffuse, vUv - ca).b;
      // warm sodium/halogen grade: lifted warm blacks, softer saturation
      float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722));
      c.rgb = mix(vec3(l), c.rgb, 0.82);
      c.rgb *= vec3(1.07, 0.98, 0.84);
      c.rgb += vec3(0.012, 0.008, 0.004) * (1.0 - l);
      c.rgb *= 1.0 - vignette * smoothstep(0.25, 0.85, length(d * vec2(1.15, 1.0)));
      c.rgb += (h(vUv * 1000.0 + fract(time) * 37.0) - 0.5) * grain;
      gl_FragColor = c;
    }`,
};

export class Graphics {
  constructor(renderer, scene, camera) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.q = null;
    this.shadowLights = [];
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  // Lights that may cast shadows: { light, kind: 'spot' | 'moon' }
  addShadowLight(light, kind) {
    this.shadowLights.push({ light, kind });
    light.shadow.bias = -0.0004;
    light.shadow.normalBias = 0.03;
    if (kind === 'spot') {
      light.shadow.camera.near = 0.3;
      light.shadow.camera.far = 70;
    }
    if (this.q) this.applyShadows();
  }

  applyShadows() {
    const q = this.q;
    this.renderer.shadowMap.enabled = q.shadows;
    for (const { light, kind } of this.shadowLights) {
      const size = kind === 'spot' ? q.spotMap : q.moonMap;
      light.castShadow = q.shadows && size > 0;
      if (light.castShadow && light.shadow.mapSize.x !== size) {
        light.shadow.mapSize.set(size, size);
        light.shadow.map?.dispose();
        light.shadow.map = null;
      }
    }
    // shadow on/off changes shader defines
    this.scene.traverse((o) => {
      if (!o.material) return;
      for (const m of Array.isArray(o.material) ? o.material : [o.material]) m.needsUpdate = true;
    });
  }

  setQuality(name) {
    const q = QUALITY[name] || QUALITY.high;
    const prev = this.q;
    this.q = q;
    this.name = name;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, q.pr));
    if (!prev || prev.samples !== q.samples) this.buildComposer();
    this.bloom.enabled = q.bloom;
    if (!prev || prev.shadows !== q.shadows || prev.spotMap !== q.spotMap || prev.moonMap !== q.moonMap) this.applyShadows();
    this.resize();
  }

  buildComposer() {
    this.composer?.renderTarget1.dispose();
    this.composer?.renderTarget2.dispose();
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: this.q.samples });
    const c = (this.composer = new EffectComposer(this.renderer, rt));
    c.addPass(new RenderPass(this.scene, this.camera));
    // tight bloom: lamps get a small halo, not a blob
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.42, 0.18, 2.2);
    c.addPass(this.bloom);
    c.addPass(new OutputPass());
    this.finish = new ShaderPass(FinishShader);
    c.addPass(this.finish);
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(innerWidth, innerHeight);
  }

  render(dt) {
    this.finish.uniforms.time.value += dt;
    this.composer.render(dt);
  }

  async loadSky(url, { background = 0.5, env = 0.55 } = {}) {
    const hdr = await new RGBELoader().loadAsync(url);
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const envMap = this.pmrem.fromEquirectangular(hdr).texture;
    this.scene.environment = envMap;
    this.scene.environmentIntensity = env;
    if (background > 0) {
      this.scene.background = hdr;
      this.scene.backgroundIntensity = background;
    } else hdr.dispose();
    return envMap;
  }
}
