# Desktop golden-path checklist

Run this checklist on a clean checkout and a clean browser profile before a
desktop release. Use only de-identified data. Record the browser version,
operating system, GPU/WebGL renderer, fixture source, and any deviation from
the expected outcome.

The automated browser regression covers a generated eight-slice CT import and
the Advanced Volume lifecycle. This checklist adds the representative studies
and human-visible workflows that cannot be proven by that synthetic fixture.

## Study set

Keep the test set outside this repository and document its provenance and
de-identification review.

| Study type | Minimum coverage |
| --- | --- |
| CT | Axial stack with calibration, anisotropic spacing, and multiple VOI windows. |
| MR | Multiplanar or oblique stack; enhanced multiframe where available. |
| Compressed | One file for each claimed decoder family, including a deliberately unsupported syntax. |
| Color | RGB or YBR image object, including YBR_FULL_422 when available. |
| Large | A study near the documented decoded-memory and GPU-proxy limits. |
| Invalid | Non-DICOM files, DICOMDIR/SR, corrupt bytes, and an image with an unsupported encoding. |

## Workflow

- [ ] Import individual files and a folder; confirm the expected series count
  and that non-image objects do not create viewable series.
- [ ] Choose each representative series; confirm description, modality,
  orientation, dimensions, and warning/error states are honest.
- [ ] Inspect acquired images, linked MPR, oblique geometry, localizers, and
  3D where WebGL2 is present. Confirm the `ACQUIRED`, `REFORMAT`, and
  `RENDERED` provenance labels remain visible.
- [ ] Use window/level, presets, slice navigation, zoom, probe, and cine.
- [ ] Place a distance ruler and ROI; record displayed units and values against
  a known fixture measurement where one is available.
- [ ] Reload the same series in the same browser profile; confirm saved ruler
  and ROI restoration. Clear annotations and confirm the reset persists.
- [ ] Switch series and return; confirm cross-series localization and the prior
  series annotations remain associated with their correct series.
- [ ] Test invalid input after a successful load; confirm an actionable status
  message appears and the previous study can be returned to.
- [ ] Temporarily disable WebGL2 or use a non-WebGL2 environment; confirm 2D
  MPR remains usable and the 3D fallback is explicit.
- [ ] Trigger or simulate WebGL context loss where practical; confirm the
  renderer rebuilds after restoration and linked 2D views remain usable.

## Sign-off

Do not call the matrix passed until every supported browser/OS target has a
recorded result and known deviations are added to the release notes. The mobile
device matrix and Android lifecycle checks remain separate roadmap gates.

## Reference geometry hardening — 2026-07-29

Automated synthetic coverage is recorded by `npm run test:browser`: wide and
tall contained-image bounds, mirrored source/screen round trips, zoom-stable
overlay styling, analytical 25° oblique intersections, offset acquired planes,
per-slice multi-slab origins, near-parallel suppression, retained SVG node
identity, redraw coalescing, and live/snapshot style parity.

### Instrumented external-study run — 2026-07-30

A real, locally held five-series MR study was driven through the real file
input and the real application entrypoint, and every geometry claim below was
asserted numerically rather than judged by eye. The study, its file paths, and
any screenshot of it stay outside this repository.

| Field | Manual run record |
| --- | --- |
| Date / operator | 2026-07-30 / Laurent Vandenaweele |
| Browser / OS / GPU | Chrome 150.0.7871.186, Ubuntu 26.04 LTS (Linux 7.0.0-28), headless with SwiftShader software WebGL2 |
| De-identification review and fixture provenance | Locally held study, kept outside the repository and Git-ignored. Only geometry, counts, and outcomes were recorded; no names, identifiers, dates, descriptions, or screenshots. |
| Orthogonal CT/MR study | Covered by MR only — 3 single-slab series (17/17/25 slices, 0.46–1.18° tilt). No CT was available. |
| Oblique or multi-slab MR study | 37-slice, 4-slab MR; 4 distinct per-slice normals, 33.01° between the first and last slab, 265 mm origin shift. |
| Deviations / issue links | None. 25/25 assertions passed. Coverage limits recorded below. |

Measured results:

- Pointer-to-marker agreement: worst error 2.3e-13 CSS px across all four image
  edges in all three MPR views, at 1× and at 4× with pan.
- Reference-line termination: every endpoint on the image boundary, zero
  overshoot into letterbox bars.
- Physical scale on/off and neurological/radiological convention: agreement
  held; the convention flipped exactly the two L/R views.
- Oblique MPR reference lines: worst plane-equation residual 0 mm over 6 lines.
- Acquired localizers: worst residual 2.9e-14 mm over 10 localizer lines
  against the exact other selected slice plane; 3.6e-14 mm after deliberately
  offsetting a selected slice by a third of its stack.
- Cine plus grid resize with 15 same-frame invalidations: 1 overlay render,
  retained SVG node identity, constant line weight/marker radius/centre gap,
  and a 3.1e-14 mm residual after the slice advanced (no stale localizer).
- Snapshot at 1× and after 3.5× zoom with pan: 0 mm offset from the live
  reference geometry; marker radii [4.6, 3.25, 0.9] and line weights including
  1.35/3.5 matched the live style contract.
