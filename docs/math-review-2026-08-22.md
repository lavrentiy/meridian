# Math review — 2026-08-22

Scope: every math-bearing module as of branch `agent/advanced-volume`
(`oblique-mpr.js`, `mpr-views.js`, `spine-cpr.js`, `advanced-volume.js`,
`study-layout.js`, `app-shell.js` geometry/decode, `windowing.js`,
`viewport.js`, `tools.js`). This is a correctness review plus proposals; no
code was changed.

## Verdict

The core geometry is sound. The following were re-derived by hand and are
correct: patient↔voxel mapping incl. per-slice multi-slab geometry
(`voxToPat`/`patToVox`), the analytical plane-intersection localizer
(`planeIntersectionOnImage`, incl. the pixel-centre origin convention), the
oblique plane-state architecture (seat/reseat/pivot preserve the crosshair
exactly), trilinear sampling in `fillOblique`/`volAtMM`, ruler and ROI area
math (correct in-plane mm in both orthogonal and oblique bases), the
half-float encoding LUT for the R16F proxy, opacity correction by step ratio
in the raycaster, `sync3DWindow` normalization, YBR→RGB coefficients
(BT.601 full-range), PixelSpacing row/column assignment, and the
CPR arc-length resample + parallel-transported frames.

## A. Correctness findings (ranked)

### A1. Gantry-tilt / in-plane origin drift is silently sheared
`decodeVolume` (app-shell.js:768–806) treats a stack as rigid whenever all
slices share one IOP: slice k is placed at `origin + k·sz·nrm`. A classic
gantry-tilted CT (identical IOP, IPP drifting laterally slice to slice)
passes that test, but its true per-slice origins have an in-plane component.
Result: MPR reformats, `voxToPat`, localizer lines, and the 3D box are all
sheared without any badge. The multi-slab path (`sliceOrigin` et al.) already
handles exactly this — it is just never triggered, because `slabSegs` keys on
orientation only.

Fix: after sorting, compute per-slice residual
`r_k = (IPP_k − IPP_0) − ((IPP_k − IPP_0)·nrm)·nrm`; if
`max‖r_k‖ > ~0.5·max(sx,sy)`, populate `sliceOrigin/RowD/ColD/Nrm` (same as
multi-slab) and surface a badge. `spineAvailable()` and the CPR guard already
key off `S.sliceOrigin`, so they inherit the protection for free.

### A2. Non-uniform slice spacing is silently uniformized
Same site: `sz` is the **median** inter-slice gap. Robust to slabs, but a
stack with missing slices (or variable spacing) is compressed/stretched onto a
uniform grid with no warning — through-plane distances and reformats are then
wrong. Fix: compare each gap to the median; if spread exceeds a tolerance
(say 10 %), show a warning badge and report the range in the info panel.
(Full support would resample onto a uniform grid; the warning is the honest
minimum.)

### A3. Duplicate slice positions (dual-echo / multi-contrast in one UID)
Slices sharing IPP (interleaved echoes in one SeriesInstanceUID) survive
grouping: `nz` double-counts, the sort is unstable between echoes, and if
≥ half the gaps are zero the median gap becomes 0 → `sz = sz || 1` invents
1 mm spacing. Fix: when duplicate positions are detected, split the series by
EchoNumber/EchoTime (x0018,0086 / x0018,0081) before volume assembly, or at
minimum refuse the false geometry with a message.

### A4. VOI windowing deviates from the DICOM linear function
`lut()` (mpr-views.js:249–256), the study-cell loop, and `sync3DWindow` use
`(x − (wc − ww/2))·255/ww`. DICOM PS3.3 C.11.2.1.2 defines
`((x − (wc − 0.5))/(ww − 1) + 0.5)`. For wide windows the difference is
invisible; for the shipped stroke preset (W 8, windowing.js:18) mid-ramp
output differs by up to ~27 gray levels (measured: 191 vs 219 at x=34) —
visibly different contrast from a conformant viewer. Fix: adopt the exact
formula in one shared helper (guard ww=1 as a threshold at wc−0.5) and reuse
it in `lut()`, study cells, and the 3D normalization.

### A5. CPR cross-frame v-flip can invert mid-curve
`buildCPR` (spine-cpr.js:212–217): `u` is parallel-transported continuously
(sign fixed once), but `v = cross(T,u)` is conditionally negated **per
station** (`patDir(v)[1] < 0`). On a strongly curved line the condition can
change along s, mirroring A–P for part of the straightened column and
flipping frame handedness. Fix: decide the sign of v once at s=0 and keep
`v = sign·cross(T,u)` for the whole curve — parallel transport already keeps
it continuous.

### A6. Raycaster nits
- **MIP depth cue ignores jitter** (advanced-volume.js:298): the ray starts at
  `t.x + dt·jitter` but `bestT = t.x + i·dt`. One-line fix:
  `bestT = t.x + (float(i)+jitter)*dt`. Cosmetic (depth-hue mode only).
- **`hitBox` axis-parallel rays** (advanced-volume.js:221–225): `1.0/rd` with
  a zero component can produce 0·∞ = NaN when the origin sits exactly on a
  slab plane (GLSL min/max with NaN is undefined). Standard fix: nudge zero
  components (`rd = sign(rd)*max(abs(rd), 1e-6)`).
