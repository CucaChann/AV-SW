/**
 * Smooths the edges in the finished picture. The render already takes four
 * samples per pixel, but beside a lamp that is a hundred times brighter than the
 * wall one lit sample is enough to turn a pixel white, and a thin line of light
 * comes out as a row of dots. Here it is only screen colors that are mixed.
 *
 * The method is FXAA (Timothy Lottes): find an edge, follow it both ways to its
 * ends, and mix in what lies across by how far along the edge the pixel is. The
 * threshold leaves the grain of wood and cloth alone.
 */
export const EDGES_GLSL = `varying vec2 vUv;
uniform sampler2D tInput;
uniform vec2 texel;
const int STEPS = 10;
const float STEP[STEPS] = float[STEPS](1.0, 1.0, 1.0, 1.0, 1.5, 2.0, 2.0, 2.0, 4.0, 8.0);
float bright(vec2 uv) { return dot(texture2D(tInput, uv).rgb, vec3(0.299, 0.587, 0.114)); }
void main() {
  vec4 own = texture2D(tInput, vUv);
  gl_FragColor = own;
  float m = dot(own.rgb, vec3(0.299, 0.587, 0.114));
  float n = bright(vUv + vec2(0.0, texel.y)), s = bright(vUv - vec2(0.0, texel.y));
  float e = bright(vUv + vec2(texel.x, 0.0)), w = bright(vUv - vec2(texel.x, 0.0));
  float high = max(m, max(max(n, s), max(e, w))), low = min(m, min(min(n, s), min(e, w)));
  if (high - low < max(0.08, high * 0.16)) return;
  float ne = bright(vUv + texel), sw = bright(vUv - texel);
  float nw = bright(vUv + vec2(-texel.x, texel.y)), se = bright(vUv + vec2(texel.x, -texel.y));
  float level = abs(n + s - 2.0 * m) * 2.0 + abs(ne + se - 2.0 * e) + abs(nw + sw - 2.0 * w);
  float upright = abs(e + w - 2.0 * m) * 2.0 + abs(ne + nw - 2.0 * n) + abs(se + sw - 2.0 * s);
  bool isLevel = level >= upright;
  float one = isLevel ? n : e, two = isLevel ? s : w;
  bool first = abs(one - m) >= abs(two - m);
  // One pixel across the edge, toward the side that differs most.
  vec2 across = (isLevel ? vec2(0.0, texel.y) : vec2(texel.x, 0.0)) * (first ? 1.0 : -1.0);
  vec2 along = isLevel ? vec2(texel.x, 0.0) : vec2(0.0, texel.y);
  float other = first ? one : two;
  float middle = (m + other) * 0.5;
  float limit = abs(other - m) * 0.25;
  vec2 from = vUv + across * 0.5;
  vec2 ends = vec2(0.0), change = vec2(0.0);
  for (int side = 0; side < 2; side++) {
    float way = side == 0 ? 1.0 : -1.0;
    float reached = 0.0, here = 0.0;
    for (int i = 0; i < STEPS; i++) {
      reached += STEP[i];
      here = bright(from + along * way * reached) - middle;
      if (abs(here) >= limit) break;
    }
    if (side == 0) { ends.x = reached; change.x = here; } else { ends.y = reached; change.y = here; }
  }
  float nearest = min(ends.x, ends.y);
  float end = ends.x < ends.y ? change.x : change.y;
  // Only the half of the edge where the pixel sticks out over the straight line.
  if ((end < 0.0) == (m - middle < 0.0)) return;
  gl_FragColor = vec4(texture2D(tInput, vUv + across * (0.5 - nearest / (ends.x + ends.y))).rgb, own.a);
}`;