- No WebGL errors after the full pass.

- [x] In auto layout and at least one fixed grid, click near all four image
  edges at 1× and 4×; confirm the marker is within one CSS pixel of the pointer
  and reference lines stop at anatomy rather than black letterbox bars.
- [x] Repeat with physical scale off/on, neurological/radiological convention,
  and the acquired-view manual mirror control.
- [x] On the oblique study, compare tilted MPR references and acquired
  localizers against the source workstation or known slice geometry, including
  an offset selected slice and a multi-slab transition.
- [x] Drag the crosshair continuously and run cine while resizing the grid;
  confirm stable line weight, marker diameter, centre gap, and no visible
  overlay lag or stale localizer.
- [x] Export PNG snapshots at 1× and after zoom/pan; confirm reference endpoints,
  colors, centre gap, and marker styling agree with the live views.

#### What this run does not cover

This closes the reference-geometry gate only. It is not a full release sign-off,
and the following remain open:

- **Modality breadth.** The study set is MR only. CT, compressed transfer
  syntaxes, color objects, a near-limit large study, and invalid input are still
  untested against real data, so the study-set table above is unsatisfied.
- **Near-parallel suppression.** All 12 real cell pairs were non-parallel, so
  the suppression path was exercised only by the synthetic regression.
- **Human visual judgement.** Assertions were numeric. Perceived line weight,
  contrast, and marker legibility on a real display were not judged, and the
  final visual tuning in work package 6 is untouched.
- **Real GPU.** SwiftShader software WebGL2 was used, not a hardware driver, so
  the compatibility matrix's per-GPU rows remain unrecorded.

## Modality breadth — 2026-08-01

`npm run test:modality` (`tests/modality-breadth.browser-test.js`) drives real
DICOM objects through the real file input and the real application entrypoint,
and asserts decoded pixel values rather than judging output by eye. The study
set is held locally, is Git-ignored, and is never committed; the suite skips
with an explicit message on a checkout that does not have it.

| Field | Run record |
| --- | --- |
| Date / operator | 2026-08-01 / Laurent Vandenaweele |
| Browser / OS / GPU | Chrome headless, Ubuntu 26.04 LTS (Linux 7.0.0-28), SwiftShader software WebGL2 |
| Fixture provenance | Locally held, de-identification-reviewed objects outside the repository. Only dimensions, checksums, counts, and outcomes are recorded. |
| Deviations | None. |

Measured results:

- **Compressed.** One 17-slice series re-encoded as JPEG Lossless SV1
  (1.2.840.10008.1.2.4.70), JPEG-LS lossless (…4.80), JPEG 2000 lossless
  (…4.90), and RLE lossless (…1.2.5). All four decode bit-identically to the
  uncompressed reference: same 608x800x17 dimensions, same value range, and an
  identical FNV-1a checksum over the whole decoded volume. Each series also
  reports its actual transfer syntax rather than the reference's.
- **Color.** An 8-frame RGB object and a YBR_FULL_422 still both produce an
  opaque RGBA volume alongside the luminance volume, retain real chroma
  (10.7% of pixels are non-grey, so neither is being decoded as if it were
  monochrome), and disable ROI statistics.
- **Multiframe.** A single multiframe object expands to its 17 frames as one
  series with derived 4.4 mm through-plane spacing, not a one-slice volume.
- **Invalid input, applied over an already loaded study.** A non-DICOM text
  file, a truncated object, an object with scrambled bytes, an object relabelled
  to an unsupported transfer syntax, and the DICOMDIR record are each refused
  with an actionable status message. In all five cases the load job is released,
  the active volume, series inventory, and viewer route are untouched, and the
  unsupported-syntax refusal names the transfer syntax specifically.
- **Preflight.** The five lossless re-encodings imported together as separate
  series estimate 282.6 MB against a 1536 MB device limit (78.9 MB decoded
  voxels, 157.7 MB rendering proxies). The same real series geometry is refused
  before decoding when the input size is raised to the limit.
- No WebGL errors after the pass.

- [x] Compressed: one file per claimed decoder family, asserted against the
  uncompressed original.
- [x] Color: RGB and YBR_FULL_422 image objects.
- [x] Invalid: non-DICOM, DICOMDIR, corrupt bytes, truncated, and unsupported
  encoding.

### What this run does not cover

- **CT.** The locally held set is MR only. The study-set table's CT row —
  axial stack with calibration, anisotropic spacing, and multiple VOI windows —
  is still unsatisfied, so Hounsfield calibration and VOI presets remain proven
  only by the synthetic fixture.
- **Large.** No real study near the documented decoded-memory or GPU-proxy
  limit was available. The refusal path was exercised by raising the input size
  against real series geometry, not by importing a genuinely large study.
- **Deliberately unsupported syntax as authored.** The unsupported-syntax case
  is a locally relabelled object, not an object actually encoded in an
  unsupported syntax; it proves the refusal, not the decoder's behavior on real
  such data.
- **Real GPU and human visual judgement.** Unchanged from the reference-geometry
  run above: software WebGL2, numeric assertions only.
