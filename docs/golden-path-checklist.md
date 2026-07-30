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

External study validation remains pending because no approved de-identified
study set was supplied in this workspace. Keep all source studies and
identifying screenshots outside the repository.

| Field | Manual run record |
| --- | --- |
| Date / operator | Pending |
| Browser / OS / GPU | Pending |
| De-identification review and fixture provenance | Pending |
| Orthogonal CT/MR study | Pending |
| Oblique or multi-slab MR study | Pending |
| Deviations / issue links | Pending |

- [ ] In auto layout and at least one fixed grid, click near all four image
  edges at 1× and 4×; confirm the marker is within one CSS pixel of the pointer
  and reference lines stop at anatomy rather than black letterbox bars.
- [ ] Repeat with physical scale off/on, neurological/radiological convention,
  and the acquired-view manual mirror control.
- [ ] On the oblique study, compare tilted MPR references and acquired
  localizers against the source workstation or known slice geometry, including
  an offset selected slice and a multi-slab transition.
- [ ] Drag the crosshair continuously and run cine while resizing the grid;
  confirm stable line weight, marker diameter, centre gap, and no visible
  overlay lag or stale localizer.
- [ ] Export PNG snapshots at 1× and after zoom/pan; confirm reference endpoints,
  colors, centre gap, and marker styling agree with the live views.
