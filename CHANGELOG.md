# Changelog

All notable changes to Meridian are recorded here.

This project follows the structure of [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).
The repository has not published version tags yet, so the historical sections
below are grouped by commit date. Dates and contents were reconstructed from the
Git history; transient changes that were added and removed on the same day are
not presented as released capabilities.

## Changelog policy

Updating this file is mandatory for every change. Add a concise entry under
**Unreleased** in the same pull request or commit as the code, documentation,
dependency, workflow, or maintenance change. Historical sections are immutable
apart from factual corrections. Move Unreleased entries into a dated, versioned
section only when cutting a release.

## [Unreleased]

### Added

- Added import of non-DICOM volumes (2026-12-05): TIFF and BigTIFF stacks
  (uncompressed, LZW, Deflate, PackBits, horizontal predictor; 8/16/32-bit
  integer and float), raw `.raw`/`.vol` files with an optional header, and
  MetaImage `.mhd`/`.mha` (including zlib-compressed). A dialog confirms the
  voxel size, prefilled from ImageJ or MetaImage metadata, and infers raw
  layouts from names like `part_512x512x300_uint16.raw`. Volumes are converted
  to DICOM in the tab and loaded through the normal pipeline; 32-bit and float
  data that cannot be represented exactly in 16 bits states its quantization
  step in the series name. Covered by a new `test:import` regression.

### Fixed

- Fixed full-range unsigned 16-bit pixel data (values above 32,767, common in
  industrial CT and DICONDE) wrapping negative in the volume (2026-12-05).
  Bright material displayed dark and probes, ROI statistics, windows, and 3D
  densities were wrong. Such volumes are now re-centred with the shift carried
  in the intercept; every other series keeps its stored values unchanged.
- Stopped offering Hounsfield windows, HU transfer functions, and HU units for
  CT objects whose Rescale Type is not `HU`, such as uncalibrated industrial CT
  (2026-12-05). CT without a Rescale Type is still treated as HU.
- 32-bit DICOM pixel data is now refused with a message instead of being
  decoded at the wrong width (2026-12-05).
- Probe, ROI, and 3D density readouts keep significant digits when the rescale
  slope or intercept is fractional, instead of rounding to whole numbers
  (2026-12-05).

### Changed

- Rewrote the documentation to describe Meridian as it is now built: a
  build-free, multi-file app (`index.html`, classic scripts in `src/`, vendored
  `lib/`) rather than a single HTML file (2026-12-05). Added
  `docs/architecture.md` with the script load order, per-file responsibilities,
  and data flow; the README now covers the demo study, oblique/CPR and
  geometry-warning features, all four test suites, and a documentation index;
  CONTRIBUTING lists every suite and the no-build/load-order rules; the page
  description drops "single-entry"; and the dated handovers are marked as
  historical snapshots.

### Added

- Added a synthetic demo study (2026-08-23): both empty states offer **Load
  demo study**, which generates a small CT phantom (axial 96×96×80 and
  sagittal 80×80×64, rigid geometry, HU-calibrated) in the browser and imports
  it through the normal file pipeline. It is labelled synthetic throughout
  (`PHANTOM^SYNTHETIC`, "not patient data") and is not medical data. Covered by
  a new `test:onboarding` regression.
- Added the measured gap range to the info panel's slicing section when slice
  spacing is non-uniform, stating the single assumed step the volume is built
  on (2026-08-23).
- Added a per-cell shear badge in the acquired-series grid, so a sheared
  single-slab series is flagged on its own cell and not only in the study
  metadata bar (2026-08-23).
- Added a non-uniform slice-spacing warning (2026-08-22): gaps deviating more
  than 10% from their slab's median raise an orange `≠ SPACING` badge with the
  measured range, and duplicate-position stacks that force the 1 mm spacing
  fallback are badged instead of silent. Multi-slab boundary jumps are excluded
  so disc-angled series do not false-positive.
- Added multi-echo series splitting (2026-08-22): echoes sharing one
  SeriesInstanceUID (Echo Numbers, Echo Time fallback) now become separate
  series with correct slice counts and spacing, echo-labelled descriptions and
  tabs, and separate annotation records. Single-echo series keep their exact
  previous naming and annotation keys. The geometry regression covers
  missing-slice, dual-echo, and untagged duplicate-position fixtures.
