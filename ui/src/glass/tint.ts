// Tint coverage: the ONE source for how much of a panel's tint colour covers the glass body.
// The TS mirror (tintCoverage) and the WebGL shader (GLASS_FS) both read TINT_COVERAGE; the GLSL
// gets it as #defines plus a pgTintCoverage() function generated here and injected into GLASS_FS
// by shaders.ts (Timmy N-14, N-17). Tests check the constant, evaluate the injected GLSL expression
// and assert that GLASS_FS contains the chunk and calls it, with no regex parsing of the shader.

/**
 * Glass tints cover `base`·alpha of the body; alpha above `rampStart` ramps to a solid fill
 * (alpha 1 = exactly the tint colour, so an orange primary is brand orange and near-black
 * on-accent text stays above 4.5:1). The rim adds `fresnel`·fres on top.
 */
export const TINT_COVERAGE = { base: 0.6, rampStart: 0.75, fresnel: 0.5 } as const;

/** A JS number as a GLSL float literal (always has a decimal point). */
export const glslFloat = (x: number) => (Number.isInteger(x) ? x.toFixed(1) : String(x));

/** GLSL #define names for each TINT_COVERAGE field. */
export const TINT_COVERAGE_DEFINES = {
  base: 'PG_TINT_COV_BASE',
  rampStart: 'PG_TINT_COV_RAMP',
  fresnel: 'PG_TINT_COV_FRESNEL',
} as const satisfies Record<keyof typeof TINT_COVERAGE, string>;

/**
 * Body of pgTintCoverage(a, fres) in GLSL. Uses only mix/smoothstep/clamp, the #defines above
 * and the arguments `a` (tint alpha) and `fres` (rim fresnel), so a test can evaluate it in JS.
 */
export const TINT_COVERAGE_GLSL_EXPR =
  'clamp(a * (mix(PG_TINT_COV_BASE, 1.0, smoothstep(PG_TINT_COV_RAMP, 1.0, a)) + PG_TINT_COV_FRESNEL * fres), 0.0, 1.0)';

/** Global-scope GLSL chunk injected into GLASS_FS: the constants as #defines plus the function. */
export const TINT_COVERAGE_GLSL = [
  '// --- TINT_COVERAGE (generated from src/glass/tint.ts; do not edit in the shader) ---',
  ...(Object.keys(TINT_COVERAGE_DEFINES) as (keyof typeof TINT_COVERAGE)[]).map(
    (k) => `#define ${TINT_COVERAGE_DEFINES[k]} ${glslFloat(TINT_COVERAGE[k])}`,
  ),
  `float pgTintCoverage(float a, float fres) { return ${TINT_COVERAGE_GLSL_EXPR}; }`,
  '// --- end TINT_COVERAGE ---',
].join('\n');

/** The exact statement GLASS_FS must use to apply the tint. */
export const TINT_COVERAGE_APPLY = 'rc = mix(rc, tint.rgb, pgTintCoverage(tint.a, fres));';

/** How much of the tint colour covers the glass body (TS mirror of pgTintCoverage). */
export function tintCoverage(alpha: number, fres = 0): number {
  const { base, rampStart, fresnel } = TINT_COVERAGE;
  const t = Math.min(Math.max((alpha - rampStart) / (1 - rampStart), 0), 1);
  const cov = base + (1 - base) * t * t * (3 - 2 * t);
  return Math.min(Math.max(alpha * (cov + fresnel * fres), 0), 1);
}
