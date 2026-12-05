# Architecture

Meridian is a multi-file, build-free browser application. `index.html` is the
entry page; the application logic lives in classic scripts under `src/`; the
DICOM codecs and Three.js are vendored under `lib/`. There is no server,
bundler, transpiler, package install, or network request at runtime, and the
checkout opens directly from `file://`.

```text
index.html            Entry page: markup, styles, shared state, script load order
src/                  Application subsystems (classic scripts, shared global scope)
lib/                  Vendored dicomParser, Three.js, JPEG/JPEG-LS/JPEG 2000 decoders
tests/                Headless-Chrome regressions driven through the real entry page
docs/                 Contracts, compatibility, checklists, reviews, and handovers
```

## Why classic scripts and no build step

The application was originally a single HTML file. It was split into `src/`
(see `CHANGELOG.md`, 2026-07-31 and 2026-08-16) to make subsystems reviewable,
but deliberately **not** into ES modules or a bundle:

- ES modules are blocked by browsers over `file://`, which would break the
  "download and double-click" offline contract.
- A build step would make the deployable artifact something other than the
  inspectable checkout.

The consequence is that every file in `src/` shares one global scope and
**load order matters**: a script may only use, at load time, what earlier
scripts defined. Functions called later from event handlers can reference
anything.

## Load order

`index.html` loads, in this order:

| # | Script | Responsibility |
| --- | --- | --- |
| 1 | `lib/*.js` | `dicomParser`, `THREE`, JPEG Lossless, OpenJPEG (JPEG 2000), and CharLS (JPEG-LS) decoders |
| 2 | inline `<script>` | Global volume state `S`, the `$`/`status`/`press` helpers, transfer-syntax tables (`TS`, `TS_NAME`, `SUPPORTED_TS`) |
| 3 | `src/annotations.js` | Ruler/ROI persistence in IndexedDB (versioned schema, fail-closed storage) and the portable JSON export/import contract |
| 4 | `src/app-shell.js` | Routed workspaces (Overview, Viewer, Series), command palette, deep links, file ingestion (`loadFiles`), memory preflight, cancellable decoding (`decodeVolume`), series grouping and geometry detection |
| 5 | `src/demo-study.js` | Synthetic CT phantom written as real DICOM `File` objects and fed through `loadFiles` — nothing is injected around the import path. Also provides the in-page DICOM writer |
| 6 | `src/volume-import.js` | TIFF/BigTIFF, raw, and MetaImage readers, the voxel-size dialog, and conversion to DICOM `File` objects that go through `loadFiles` like any study |
| 7 | `src/windowing.js` | VOI LUT, presets, padding-aware automatic window |
| 8 | `src/mpr-views.js` | The three orthogonal MPR views, slice scrollbars, `drawAll()` |
| 9 | `src/oblique-mpr.js` | Single-axis oblique MPR plane state (`S.rotK`, `S.rotAng`) |
| 10 | `src/viewport.js` | Pan/zoom and the single content-rectangle contract mapping source pixels, pointer input, mirroring, and SVG overlays |
| 11 | `src/tools.js` | Measure, ROI, invert, snapshot, and keyboard shortcuts |
| 12 | `src/spine-cpr.js` | Semi-automatic spine centerline and straightened curved planar reformat |
| 13 | inline `<script>` | Info panel (`renderInfo`) — patient, study, series, image, and slicing details |
| 14 | `src/study-layout.js` | Acquired-series layout: every series in its own plane, patient-space crosshair, localizer lines, linked zoom, grid packing |
| 15 | `src/advanced-volume.js` | WebGL2 raycaster (`R3`): MIP, composite, surface, transfer functions, crop, context-loss recovery |
| 16 | inline `<script>` | Bootstrap: `navigate()` to the deep-linked workspace once everything has loaded |

When you add a file, insert its `<script>` tag at the point where its load-time
dependencies already exist, and keep `src/` beside `index.html` and `lib/`.

## Data flow

1. **Ingest** — files from the picker, a dropped folder, or the demo generator
   reach `loadFiles()` (`src/app-shell.js`). If a selection holds no DICOM
   image but does hold TIFF, raw, or MetaImage files, they go to
   `importVolumeFiles()` (`src/volume-import.js`), which converts them to DICOM
   and calls `loadFiles()` again. DICOM objects are parsed, grouped
   into series (split by echo where needed), and checked against the memory
   preflight before the active study is replaced.
2. **Decode** — `decodeVolume()` decodes frames (cancellable between frames),
   applies the per-slice geometry model (rigid stack, multi-slab, or sheared),
   re-centres full-range unsigned 16-bit data into the signed volume (folding
   the shift into the intercept, `S.storageOffset`), and fills `S` with the source volume, spacing, rescale, and geometry
   warnings.
3. **Present** — the active workspace renders from `S`: MPR views and oblique
   planes, the acquired-series grid (`STUDY`), the CPR cell (`SPINE`), and the
   3D proxy (`R3`). Measurements, probes, and ROI statistics always read source
   voxels in `S.vol`, never the display bitmap or the GPU proxy.
4. **Persist** — annotations are stored per Study/Series Instance UID in
   IndexedDB, and can be exported to or imported from JSON.

## Further reading

- [Advanced volume renderer](volume-renderer.md) — rendering contract,
  capacity limits, lifecycle, and the browser regression.
- [Browser and DICOM compatibility](compatibility.md) — supported browsers,
  import contract, and known limits.
- [Math review, 2026-08-22](math-review-2026-08-22.md) — geometry, windowing,
  CPR, and raycaster findings.
- [Desktop golden-path checklist](golden-path-checklist.md) — release sign-off.
