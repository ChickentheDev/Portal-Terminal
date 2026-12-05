// Portal Glass shaders (WebGL2 / GLSL ES 3.00).
// No CSS blur is used anywhere: every glass effect is computed here from a
// signed-distance field (SDF) of the panel shapes and a texture of the scene
// behind them.

import { TINT_COVERAGE } from './sdf';

export const MAX_PANELS = 32;
/** A JS number as a GLSL float literal (always has a decimal point). */
const glf = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** Full-screen triangle; used by every pass. */
export const FULLSCREEN_VS = /* glsl */ `#version 300 es
const vec2 P[3] = vec2[3](vec2(-1.0,-1.0), vec2(3.0,-1.0), vec2(-1.0,3.0));
void main() { gl_Position = vec4(P[gl_VertexID], 0.0, 1.0); }
`;

/**
 * Backdrop pass. Either a wallpaper texture (cover-fit) or a procedural
 * "aurora": Portal's black brand surface with a subtle glow of the accent
 * (brand orange by default). A fine dot grid and diagonal hairlines are mixed in on purpose:
 * straight lines make the refraction readable.
 */
export const BACKDROP_FS = /* glsl */ `#version 300 es
precision highp float;
uniform vec2 uRes;      // css px
uniform float uDpr;
uniform float uTime;
uniform int uMode;      // 0 aurora, 1 wallpaper, 2 solid (default since 0.1.2)
uniform sampler2D uWall;
uniform vec2 uWallSize;
uniform vec3 uAccent;
uniform vec3 uBase;
out vec4 o;

float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1,311.7))) * 43758.5453); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  vec2 u = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), u.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), u.x), u.y);
}
float blob(vec2 p, vec2 c, float r){ float d = length(p - c) / r; return exp(-d*d); }

void main(){
  // Solid (default): exactly the base colour. No gradient, glow, grid, vignette or dither.
  if (uMode == 2) { o = vec4(uBase, 1.0); return; }
  vec2 p = vec2(gl_FragCoord.x, uRes.y*uDpr - gl_FragCoord.y) / uDpr; // css px, y down
  vec2 q = p / max(uRes.x, uRes.y);
  vec3 col;
  if (uMode == 1) {
    float sa = uRes.x/uRes.y, ta = uWallSize.x/uWallSize.y;
    vec2 uv = p / uRes;
    if (sa > ta) uv.y = (uv.y - 0.5) * ta/sa + 0.5; else uv.x = (uv.x - 0.5) * sa/ta + 0.5;
    col = texture(uWall, uv).rgb;
  } else {
    float t = uTime * 0.05;
    // black base + a subtle accent glow (0.1.1 brand: black / white / orange)
    vec3 warm = uAccent * vec3(1.0, 0.78, 0.62);          // deeper, redder tone of the accent
    col = uBase;
    col += uAccent * 0.30 * blob(q, vec2(0.18 + 0.06*sin(t*1.3), 0.26 + 0.05*cos(t)), 0.32);
    col += warm * 0.18 * blob(q, vec2(0.80 + 0.05*cos(t*0.9), 0.78 + 0.05*sin(t*1.1)), 0.30);
    col += uAccent * 0.06 * blob(q, vec2(0.55 + 0.08*sin(t*0.7), 0.45), 0.40);
    col *= 0.88 + 0.24 * noise(q*6.0 + t);
    // dot grid every 28px + diagonal hairlines: makes refraction legible
    vec2 g = mod(p, 28.0) - 14.0;
    col += vec3(0.13) * smoothstep(1.5, 0.4, length(g));
    float dl = abs(mod(p.x + p.y, 56.0) - 28.0);
    col += vec3(0.035) * smoothstep(0.9, 0.0, dl);
  }
  // vignette + dither
  vec2 v = p / uRes - 0.5;
  col *= 1.0 - 0.45 * dot(v, v);
  col += (hash(gl_FragCoord.xy) - 0.5) / 255.0;
  o = vec4(col, 1.0);
}
`;

/** Draws a source texture (e.g. the terminal canvas) into a css-px rect. */
export const BLIT_VS = /* glsl */ `#version 300 es
uniform vec4 uRect;   // x, y, w, h css px
uniform vec2 uRes;
out vec2 vUv;
const vec2 Q[6] = vec2[6](vec2(0,0), vec2(1,0), vec2(0,1), vec2(0,1), vec2(1,0), vec2(1,1));
void main(){
  vec2 c = Q[gl_VertexID];
  vec2 px = uRect.xy + c * uRect.zw;
  vec2 clip = vec2(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0);
  vUv = c;  // textures are uploaded top-row-first (no FLIP_Y)
  gl_Position = vec4(clip, 0.0, 1.0);
}
`;
export const BLIT_FS = /* glsl */ `#version 300 es
precision mediump float;
uniform sampler2D uTex;
uniform float uAlpha;
in vec2 vUv;
out vec4 o;
void main(){ vec4 c = texture(uTex, vUv); o = vec4(c.rgb, c.a) * uAlpha; }
`;

