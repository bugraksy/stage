// Parçacık efektleri: konfeti, CO2 jetleri, alev sütunları (tek havuz, tek draw call).
// GL_POINTS yerine instanced billboard quad: Windows/ANGLE'da nokta sprite emülasyonu AMD sürücülerinde
// GPU'yu çökertiyordu (WebGL context lost). Quad'lar normal üçgen olarak kırpılır; ölü parçacıklar hiç çizilmez.
import * as THREE from 'three';

const N = 6000;

export class Particles {
  constructor(scene) {
    this.pos = new Float32Array(N * 3);
    this.vel = new Float32Array(N * 3);
    this.col = new Float32Array(N * 3);
    this.size = new Float32Array(N);   // çap (metre)
    this.life = new Float32Array(N);   // kalan ömür (s)
    this.max = new Float32Array(N);    // toplam ömür
    this.kind = new Uint8Array(N);     // 0 konfeti, 1 CO2, 2 alev
    this.alpha = new Float32Array(N);
    this.next = 0;

    const g = new THREE.InstancedBufferGeometry();
    const quad = new THREE.PlaneGeometry(1, 1);
    g.index = quad.index;
    g.setAttribute('position', quad.attributes.position);
    const inst = (arr, n) => new THREE.InstancedBufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iPos', inst(this.pos, 3));
    g.setAttribute('iCol', inst(this.col, 3));
    g.setAttribute('iSize', inst(this.size, 1));
    g.setAttribute('iAlpha', inst(this.alpha, 1));
    g.instanceCount = N;
    this.geo = g;

    const mat = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 iPos, iCol; attribute float iSize, iAlpha;
        varying vec3 vC; varying float vA; varying vec2 vUv;
        void main() {
          vec4 mv = modelViewMatrix * vec4(iPos, 1.0);
          // Kameranın dibindeki parçacıklar (ör. CO2 bulutu) ekranı kaplamasın diye söner.
          vA = iAlpha * smoothstep(0.6, 2.5, -mv.z);
          vC = iCol;
          vUv = position.xy;
          if (vA <= 0.002) { gl_Position = vec4(0.0, 0.0, 2.0, 1.0); return; } // görünmez: kırpma dışına at
          mv.xy += position.xy * iSize; // kameraya dönük kare
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vC; varying float vA; varying vec2 vUv;
        void main() {
          float d = length(vUv);
          if (d > 0.5) discard;
          gl_FragColor = vec4(vC * vA * smoothstep(0.5, 0.1, d), 1.0);
        }`,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  }

  _spawn(kind, x, y, z, vx, vy, vz, life, size, c) {
    const i = this.next;
    this.next = (this.next + 1) % N;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([c.r, c.g, c.b], i * 3);
    this.life[i] = this.max[i] = life;
    this.size[i] = size;
    this.kind[i] = kind;
  }

  confetti(area, palette, count = 1200) {
    const c = new THREE.Color();
    for (let k = 0; k < count; k++) {
      c.copy(palette[k % palette.length]).multiplyScalar(0.8);
      const x = (Math.random() - 0.5) * area.w;
      const z = area.z0 + Math.random() * area.d;
      this._spawn(0, x, area.y + Math.random() * 3, z, (Math.random() - 0.5) * 2, -0.3 - Math.random(), (Math.random() - 0.5) * 2, 7 + Math.random() * 4, 0.04, c);
    }
  }

  co2(points) {
    const c = new THREE.Color(0.55, 0.6, 0.7);
    for (const p of points) {
      for (let k = 0; k < 90; k++) {
        const s = 9 + Math.random() * 6;
        this._spawn(1, p.x, p.y, p.z, (Math.random() - 0.5) * 1.2, s, (Math.random() - 0.5) * 1.2 + 0.5, 0.8 + Math.random() * 0.6, 0.35 + Math.random() * 0.3, c);
      }
    }
  }

  flames(points) {
    const c = new THREE.Color();
    for (const p of points) {
      for (let k = 0; k < 70; k++) {
        c.setHSL(0.03 + Math.random() * 0.08, 1, 0.5);
        this._spawn(2, p.x + (Math.random() - 0.5) * 0.4, p.y, p.z, (Math.random() - 0.5) * 1.5, 10 + Math.random() * 7, (Math.random() - 0.5) * 1.5, 0.5 + Math.random() * 0.5, 0.5 + Math.random() * 0.4, c);
      }
    }
  }

  update(dt, time) {
    const { pos, vel, life, max, kind, alpha, size } = this;
    for (let i = 0; i < N; i++) {
      if (life[i] <= 0) { alpha[i] = 0; continue; }
      life[i] -= dt;
      // Ömrün bittiği karede alpha negatife düşmesin (negatif renk additive + bloom'da NaN üretir).
      if (life[i] <= 0) { life[i] = 0; alpha[i] = 0; continue; }
      const t = 1 - life[i] / max[i];
      const j = i * 3;
      if (kind[i] === 0) {
        // konfeti: süzülerek düşer, sallanır
        vel[j] += Math.sin(time * 3 + i) * dt * 2;
        vel[j + 2] += Math.cos(time * 2.3 + i) * dt * 2;
        vel[j] *= 0.98; vel[j + 2] *= 0.98;
        vel[j + 1] = Math.max(vel[j + 1] - dt * 0.6, -1.2);
        alpha[i] = (0.6 + 0.6 * Math.abs(Math.sin(time * 8 + i))) * Math.min(1, life[i]);
        if (pos[j + 1] < 0.02) { pos[j + 1] = 0.02; vel[j] = vel[j + 1] = vel[j + 2] = 0; }
      } else if (kind[i] === 1) {
        vel[j + 1] *= 1 - dt * 2.5;
        size[i] += dt;
        alpha[i] = 0.12 * (1 - t);
      } else {
        vel[j + 1] *= 1 - dt * 1.5;
        alpha[i] = 1.6 * (1 - t) * (1 - t);
      }
      pos[j] += vel[j] * dt;
      pos[j + 1] += vel[j + 1] * dt;
      pos[j + 2] += vel[j + 2] * dt;
    }
    for (const n of ['iPos', 'iCol', 'iSize', 'iAlpha']) this.geo.attributes[n].needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geo.dispose();
    this.mesh.material.dispose();
  }
}
