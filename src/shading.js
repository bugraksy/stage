// Kalabalık ve zemin shader'larının paylaştığı sahne aydınlatması:
// sahneden gelen genel renk, moving head'lerin zemine/kalabalığa düşen ışık lekeleri, strobe.
import * as THREE from 'three';

export const MAX_SPOTS = 24;

export const lighting = {
  uSpots: { value: Array.from({ length: MAX_SPOTS }, () => new THREE.Vector4(0, 0, 1, 0)) }, // x, z, yarıçap, şiddet
  uSpotCol: { value: Array.from({ length: MAX_SPOTS }, () => new THREE.Color()) },
  uStageCol: { value: new THREE.Color(0x6040ff) },
  uStageInt: { value: 0.3 },
  uStagePos: { value: new THREE.Vector3(0, 6, -4) },
  uStrobe: { value: 0 },
  uAmbient: { value: 0.05 },
};

export const lightingGLSL = /* glsl */ `
uniform vec4 uSpots[${MAX_SPOTS}];
uniform vec3 uSpotCol[${MAX_SPOTS}];
uniform vec3 uStageCol;
uniform float uStageInt;
uniform vec3 uStagePos;
uniform float uStrobe;
uniform float uAmbient;

vec3 stageLight(vec3 wp, vec3 n, vec3 albedo) {
  vec3 L = normalize(uStagePos - wp);
  float diff = max(dot(n, L), 0.0);
  vec3 c = albedo * uAmbient;
  c += albedo * uStageCol * uStageInt * (0.15 + diff);
  for (int i = 0; i < ${MAX_SPOTS}; i++) {
    vec4 s = uSpots[i];
    if (s.w <= 0.0) continue;
    float d = length(wp.xz - s.xy);
    float k = s.w * smoothstep(s.z, s.z * 0.35, d);
    c += (albedo * 0.85 + 0.04) * uSpotCol[i] * k;
  }
  c += (albedo + 0.05) * uStrobe * 2.5;
  return c;
}
`;

// Sis + materyale özel uniform'lar kopyalanır; aydınlatma uniform'ları referans olarak paylaşılır.
export function withLighting(uniforms) {
  return { ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog, uniforms]), ...lighting };
}