- Added tilted-gantry detection (2026-08-22): a stack whose slice origins drift
  in-plane despite a single shared orientation now uses per-slice geometry
  instead of a silently sheared rigid grid, shows a `SHEARED STACK` badge with
  the measured drift, and disables the straightened-spine reformat (non-rigid
  geometry). New `test:geometry` browser regression covers a synthetic
  gantry-tilted fixture and an undrifted control.
- Added a VOI conformance check to the browser regression: `lut()` is asserted
  against the DICOM PS3.3 C.11.2.1.2 linear formula, including the narrow
  CT stroke window.
- Added a full math review of geometry, reformats, windowing, CPR, and the
  raycaster in `docs/math-review-2026-08-22.md`, with ranked findings and
  proposed advancements.

- Added portable JSON annotation export (`exportAnnotations`) and file import
  (`importAnnotationsFile`) for moving ruler measurements and ROI statistics
  between workstations or browser sessions.
- Added versioned (v1) schema validation, non-destructive IndexedDB error handling,
  and an explicit database reset (`resetAnnotationDB`) for browser annotation persistence.
- Introduced the **Advanced Volume** workspace with maximized viewing, patient-
  axis camera presets, keyboard navigation, shift-drag panning, six-sided crop
  controls, filled MPR planes, and oblique-aware clipping.
- Added half-float MIP, depth MIP, composite, and surface rendering with a live
  density histogram, editable opacity, and HU-aware soft-tissue, bone, lung,
  vascular, and tissue-plus-bone transfer functions.
- Added visible interactive/refined rendering states and bounded rendering
  proxies based on the device's 3D-texture limit and memory budget.
- Added a dependency-free browser regression that renders a synthetic calibrated
  CT volume, exercises advanced controls and oblique geometry, reinitializes the
  renderer, checks WebGL errors, and forces context loss/restoration.
- Added Advanced Volume architecture and validation documentation.
- Added a device-scaled whole-study import memory preflight that rejects unsafe
  selections before pixel decoding and preserves a recoverable smaller-study
  path.
- Added cancellable, staged study ingestion and series decoding. Cancelled or
  superseded work can no longer replace the active study, and decoded active
  series are reused by the acquired-series layout.
- Added a synthetic reference-geometry regression matrix covering contained
  image bounds, mirrored coordinate round trips, analytical oblique and offset
  plane intersections, per-slice multi-slab origins, near-parallel suppression,
  retained SVG nodes, redraw coalescing, and snapshot style parity.
- Added a modality-breadth browser regression (`npm run test:modality`) that
  drives real DICOM objects through the file input: four lossless transfer
  syntaxes are asserted bit-identical to the uncompressed reference, RGB and
  YBR_FULL_422 objects are checked for chroma and opaque RGBA, a multiframe
  object is checked for frame expansion, five invalid inputs are refused with
  the active study intact, and whole-study preflight is exercised against real
  series geometry. The suite skips with an explicit message when the locally
  held study set is absent, so a clean checkout still passes.
- Added this retrospective changelog, mandatory contributor guidance, a pull-
  request checklist, and an automated pull-request changelog check.

### Changed

- Moved MPR crosshairs and acquired-series localizer lines into a crisp
  screen-space overlay with plane colors, a centre gap, and a restrained target
  marker whose stroke and size remain constant while the image is zoomed.
- Unified source-pixel, pointer, zoom-anchor, mirror, and overlay projection
  through a letterbox-aware contained-image rectangle, including physical-scale
  layouts and pixel-centre focus anchors.
- Retained and reused SVG overlay nodes, coalesced invalidations to one render
  per animation frame, and centralized live/snapshot line and marker styling.
- Replaced the 8-bit GPU volume with an `R16F` half-float representation, using
  nearest filtering only when linear half-float filtering is unavailable.
- Made composite opacity independent of ray sample count, calculated gradients
  from raw scalar values, corrected depth-MIP normalization, and added adaptive
  interaction quality followed by automatic refinement.
- Disabled permanent drawing-buffer preservation and now renders immediately
  before snapshot capture.

### Fixed

- The automatic window now excludes Pixel Padding Value (and Pixel Padding
  Range Limit) voxels and uses symmetric 0.5/99.5 percentiles, so studies that
  pad outside the reconstruction circle no longer open with a window several
  times too wide (2026-08-23).
- The downsampled 3D rendering proxy now box-averages each source region
  instead of nearest-voxel decimation, so thin bright structures no longer
  alias or vanish when a volume exceeds the texture budget (2026-08-22).