- **Proxy decimation aliases** (advanced-volume.js:173–176): the downsampled
  proxy takes every ds-th voxel (nearest), so thin bright structures shimmer
  or vanish when ds > 1. Fix: average the ds³ box (or 2×2×2 min) during the
  fill loop — same cost class, one pass.

### A7. 2D vs 3D colormap mismatch (viridis/turbo)
2D uses 5- and 8-stop ramp tables (mpr-views.js:246–247); the shader uses
different 4/6-segment piecewise fits (advanced-volume.js:252–265). Inferno
matches (same polynomial); viridis/turbo do not, so MPR and 3D disagree
slightly in color for the same scalar. Fix: upload the CPU 256-entry tables
as a second 256×1 texture (the transfer texture already establishes the
pattern) and drop the in-shader fits.

### A8. Level-detection comb scoring biases toward short periods
`detectLevels` (spine-cpr.js:461–464) selects the comb by **summed** tooth
score; shorter periods place more teeth, so on a detrended-but-noisy profile
they get a small systematic advantage within the 30–42 mm search band. The
strength gate uses means and is fine. Fix: select by mean tooth score (or
sum/√n); keep the gate as is.

## B. Quality improvements (near-term, low risk)

1. **Auto-window robustness** (windowing.js:5–14): the strided sample includes
   background/padding air. Exclude Pixel Padding Value (x0028,0120) when
   present, use symmetric percentiles (0.5/99.5), and consider a histogram
   instead of sort-a-copy for large volumes.
2. **Orthonormalize IOP defensively** (decodeVolume): parsed row/col vectors
   are trusted verbatim; files with rounding drift give a slightly
   non-orthonormal basis that `patToVox` then inverts as if orthonormal.
   Gram-Schmidt with a warning above ~1e-4 deviation is cheap.
3. **Oblique through-plane step** (`stepNormal`, oblique-mpr.js:98–108): the
   step along a tilted normal reuses the nominal axis spacing
   `S[NORMAL_STEP[k]]`. Direction-correct spacing is
   `1/‖(n_x/sx, n_y/sy, n_z/sz)‖` (reduces to sz for axis-aligned n). Matters
   for strongly anisotropic MR.
4. **Stored VOI LUT sequences**: only linear wc/ww are honored; a VOI LUT
   Sequence (x0028,3010) is ignored. Fine to keep unsupported, but the preset
   dropdown could say so instead of silently offering Auto.
5. **ROI stats**: SD is population SD over center-in-ellipse pixels — fine,
   but a one-line note in the ROI readout (n voxels) plus optional
   median/p5/p95 would make it more defensible; Welford if you ever ROI huge
   regions.
6. **Blue-noise jitter**: replace the fract(sin(dot)) hash with a small tiled
   blue-noise constant array — visibly less ray-start noise at interactive
   step counts, zero architectural change.

## C. Advancements (bigger, roadmap-worthy)

1. **Thick-slab MPR (MIP/MinIP/avg)** — `fillOblique` already walks the plane
   in voxel steps; accumulating k samples along ±n per pixel gives slab
   reformats in the same hot loop. High clinical-realism payoff, small code.
2. **Continuous world crosshair everywhere** — orthogonal mode still rounds to
   integer voxels (`S.ix/iy/iz`) while oblique mode has the mm-space `OB.P`.
   Promoting `P` to the single source of truth (integers derived for display)
   removes half-voxel jumps when entering/leaving oblique and simplifies
   `mprPlaneState`.
3. **Higher-order sampling for reformats** — optional Catmull-Rom for
   CPR/oblique (measurement-quality reformats), trilinear for the color
   volume (currently nearest by design; note it in the docs if kept).
4. **Empty-space skipping** — a coarse min/max brick texture lets the
   raycaster skip transparent regions; typical 2–4× at same quality, fully
   inside the current WebGL2/no-WebGPU constraint.
5. **Preintegrated transfer function** — removes slice artifacts at
   interactive step counts; a 256×256 preintegration table replaces the 1D
   lookup, shader change is localized to `classify`.
6. **Spine tracer polarity** — the DP assumes a bright canal (T2). Auto-detect
   polarity by comparing seed-chord intensity to its perpendicular
   surroundings and negate the cost if dark-on-bright (T1), or expose a
   toggle. Widens the feature beyond sagittal T2.
7. **Vertebra period via autocorrelation** — replace the comb grid search
   with the autocorrelation peak of the detrended profile (plus subharmonic
   guard); fewer tuning constants, same gate.

## Suggested test additions

- Synthetic gantry-tilted CT fixture (constant IOP, drifting IPP): assert the
  multi-slab path engages and localizer residuals stay < 1e-6 mm (A1).
- Non-uniform-gap and duplicate-position (dual-echo) fixtures: assert warning
  / series split (A2, A3).
- VOI conformance vector: a handful of (x, wc, ww) triples incl. ww=8 checked
  against the PS3.3 formula (A4).
- CPR frame-continuity property test: on a helical synthetic centerline,
  assert `u·u′`, `v·v′` between adjacent stations stay > 0 (A5).
- 2D/3D colormap parity: sample both paths at 16 scalar values, assert equal
  RGB within 1/255 (A7).
