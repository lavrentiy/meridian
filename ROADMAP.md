---
project: "meridian"
status: active
current_sprint: "Desktop Release Validation"
last_updated: "2026-10-05"
manager: "AGY-Orchestrator"
active_locks: []
---

# Meridian roadmap

Meridian is currently a local-first browser workstation for research and
education. The roadmap below keeps the existing browser experience as the
reference implementation and treats Android as a final delivery milestone.

## Current status — 2026-10-05

The audit repair pass is complete locally. Desktop release sign-off remains
open; the implementation history below does not supersede these pending gates.

Completed in this pass:

- [x] Preserve unsigned 16-bit values through decoding, padding-aware windowing,
  measurements, and straightened-spine reformats.
- [x] Bind asynchronous annotation restore, clear, and import to the owning
  series activation; save pending edits before switching and preserve visible
  restored measurements when a replacement import fails.
- [x] Add eight synthetic integrity regression scenarios and a GitHub browser
  test workflow; align README and contributor guidance with all five suites.
- [x] Run all five suites successfully, including the locally held modality
  fixtures. Re-run browser and integrity suites after the final redraw fix;
  both pass. Environment: Node 22.22.1, Chrome 153.0.8010.52, Python 3.14.4,
  Linux, SwiftShader software WebGL2. Syntax and whitespace checks pass.

Remaining desktop release work:

- [ ] Record representative de-identified CT and near-limit large-study
  results in [`docs/golden-path-checklist.md`](docs/golden-path-checklist.md),
  including load time and peak-memory measurements. Synthetic CT coverage does
  not close these real-study gates.
- [ ] Record clean-checkout browser/OS/hardware-GPU results for the declared
  support matrix, or explicitly narrow the support claim to verified targets.
- [ ] Complete human visual/overlay sign-off and observe a cold-user workflow:
  import → inspect → measure → export → reopen and restore annotations.
- [ ] Verify the new GitHub workflow after the changes are committed and pushed.
  It has been checked locally but has not run remotely. Private modality
  fixtures are absent in CI; its explicit skip is not decoder coverage.
- [ ] Complete the accessibility/localization checks and versioned offline
  release bundle with known issues described in gate 5 below.

The repair changes are saved in the working tree, uncommitted and unpushed as of
this session. Android remains a later milestone after the relevant gates pass.

## Reference Geometry & Viewer Overlay Hardening

Make crosshairs and plane-colored reference/localizer lines spatially exact and
visually stable across letterboxed layouts, true physical scale, zoom/pan,
mirroring, oblique MPR, and multi-series acquired views.

Sprint priorities:

1. Establish one image-content rectangle and coordinate-mapping contract for
   overlays, pointer input, zoom anchors, mirroring, and snapshots.
2. Replace axis-aligned/point-anchored approximations with exact MPR and
   acquired-series plane intersections.
3. Reuse persistent overlay nodes, coalesce refresh work, and centralize the
   live/snapshot visual style.
4. Add synthetic regression coverage for letterboxing, mirroring, oblique and
   offset planes, zoom/pan, cine stability, and snapshot parity.

Exit requires analytical geometry tests, the full browser regression, and a
recorded manual pass with representative de-identified studies. Detailed
starting state, risks, work packages, and acceptance criteria are in
[`docs/sprint-reference-geometry-handover.md`](docs/sprint-reference-geometry-handover.md).

Implementation status — 2026-07-30: the unified contained-image mapping,
analytical MPR/acquired plane intersections, retained/coalesced SVG overlay,
shared snapshot styling, and synthetic regression matrix are complete. The
external study pass is now recorded in
[`docs/golden-path-checklist.md`](docs/golden-path-checklist.md): a real
five-series MR study, including a 37-slice four-slab oblique acquisition,
passed 25/25 numeric geometry assertions with worst-case plane residuals below
1e-13 mm.

The sprint's geometry gate is therefore met.

Implementation status — 2026-08-01: `npm run test:modality` adds a
modality-breadth regression over real DICOM objects and closes the compressed,
color, multiframe, and invalid-input rows of the study set. Four lossless
transfer syntaxes decode bit-identically to the uncompressed reference, color
objects retain chroma in an opaque RGBA volume, a multiframe object expands to
its frames, and five invalid inputs are refused with the active study intact.
Results and limits are in
[`docs/golden-path-checklist.md`](docs/golden-path-checklist.md).

Session state, open items, and rejected approaches as of 2026-08-16 are in
[`docs/session-handover-2026-08-16.md`](docs/session-handover-2026-08-16.md).

Three items remain before the wider release gate: no CT study and no near-limit
large study are available locally, the runs used software WebGL2 so per-GPU
compatibility rows are unrecorded, and the final visual tuning in work package 6
is still open.

## Before Android

### 1. Establish a reproducible release baseline

#### Execution status — 2026-07-23

Completed in the repository:

- Desktop support baseline, WebGL2 expectations, file-import contract, DICOM
  limitations, fallback behavior, and recovery behavior are documented in
  [`docs/compatibility.md`](docs/compatibility.md).
- `npm run test:browser` now starts from a clean Chrome profile, imports a
  generated eight-slice non-identifying CT series through the real file chooser,
  and verifies Viewer/MPR/3D workstation initialization before its Advanced
  Volume and context-recovery checks.