- The 3D shader now samples the same 256-entry colormap tables as 2D MPR
  (byte-identical, asserted in the browser regression), replacing its own
  coarser viridis/turbo approximations (2026-08-22).
- Display windowing now follows the exact DICOM linear VOI function
  (`ww-1` slope, `wc-0.5` center) in the MPR LUT, acquired-series cells, and
  the 3D window normalization; narrow windows (e.g. CT stroke, W 8) previously
  deviated by up to ~27 gray levels mid-ramp (2026-08-22).
- Straightened-spine cross frames now fix the anterior–posterior sign once at
  the top of the curve instead of per station, preventing a mid-column mirror
  flip on strongly curved centerlines (2026-08-22).
- The 3D raycaster guards against NaN box intersections on exactly
  axis-parallel rays, and the depth-cued MIP includes the ray jitter offset in
  its depth estimate (2026-08-22).
- Stopped an annotation-storage reset from reporting failure while still
  deleting the database. A `blocked` event is transient — the delete request
  stays pending and completes once the other connection closes — so it is now
  waited on rather than treated as an error. Closing the database also
  invalidates any open still in flight, which previously installed an orphan
  connection that blocked the next reset.
- Made annotation storage fail closed: database-open errors no longer trigger
  destructive recovery, writes now resolve only after their IndexedDB transaction
  commits, and clear/import operations cannot be overwritten by a stale debounced
  save. Portable imports now reject the wrong DICOM series, unsupported schemas,
  unexpected fields, oversized files, and out-of-bounds measurement geometry;
  results and storage failures now appear in a visible accessible notification.
- Prevented pointer, wheel, and keyboard handlers from accumulating when a
  series rebuilds the 3D renderer.
- Reworked WebGL context recovery so the restoration listener survives context
  loss and rebuilds the active volume successfully.
- Made 3D slice outlines, filled planes, and crosshair clipping follow the true
  oblique MPR basis instead of remaining axis-aligned.
- Derived MPR reference lines and acquired-series localizers from exact clipped
  plane-plane intersections, using the selected slice's actual origin, axes,
  spacing, and normal for multi-slab acquisitions and suppressing near-parallel
  pairs.
- Added explicit WebGL2 fallback and recovery status instead of leaving a silent
  or dead 3D canvas.

### Maintenance

- Reworked the GitHub README around a stronger project masthead, screenshot-led
  introduction, scannable capability and DICOM-support sections, architecture
  overview, and concise validation matrix while keeping safety limits prominent.
- Extracted the headless-Chrome launch, DevTools attach, page evaluation, and
  file-input helpers into `tests/harness.js`, shared by both browser
  regressions. `npm test` now runs the synthetic suite and the modality suite.
- Stopped a leftover temporary Chrome profile from failing an otherwise passing
  test run; cleanup now warns instead of throwing `ENOTEMPTY`. Added an optional
  window size to the test harness.
- Recorded the modality-breadth run in the golden-path checklist, closing the
  compressed, color, multiframe, and invalid-input rows of the study set. CT and
  a near-limit large study remain uncovered, and the run was again on software
  WebGL2, so the per-GPU rows stay open.
- Split the `index.html` inline script into ten files under `src/`:
  `annotations.js`, `app-shell.js`, `windowing.js`, `mpr-views.js`,
  `oblique-mpr.js`, `viewport.js`, `tools.js`, `spine-cpr.js`, `study-layout.js`,
  and `advanced-volume.js`. `index.html` drops from 4,866 to 882 lines and its
  remaining inline script from 4,124 to 124 — volume state, the transfer-syntax
  tables, the info panel, and the deep-link bootstrap. The
  extracted files are classic scripts loaded in the sections' original order, so
  the app keeps its shared global scope, needs no build step or bundler, and
  still opens directly from `file://`. Contributors must now keep `src/` beside
  `index.html` and `lib/`.
- Recorded the reference-geometry external study pass in the golden-path
  checklist. A real five-series MR study, including a 37-slice four-slab oblique
  acquisition, was driven through the real file input and passed 25/25 numeric
  geometry assertions: worst pointer agreement 2.3e-13 CSS px, worst plane
  residual 2.9e-14 mm, one coalesced overlay render under cine plus resize, and
  zero snapshot-to-live offset. Documented the run's limits — MR-only modality
  coverage, software WebGL2, unexercised near-parallel suppression, and no human
  visual judgement — so the wider release gate is not implied to be met.
