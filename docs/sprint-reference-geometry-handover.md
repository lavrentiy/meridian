# Reference Geometry & Viewer Overlay Hardening

> **Historical snapshot.** This handover predates or partly predates the split of the
> `index.html` inline script into `src/`; function locations given as `index.html`
> may now live in a `src/` file. See [`architecture.md`](architecture.md) for the
> current layout.

Sprint handover for the work beginning after the cancellable-ingestion and
screen-space crosshair slice.

## Objective

Make every crosshair and reference/localizer line spatially honest across
letterboxed layouts, physical-scale mode, zoom/pan, mirroring, oblique MPR, and
multi-series acquired views. Preserve the new screen-space visual treatment,
but do not accept visual polish as a substitute for correct plane geometry.

## Implementation status — 2026-07-29

Implemented in the current worktree:

- one contained-image rectangle contract for source/screen conversion, pointer
  input, zoom anchoring, mirroring, physical scale, and overlay placement;
- exact clipped MPR and acquired-series plane intersections, including actual
  per-slice multi-slab geometry and near-parallel suppression;
- retained SVG line/marker nodes with animation-frame redraw coalescing and one
  live/snapshot style contract; and
- a synthetic browser regression matrix for the automated cases below.

`npm run test:browser` passes.

Update — 2026-07-30: the external orthogonal/oblique pass is complete and
recorded in `docs/golden-path-checklist.md`. A real five-series MR study,
including a 37-slice four-slab oblique acquisition spanning 33°, passed 25/25
numeric assertions driven through the real file input and application
entrypoint. Worst-case pointer agreement was 2.3e-13 CSS px and worst-case
plane residual 2.9e-14 mm. The run was numeric, on software WebGL2, and MR-only;
modality breadth, per-GPU rows, near-parallel suppression against real data, and
the work-package-6 visual tuning remain open.

Update — 2026-08-01: modality breadth is now covered by
`tests/modality-breadth.browser-test.js` (`npm run test:modality`), also recorded
in `docs/golden-path-checklist.md`. Four lossless transfer syntaxes decode
bit-identically to the uncompressed reference, RGB and YBR_FULL_422 objects keep
real chroma in an opaque RGBA volume, a multiframe object expands to its frames,
five invalid inputs are refused without disturbing the active study, and
whole-study preflight is exercised against real series geometry. The suite skips
when the locally held study set is absent. Still open: no CT study, no
near-limit large study, per-GPU rows, near-parallel suppression against real
data, and the work-package-6 visual tuning.

## Starting state

- Branch: `agent/advanced-volume`.
- The worktree contains the current Advanced Volume, release-baseline,
  annotation portability, memory preflight/cancellation, and reference-overlay
  changes. They are intentionally uncommitted; do not reset or discard them.
- `npm run test:browser` passes as of 2026-07-29.
- MPR and acquired-series crosshairs now render in an SVG overlay, retain a
  constant screen-space line weight/centre marker while zooming, and are
  reproduced in PNG snapshots.
- The pre-sprint regression proved only that an orthogonal MPR view exposed both
  plane-colored lines and that the marker radius does not change at 4× zoom.
  The expanded synthetic matrix now covers the letterboxed, analytical oblique,
  offset, multi-slab, retained-node, coalescing, and snapshot cases.

Primary code:

- MPR overlay description: `cross()` in `index.html`.
- Screen-space projection/rendering: `crossScreenPoint()` and
  `renderCrossOverlay()` in `index.html`.
- Acquired-series localizers: `buildStudyCells()` / `st.draw()` in
  `index.html`.
- Snapshot reproduction: `drawSnapshotCross()` in `index.html`.
- Browser regression: `tests/volume-renderer.browser-test.js`.

## Original correctness gaps (resolved in the current worktree)

### P0 — one viewport-to-image coordinate contract

`crossScreenPoint()` previously mapped through the canvas element's complete
`getBoundingClientRect()`. The bitmap uses `object-fit: contain`, so its visible
content may occupy a smaller, letterboxed rectangle. Pointer-to-voxel mapping
and zoom anchoring use the same full-element assumption.

Create one shared content-rectangle/mapping contract and use it for:

- source pixel → screen point;
- screen pointer → source voxel;
- zoom anchoring;
- crosshair/localizer placement; and
- mirror and physical-scale behavior.

The contract must account for the image's physical display aspect
(`dataset.mmw` / `dataset.mmh`), CSS transforms, pan, zoom, and left/right
mirroring. Lines must end at the visible image boundary, not at the viewport's
black bars.

### P0 — oblique MPR reference directions

`cross()` previously described a vertical and horizontal line. In oblique mode the
intersection of two planes can be tilted in the current view.

Derive each displayed line from the intersection of the current `obBasis()`
plane and the linked plane. The orthogonal case should naturally produce the
existing vertical/horizontal result rather than requiring a separate visual
shortcut.

