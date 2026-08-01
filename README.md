# meridian

**A local-first DICOM imaging workstation for study review, MPR, 3D, and series management.**

![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)
![Single entry](https://img.shields.io/badge/build-single%20HTML%20entry-black)
![Offline](https://img.shields.io/badge/network-none-brightgreen)
![WebGL2](https://img.shields.io/badge/3D-WebGL2%20raycast-magenta)

> [!WARNING]
> **For research and education only — not a medical device.** Not cleared or
> certified for clinical or diagnostic use. See [Disclaimer](#disclaimer).

![Meridian — linked sagittal, coronal, and axial acquired series](docs/hero.png)

Open [index.html](index.html) to enter the Meridian workstation. Its routed
Overview, Viewer, and Series workspaces run as one portable offline app — plain
HTML with classic scripts, no build step and no bundler, so it opens straight
from `file://`. Keep `src/` and `lib/` next to `index.html`. Drop a study folder
to get linked axial / coronal / sagittal MPR views plus a WebGL2 raycast 3D
volume. No upload and no network — everything runs in the tab.

## Quick start

1. Clone or download this repo (keep `src/` and `lib/` next to `index.html`).
2. Open `index.html` in a modern browser (WebGL2 required for the 3D view).
3. From **Overview**, drop a DICOM study folder onto the window or use
   **Choose study folder** / **Select DICOM files**.

You bring your own DICOM data — none ships with the repo (see
[Test data](#test-data)).

## Compatibility

Meridian supports Chrome 113+, Edge 113+, Firefox 115 ESR+, and Safari 16.4+
on desktop when WebGL2 and IndexedDB are available. The automated regression
runs in Chrome; validate the target browser and graphics policy before a
release. Without WebGL2, 2D MPR remains available but the 3D workspace is
disabled. See [Browser and DICOM compatibility](docs/compatibility.md) for the
full browser matrix, import contract, known DICOM limits, and recovery behavior.
Use the [desktop golden-path checklist](docs/golden-path-checklist.md) with
de-identified studies for release sign-off.

If folder picking misbehaves over `file://`, serve it locally instead:

```bash
python3 -m http.server 8137 --bind 127.0.0.1
# then open http://127.0.0.1:8137/
```

## Features

- **Three routed workspaces** — a session overview, focused workstation-style
  viewer, and searchable series inventory.
  Direct links such as `#viewer` and `#series` restore the intended workspace.
- **Series manager** — filter by description, modality, or series number; inspect
  geometry and transfer syntax; launch any series directly into the viewer.
- **Resizable hanging protocols** — 1×2 through 1×4 and 2×1 through 4×1
  layouts have draggable dividers, so the clinically important plane can take
  more space. Double-click a divider or use **Reset equal** to restore sizing.
- **Primary acquired-series hanging** — the selected primary series now uses
  the long edge of the workspace while companion acquisitions remain visible in
  an aspect-aware strip; choosing a fixed grid keeps the conventional equal-tile view.
- **Two layouts** — *MPR + 3D* (linked crosshair through one series) and
  *Acquired series* (every series in its native plane, full resolution).
  Cells auto-pack by aspect ratio, or switch to fixed PACS-style grids (1×1–4×4).
- **Patient-space linking** — click any point in any series and every other
  series jumps to it, with true localizer lines (angled acquisitions show as
  tilted lines, like scanner scouts). Plane-colored reference lines and the
  centre target stay crisp and screen-sized while the anatomy is zoomed.
- **Honest reformats** — each view is tagged **ACQUIRED**, **REFORMAT**, or
  **RENDERED**, and shows its effective pixel size, so lower through-plane
  resolution is always visible. Oblique stacks get an angle badge.
- **Advanced volume rendering** — half-float MIP, depth MIP, composite,
  and surface rendering with HU-aware soft-tissue, bone, lung, vascular, and
  layered tissue/bone transfer functions. A live histogram, custom density
  band, adaptive refinement, crop box, oblique-aware clipping, filled MPR
  planes, patient-axis camera views, and a maximized Volume workspace remain
  linked to the source crosshair.
- **Cine and quantitative review** — loop the hovered acquired stack or MPR
  plane at 6–24 fps, and draw a slice-attached elliptical ROI for physical area,
  mean, and standard deviation. ROI results always come from source voxels, not
  rendered display pixels. Measurements and ROIs are saved locally in the
  browser per DICOM study and series, then restored when the same series is
  opened again.
- **Windowing with context** — every DICOM VOI LUT window is exposed by name;
  CT also adds Brain, Stroke, Subdural, Abdomen, Lung, and Bone presets.
- **Tools** — window/level (drag or presets), mm distance measure, probe
  readout, Gray / Inferno / Viridis / Turbo mapping, invert, L/R mirror, PNG snapshot.
- **Fast navigation** — `Ctrl/⌘ K` opens a command palette, `Alt+1–3` switches
  workspaces, and `F` gives the viewer a distraction-free canvas.

## Supported DICOM

- **Transfer syntaxes:** uncompressed (implicit/explicit VR LE, explicit VR BE),
  RLE Lossless, JPEG Lossless (P14 & SV1), JPEG-LS, JPEG 2000, and 8-bit JPEG
  baseline. Unsupported syntaxes are reported clearly.
- **Pixel formats:** 8/16-bit monochrome (signed/unsigned) and color (RGB,
  YBR_FULL / _422, planar or interleaved).
- **Multiframe:** classic and enhanced MR/CT with per-frame geometry.

## Controls

| Action | How |
|---|---|
| Move linked crosshair | click / drag on any slice (MPR layout) |
| Scroll slices | wheel, slider, or `↑`/`↓` (`PgUp`/`PgDn` = ±5) on hovered view |
| Window / level | shift-drag on any slice, or header presets |
| Probe | hover any slice — voxel position and value in the status bar |
| Measure distance (mm) | `M`, then drag; double-click a view to clear |
| Quantitative elliptical ROI | `R`, then drag; area, mean, and SD stay on its source slice |
| Clear saved annotations | trash button; removes this series’ saved rulers and ROIs |
| Cine playback | `Space` loops the hovered stack; set 6–24 fps in Display settings |
| Invert · Colormap · Mirror | `I` / header selectors / per-view ⇋ |
| Snapshot | save all four views as PNG |
| 3D orbit / pan / zoom | drag · `Shift`-drag · wheel/pinch or `+`/`−` |
| 3D presentation | render/transfer presets, filled slices, crop box, crosshair clip, patient-axis views |
| Maximize 3D | **Expand** in the 3D controls; **Restore** or `Esc` to return |

An **Info** button opens patient / study / series / slicing details (thickness,
claimed vs. measured spacing, obliquity, live slice position and angle).

## Validation

The browser regression has no npm dependencies. It requires Node.js 22 or
newer, Python 3, and a `google-chrome` executable. From a clean browser profile
it imports a generated eight-slice, de-identified CT fixture through the real
file chooser, verifies the Viewer workstation initializes, then renders a
synthetic calibrated CT through WebGL2, exercises advanced 3D controls and
oblique planes, verifies cancellable import/decode preserves the working study,
reinitializes the renderer, and forces a WebGL context loss/restoration cycle:

```bash
npm run test:browser
```

A second regression covers what a generated fixture cannot prove — compressed
transfer syntaxes against an uncompressed reference, color photometric
conversion, multiframe expansion, and invalid-input recovery. It needs real
DICOM objects under a Git-ignored `testdata/` directory and skips when they are
absent:

```bash
npm run test:modality
```

`npm test` runs both.

See [Advanced volume renderer](docs/volume-renderer.md) for the rendering
contract, fallback behavior, and remaining validation work.

## Contributing

Every change must update [CHANGELOG.md](CHANGELOG.md) under **Unreleased**.
This is enforced for pull requests. See [CONTRIBUTING.md](CONTRIBUTING.md) for
the required entry format, privacy rules, and validation expectations.

## Test data

No sample data ships with this repo. Bring your own study, or grab a public,
de-identified dataset:

- [The Cancer Imaging Archive (TCIA)](https://www.cancerimagingarchive.net/) — large CT/MR/PET collections
- [dclunie's samples](https://www.dclunie.com/images.html) — broad set of transfer syntaxes
- [Rubo Medical samples](https://www.rubomedical.com/dicom_files/) — small, easy first files
- [OsiriX DICOM library](https://www.osirix-viewer.com/resources/dicom-image-library/) — anatomical studies

## Disclaimer

Provided for **research and educational purposes only**. **Not a medical
device**; not cleared or certified by any regulatory body; must **not** be used
for clinical diagnosis, treatment, or any medical purpose. You are responsible
for complying with all applicable privacy laws (HIPAA / GDPR) when handling
DICOM data. Provided "as is", without warranty — see [LICENSE](LICENSE).

## License

[MIT](LICENSE) © Laurent Vandenaweele. Vendored libraries under `lib/` keep
their own licenses — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