- The generated fixture is temporary and is deleted after each test run; no
  representative patient or public study data is committed to this repository.
- A release sign-off matrix is available in
  [`docs/golden-path-checklist.md`](docs/golden-path-checklist.md).

Still required before this gate can be signed off:

- Obtain and de-identification-review a CT study and a study near the documented
  decoded-memory limit; keep both outside the repository. The MR/oblique,
  multiframe, compressed, color, and invalid-input rows are covered as of
  2026-08-01. Both remaining rows are blocked on source data — no raw CT or
  near-limit study is available as of 2026-08-01 — so this gate cannot be signed
  off on effort alone.
- Record clean-checkout results for every desktop browser/OS/GPU target in the
  compatibility matrix and publish any deviations as known issues.

#### Following implementation slice

Whole-study memory preflight and cancellable, staged ingestion now run before
the active study is replaced. File parsing and per-frame decoding can be
cancelled, stale jobs cannot commit over a newer selection, and the selected
series is decoded and cached first so the workstation can reuse it while the
acquired-series layout prepares companion series. Follow with truly progressive
companion-series rendering and deferred decoding/eviction for inactive series.

- Document supported desktop browsers, minimum versions, and WebGL2
  expectations.
- Extend the existing real-entrypoint Advanced Volume browser regression into a
  clean-checkout import and full-workstation smoke test.
- Add representative, de-identified test studies and a golden-path checklist:
  import, choose a series, inspect MPR/3D, measure, save annotations, restore,
  switch series, and recover from invalid input.
- Record known DICOM limitations and expected behavior for unsupported files.

### 2. Prove mobile-browser behavior

- Test the current app in Android Chrome on low-, mid-, and high-end devices.
- Validate touch-only workflows for import, navigation, window/level, pinch
  zoom, measurements, cine, layout changes, and 3D orbit/zoom.
- Replace or supplement wheel/keyboard-only affordances where the mobile tests
  show a missing touch path.
- Verify orientation changes, small screens, browser back, tab suspension,
  WebGL context loss, and returning to a previously loaded study.

### 3. Bound memory and performance

- Measure peak memory and load time for realistic CT, MR, multiframe, color,
  and compressed studies.
- Extend the renderer's device-scaled 64/128 MB GPU proxy budget with an
  explicit whole-study memory budget and a preflight estimate before decoding.
- Add safe handling for oversized studies: series-first loading, cancellation,
  progressive/deferred decoding, and a user-visible recovery path.
- Reduce duplicate decoded/normalized/GPU volume copies where measurements show
  pressure, and validate WebGL texture limits on target devices.

### 4. Make storage and file contracts portable

#### Execution status — 2026-07-23

Completed in the repository:

- Versioned schema (v1) for annotation storage in browser IndexedDB.
- Non-destructive handling of IndexedDB open errors and schema mismatches: storage failures never delete existing annotations. `resetAnnotationDB` is an explicit maintenance hook, not an error path.
- Portable JSON annotation export (`exportAnnotations`) and import (`importAnnotationsFile`) to move ruler measurements and ROI statistics between devices or sessions.
- Real-entrypoint test coverage for annotation snapshot, clearing, export/import file parsing, and IndexedDB reset recovery in `tests/volume-renderer.browser-test.js`.

Still required:

- Define Android content-URI study loading and privacy-preserving file handles.
- Decide whether Android needs durable study/session caching beyond annotation persistence.

### 5. Harden the browser release

- Extend the existing real-entrypoint Advanced Volume and WebGL recovery
  coverage to file selection, persistence, unsupported-WebGL fallback, and the
  primary failure/retry paths.
- Add accessibility and localization checks for compact/touch layouts.
- Pin the release asset set, document third-party licenses, and produce a
  versioned offline bundle with a known-issues list.
- Re-run the golden-path matrix on a clean checkout before starting Android
  packaging.

## Final milestone: Android port

Only begin this milestone after the preceding gates pass on the target device
matrix.

- Choose the delivery surface: Android Chrome/PWA, a WebView shell, or a
  native rendering/data layer. Start with a WebView feasibility prototype
  unless profiling proves that native decoding/storage is required.
- Create the Android project, pinned toolchain, signing configuration, and
  reproducible debug/release builds.
- Implement the host bridge for JavaScript enablement, offline asset loading,
  multi-file/folder selection, Android content-URI permissions, save/export,
  back navigation, fullscreen, and lifecycle pause/resume.
- Package and validate all vendored JavaScript/WASM assets offline; do not add
  network or analytics dependencies without an explicit privacy decision.
- Re-run the complete import, viewer, annotation, recovery, performance, and
  privacy matrix on supported Android versions and device classes.
- Add crash/diagnostic reporting appropriate for a research tool, publish the
  Android known-issues and support policy, and release only after a cold-user
  acceptance pass on physical devices.

### Android exit criteria

- A clean checkout produces a signed installable build.
- A user can import a representative study without desktop-only gestures or
  undocumented setup.
- MPR, measurements, annotations, and supported 3D workflows survive rotation,
  background/foreground, and recoverable WebGL/file errors.
- Peak memory, load time, and unsupported-input behavior meet documented limits.
- No patient data leaves the device without an explicit, reviewed product and
  privacy decision.
