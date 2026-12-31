/**
 * Lens of a linear light. A strip across the room is often thinner than a pixel
 * and would break up into dashes, so it is never drawn thinner than about one;
 * what it gains in width it loses in brightness.
 */
import { Color, DoubleSide, ShaderMaterial, Vector2 } from "three";

/** Size in pixels of the picture being drawn; set before every pass. */
export const pictureSize = { value: new Vector2(1000, 1000) };

const VERTEX = `attribute vec3 across;
attribute vec3 along;
attribute float side;
uniform vec2 pictureSize;
varying float vGain;
void main() {
  mat4 toClip = projectionMatrix * modelViewMatrix;
  vec4 middle = toClip * vec4(position, 1.0);
  vec4 edge = toClip * vec4(position + across * side, 1.0);
  vec4 next = toClip * vec4(position + along * 0.02, 1.0);
  gl_Position = edge;
  vGain = 1.0;
  if (middle.w > 0.05 && next.w > 0.05 && edge.w > 0.05) {
    vec2 scale = pictureSize * 0.5;
    vec2 at = middle.xy / middle.w * scale;
    vec2 line = next.xy / next.w * scale - at;
    if (dot(line, line) > 1e-8) {
      vec2 normal = normalize(vec2(-line.y, line.x));
      vec2 reach = edge.xy / edge.w * scale - at;
      float half_ = abs(dot(reach, normal));
      const float LEAST = 0.62;
      if (half_ < LEAST) {
        vec4 plus = toClip * vec4(position + across, 1.0);
        float turn = dot(plus.xy / plus.w * scale - at, normal) < 0.0 ? -1.0 : 1.0;
        vec2 grown = at + normal * turn * side * LEAST;
        gl_Position = vec4(grown / scale * edge.w, edge.z, edge.w);
        vGain = max(half_, 0.01) / LEAST;
      }
    }
  }
}`;

const FRAGMENT = `uniform vec3 color;
varying float vGain;
void main() { gl_FragColor = vec4(color * vGain, 1.0); }`;

export class GlowLineMaterial extends ShaderMaterial {
  constructor() {
    super({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      uniforms: { color: { value: new Color(1, 1, 1) }, pictureSize },
      side: DoubleSide,
    });
  }

  get color() {
    return this.uniforms.color.value as Color;
  }
}