- Defined the Reference Geometry & Viewer Overlay Hardening sprint, including
  implementation handover, correctness risks, work packages, regression matrix,
  acceptance criteria, and explicit non-goals.
- Reconciled the README, contributor guide, renderer contract, and roadmap with
  the implemented Advanced Volume behavior, automated coverage, test-runtime
  requirements, and remaining release work.
- Extended the browser regression to import a generated de-identified CT series
  through the real file chooser before exercising the workstation, and documented
  the supported desktop browser baseline, DICOM limits, recovery behavior, and
  release golden-path checklist and next-slice handoff.

## [2026-07-19]

### Added

- Added initial WebGL context-loss and restoration hooks around the 3D renderer.

### Changed

- Animated the command palette, settings, help, and information overlays with
  consistent visibility, focus, backdrop, and reduced-motion behavior.
- Hardened HTML escaping for dynamically rendered application content.

## [2026-07-14]

### Added

- Persisted distance measurements and elliptical ROIs in browser-local IndexedDB,
  keyed by DICOM study and series identifiers, with restore and clear actions.
- Added touch-oriented labels and compact 3D controls for coarse-pointer and
  constrained viewport layouts.

### Changed

- Restyled the application as neutral clinical workstation chrome with a teal
  interaction accent while retaining semantic plane colors.
- Improved navigation and tool-rail accessibility, focus treatment, control
  labels, and small-cell degradation behavior.
- Made auto-packed grids stretch incomplete trailing rows to use the available
  viewport more effectively.
- Split the tool rail into scrollable primary tools and fixed workspace controls.

## [2026-07-13]

### Added

- Expanded Meridian from a viewer into a routed local-first workstation with
  Overview, Viewer, and Series workspaces, deep links, a searchable series
  inventory, and a command palette.
- Added resizable and fixed-grid hanging protocols, physical-scale matching,
  linked zoom, distraction-free viewing, and aspect-aware acquired-series layout.
- Added primary acquired-series hanging so one series occupies the long edge
  while companion acquisitions remain visible.
- Added 6–24 fps cine playback for acquired stacks and MPR planes.
- Added quantitative slice-attached elliptical ROIs reporting physical area,
  mean, and standard deviation from source voxels.
- Exposed multiple stored DICOM VOI windows and CT-specific brain, stroke,
  subdural, abdomen, lung, and bone presets.

### Changed

- Reframed the product and application shell around private, local study review
  while preserving the portable offline HTML entrypoint.
- Improved series filtering, selection, patient context, responsive navigation,
  and cross-workspace state restoration.

## [2026-07-12]

### Added

- Created Meridian as a single-entry, fully offline DICOM study viewer for
  research and education, with all parsers, codecs, Three.js, and WASM assets
  vendored locally.
- Added linked axial, coronal, and sagittal MPR views plus WebGL2 MIP, depth-MIP,
  and gradient-shaded composite volume rendering.
- Added patient-space cross-series linking, geometric localizer lines, acquired
  versus reformatted provenance badges, patient orientation markers, obliquity
  reporting, multi-angle slab handling, and true physical spacing readouts.
- Added semi-automatic spinal-canal tracing and linked straightened-spine CPR
  views with explicitly estimated vertebral-level assistance.
- Added uncompressed, RLE Lossless, JPEG Lossless, JPEG-LS, JPEG 2000, and 8-bit
  JPEG Baseline decoding; monochrome, RGB, YBR, and multiframe support.
- Added window/level, presets, probe readout, distance measurement, colormaps,
  inversion, mirroring, snapshots, study information, and PNG export.
- Added touch pinch zoom, trackpad-safe slice navigation, keyboard window/level
  controls, an orientation-aware 3D gizmo, and the first responsive tool rail.
- Added the MIT license, third-party notices, offline quick start, sample-data
  guidance, privacy warnings, and research-only disclaimer.

### Fixed

- Prevented a completed pinch gesture from placing a stray crosshair.
- Preserved series-selection state styling during hover interactions.

[Unreleased]: https://github.com/lavrentiy/meridian/compare/1e02bcd...HEAD
[2026-07-19]: https://github.com/lavrentiy/meridian/compare/b47457f...1e02bcd
[2026-07-14]: https://github.com/lavrentiy/meridian/compare/2fce605...b47457f
[2026-07-13]: https://github.com/lavrentiy/meridian/compare/79cb24e...2fce605
[2026-07-12]: https://github.com/lavrentiy/meridian/commits/79cb24e