/** Copies the scene texture to the output (layer 0 background outside the glass). */
export const COPY_FS = /* glsl */ `#version 300 es
precision mediump float;
uniform sampler2D uScene;
uniform vec2 uSize;
out vec4 o;
void main(){ o = vec4(texture(uScene, gl_FragCoord.xy / uSize).rgb, 1.0); }
`;

/** Quad covering one group's bounds (+ merge radius + shadow reach), in css px. */
export const GLASS_VS = /* glsl */ `#version 300 es
uniform vec4 uQuad;
uniform vec2 uRes;
const vec2 Q[6] = vec2[6](vec2(0,0), vec2(1,0), vec2(0,1), vec2(0,1), vec2(1,0), vec2(1,1));
void main(){
  vec2 px = uQuad.xy + Q[gl_VertexID] * uQuad.zw;
  gl_Position = vec4(px.x / uRes.x * 2.0 - 1.0, 1.0 - px.y / uRes.y * 2.0, 0.0, 1.0);
}
`;

/**
 * The glass pass, drawn once per group as a bounding quad, front-to-back order
 * handled by draw order + premultiplied alpha blending.
 *
 * Inside the quad we evaluate the SDF of the group's panels. Panels in one
 * group are combined with a polynomial smooth-union (metaball merge, radius =
 * the panel's "merge" value). The analytic SDF gradient gives the surface
 * normal, which drives:
 *   - refraction: the scene is sampled displaced along -normal, with a lens
 *     profile that bends much harder close to the rim (bezel)
 *   - chromatic dispersion: R and B are sampled at slightly different
 *     displacements near the rim
 *   - fresnel tint, a faint uniform edge darkening, a thin neutral hairline and
 *     an analytic drop shadow outside the shape (no directional light/glint)
 * Optional "frost" samples a lower mip of the scene (no blur filter involved).
 */