### P0 — exact acquired-series plane intersections

The acquired-series code previously computed the correct intersection direction from the
two normals, but forces the line through the projected shared point. The other
selected slice generally lies near that point, not necessarily through it.
Thick, oblique, and multi-slab acquisitions can therefore show a displaced
localizer.

Use the current slice origin and normal from both series to solve the exact
plane-plane intersection. For a current plane

`X = currentOrigin + i * rowSpacing * rowDirection + j * columnSpacing * columnDirection`

substitute `X` into the other slice's plane equation to obtain the line in
current-image pixel coordinates. Continue suppressing near-parallel planes,
and use per-slice origins/normals for multi-slab series.

### P1 — redraw and styling ownership

`renderCrossOverlay()` previously replaced all SVG children on every draw, and
each linked zoom can schedule several animation-frame callbacks. Convert the
overlay to persistent SVG nodes/paths and coalesce refreshes to at most one per
animation frame.

Put line weight, contrast underlay, centre gap, and marker dimensions in one
style contract shared by the live SVG and snapshot renderer.

### P1 — stale implementation comments

The viewport comment said crosshairs were painted into canvas pixels. It now
documents the contained-image mapping and separate retained SVG lifecycle.

## Work packages

1. Add pure, testable image-content rectangle and coordinate conversion
   helpers. Migrate overlay, pointer, zoom-anchor, and mirror paths.
2. Add pure plane-intersection helpers with deterministic orthogonal, oblique,
   offset, near-parallel, and per-slice cases.
3. Feed those helpers into MPR and acquired-series overlay descriptors.
4. Make SVG nodes persistent, coalesce screen refreshes, and centralize visual
   constants shared with snapshot export.
5. Add browser regression cases and perform a visual pass with external,
   de-identified orthogonal and oblique studies.
6. Only after geometry passes, tune the final ring diameter, line/underlay
   weight, opacity, and centre gap.

## Acceptance criteria

- Crosshair centre and pointer-selected voxel agree within one CSS pixel in
  auto layout, fixed grids, and physical-scale mode at 1× and 4× zoom.
- The same agreement holds before and after neurological/radiological mirroring
  and manual study-cell mirroring.
- Lines terminate at the rendered image boundary and do not run through
  letterbox bars.
- Orthogonal MPR shows the two expected plane-colored perpendicular lines.
- A synthetic oblique rotation produces analytically correct tilted reference
  lines in all affected MPR views.
- Acquired-series localizers coincide with the exact other selected slice
  plane, including an intentionally offset and oblique synthetic case.
- Near-parallel planes do not produce unstable or extremely long artifacts.
- The centre marker, gap, and visible stroke weight remain constant across
  zoom, pan, resize, true-scale, and mirror changes.
- Repeated crosshair dragging and cine reuse the same SVG nodes and schedule no
  more than one overlay refresh per animation frame.
- PNG snapshots match the live overlay geometry and style.
- `npm run test:browser` and `git diff --check` pass.
- A representative de-identified manual study pass is recorded in
  `docs/golden-path-checklist.md`; no study or identifying screenshot is
  committed.

## Regression matrix to add

All automated fixtures must be synthetic and non-identifying.

| Case | Required assertion |
| --- | --- |
| Wide image in square fixed cell | content bounds, pointer, and overlay agree despite horizontal letterboxing |
| Tall image in wide fixed cell | content bounds, pointer, and overlay agree despite vertical letterboxing |
| Physical scale on/off | overlay remains attached to the rendered image |
| 4× zoom plus pan | marker/style stay screen-sized and geometry follows anatomy |
| Neurological/radiological and manual mirror | horizontal mapping flips exactly once |
| 20–30° oblique MPR | reference direction matches analytical plane intersection |
| Offset axial/coronal acquired slices | localizer uses exact slice origins, not the shared-point approximation |
| Near-parallel pair | localizer is intentionally suppressed |
| Cine / repeated drag | SVG node identities remain stable and updates are coalesced |
| Snapshot | exported reference endpoints and marker style match live state |

## Non-goals

- Do not change DICOM decoding, study ingestion, annotation persistence, or the
  WebGL volume shader in this sprint.
- Do not add patient data or public datasets to the repository.
- Do not begin Android packaging or mobile-device validation here.
- Do not add more visual controls unless geometry testing proves a user-facing
  toggle is necessary.

## Handover verification

Before starting implementation:

```bash
git status --short --branch
npm test
```

Before handing the sprint onward:

```bash
npm test
git diff --check
```

`npm test` runs the synthetic suite and the modality suite. The modality suite
skips unless the locally held, Git-ignored study set is present under
`testdata/`; a skip is not a pass for the study-set rows.

Update `CHANGELOG.md` with every implementation change and keep this handover
accurate if the geometry contract or scope changes.