export const GLASS_FS = /* glsl */ `#version 300 es
precision highp float;
#define MAXP ${MAX_PANELS}
uniform sampler2D uScene;
uniform vec2 uRes;
uniform vec2 uSize;            // output size in device px
uniform float uDpr;
uniform int uStart;            // first panel of this group
uniform int uCount;            // panels in this group
uniform vec2 uLight;           // unused since 0.1.2 (no directional highlights); kept for API compatibility
uniform vec4 uRect[MAXP];      // x, y, w, h (css px)
uniform vec4 uShape[MAXP];     // radius, merge, group id, bezel
uniform vec4 uTint[MAXP];      // rgb, tint amount
uniform vec4 uFx[MAXP];        // refraction px, chroma, frost lod, opacity
uniform vec4 uAnim[MAXP];      // lift, press, specular, shadow
uniform float uSmooth;         // corner smoothing 0..1 (0 = circular G1, 0.6 = Figma 60% / iOS-like G2)
out vec4 o;

// G2 (curvature-continuous) rounded rect: each corner is a superellipse
// |x|^n + |y|^n = R^n with n = 2 + 2.5*smoothing and extent R = r*(1+smoothing),
// clamped to half the short side. For n > 2 the curvature is 0 where the corner
// meets the straight edge, so there is no curvature jump (circular corners jump
// from 0 to 1/r there). The p-norm distance is approximate off the boundary but
// smooth, and its gradient is analytic, so refraction normals stay smooth.
// Returns (distance, outward unit gradient).
vec3 sdSquircle(vec2 p, vec4 rect, float r){
  vec2 b = rect.zw * 0.5;
  vec2 c = rect.xy + b;
  float hm = min(b.x, b.y);
  // smoothing that fits (0.1.3): shrinks to 0 (circle) when r*(1+s) would pass half the short side,
  // so pills are stadiums, the same as the DOM paths (sdf.ts effectiveSmoothing)
  float se = clamp(hm / max(r, 1e-3) - 1.0, 0.0, uSmooth);
  float R = min(r * (1.0 + se), hm);
  float n = 2.0 + 2.5 * se;
  vec2 q0 = p - c;
  vec2 s = vec2(q0.x < 0.0 ? -1.0 : 1.0, q0.y < 0.0 ? -1.0 : 1.0);
  vec2 q = abs(q0) - b + R;
  vec2 m = max(q, 0.0) / max(R, 1e-3);                 // normalised corner coords
  vec2 mp = pow(m + 1e-6, vec2(n));
  float ln = pow(mp.x + mp.y, 1.0 / n);               // p-norm
  float d = ln * R + min(max(q.x, q.y), 0.0) - R;
  vec2 g;
  if (q.x > 0.0 && q.y > 0.0) g = normalize(pow(m + 1e-6, vec2(n - 1.0)));
  else g = q.x > q.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  return vec3(d, g * s);
}

void main(){
  vec2 p = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uDpr;
  vec2 uv0 = gl_FragCoord.xy / uSize;

  vec3 dg = sdSquircle(p, uRect[uStart], uShape[uStart].x);
  vec4 tint = uTint[uStart], fx = uFx[uStart], anim = uAnim[uStart];
  float bezel = uShape[uStart].w;
  for (int j = 1; j < MAXP; j++) {
    if (j >= uCount) break;
    int i = uStart + j;
    vec3 b = sdSquircle(p, uRect[i], uShape[i].x);
    float k = max(uShape[i].y, 0.001);
    float h = clamp(0.5 + 0.5 * (b.x - dg.x) / k, 0.0, 1.0);   // weight of the running union
    dg = vec3(mix(b.x, dg.x, h) - k * h * (1.0 - h), mix(b.yz, dg.yz, h));
    tint = mix(uTint[i], tint, h);
    fx = mix(uFx[i], fx, h);
    anim = mix(uAnim[i], anim, h);
    bezel = mix(uShape[i].w, bezel, h);
  }

  float d = dg.x;
  float gl = length(dg.yz);
  vec2 n = gl > 1e-4 ? dg.yz / gl : vec2(0.0, 1.0);
  float opacity = fx.w;
  float lift = anim.x, press = anim.y;

  // analytic drop shadow (offset toward +y), no blur filter involved
  float sd = d - n.y * 3.0;
  float shadow = anim.w * opacity * exp(-max(sd, 0.0) / (9.0 + 6.0 * lift)) * (1.0 - smoothstep(-2.0, 0.0, -d));
  float alpha = clamp(0.5 - d, 0.0, 1.0) * opacity;
  if (alpha <= 0.0) { o = vec4(0.0, 0.0, 0.0, shadow); return; }

  bezel = max(bezel, 2.0);
  float inner = max(-d, 0.0);
  float rim = 1.0 - clamp(inner / bezel, 0.0, 1.0);    // 1 at the edge, 0 past the bezel
  // lens profile: slope rises steeply near the rim, a touch of body magnification
  float bend = pow(rim, 2.4) * (1.0 + 0.7 * press) + 0.06 * (1.0 - rim);
  vec2 disp = -n * bend * fx.x;                          // css px, sample inward
  float chroma = fx.y * rim;
  vec2 dispUv = vec2(disp.x, -disp.y) / uRes;
  // Frost = scene mip level. Offset by log2(dpr) so it looks the same at 1x and 2x
  // (in 0.1.0 frost was half as strong on HiDPI, which left text behind overlays legible).
  float lod = fx.z > 0.0 ? fx.z * (0.85 + 0.15 * rim) + log2(max(uDpr, 1.0)) : 0.0;
  vec3 rc = textureLod(uScene, uv0 + dispUv, lod).rgb;
  if (chroma > 0.004) {                                   // dispersion only where it shows
    rc.r = textureLod(uScene, uv0 + dispUv * (1.0 + chroma), lod).r;
    rc.b = textureLod(uScene, uv0 + dispUv * (1.0 - chroma), lod).b;
  }

  float fres = pow(rim, 3.0);
  // Tint coverage (sdf.ts tintCoverage): 0.6·a for glass tints; tints with alpha above 0.75 ramp to a
  // solid fill, so alpha 1 is exactly the tint colour (0.1.3: an orange primary button is brand
  // orange, not 55% orange over black, and near-black on-accent text stays above 4.5:1).
  float cov = mix(${glf(TINT_COVERAGE.base)}, 1.0, smoothstep(${glf(TINT_COVERAGE.rampStart)}, 1.0, tint.a));
  rc = mix(rc, tint.rgb, clamp(tint.a * (cov + ${glf(TINT_COVERAGE.fresnel)} * fres), 0.0, 1.0));
  rc += vec3(0.018 + 0.035 * lift);

  // Edge definition (0.1.2): NO directional light, specular glint, rim flash or top gloss.
  // Glass reads through refraction plus a uniform, low-contrast edge: a very faint
  // fresnel darkening across the bezel and a thin neutral hairline right at the rim.
  // specular (anim.z, default 0) only strengthens that same uniform hairline.
  float rimLine = smoothstep(1.4, 0.0, abs(inner - 0.75));
  rc *= 1.0 - 0.10 * smoothstep(bezel, 0.0, inner);      // faint, uniform edge darkening
  rc = mix(rc, vec3(0.62), rimLine * (0.10 + 0.08 * anim.z));   // thin neutral hairline, no hot spots
  float a = alpha + shadow * (1.0 - alpha);
  o = vec4(rc * alpha, a);                               // premultiplied; shadow is black
}
`;
