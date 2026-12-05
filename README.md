<div align="center">

<h1>Meridian</h1>

<p><strong>A local-first DICOM workstation for study review, MPR, and 3D volume rendering — for medical scans and industrial CT alike</strong></p>

<p>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-3b82f6?style=flat-square"></a>
  <a href="#architecture"><img alt="No build step" src="https://img.shields.io/badge/runtime-no%20build-64748b?style=flat-square"></a>
  <a href="#at-a-glance"><img alt="Runs offline" src="https://img.shields.io/badge/network-none-22c55e?style=flat-square"></a>
  <a href="#advanced-volume-rendering"><img alt="WebGL2 volume rendering" src="https://img.shields.io/badge/3D-WebGL2-a855f7?style=flat-square"></a>
  <a href="#compatibility"><img alt="Desktop browser support" src="https://img.shields.io/badge/platform-desktop%20browser-0ea5e9?style=flat-square"></a>
</p>

<p>
  <a href="#quick-start">Quick start</a> ·
  <a href="#capabilities">Capabilities</a> ·
  <a href="#dicom-support">DICOM support</a> ·
  <a href="#validation">Validation</a> ·
  <a href="#contributing">Contributing</a>
</p>

</div>

> [!WARNING]
> **For research and education only --- not a medical device.** Meridian is not
> cleared or certified for clinical or diagnostic use. See the
> [full disclaimer](#disclaimer).

![Meridian showing linked sagittal, coronal, and axial acquired series](docs/hero.png)

<p align="center"><em>Linked acquired series with patient-space localizers, oblique geometry, and full-resolution source images.</em></p>

Meridian turns a browser tab into a private imaging workspace. Open a DICOM
study—or an industrial CT volume as DICONDE, a TIFF stack, a raw file, or
MetaImage—to inspect acquired series, linked multiplanar reformats, and a WebGL2
raycast volume, without uploading data, running a backend, or building the
project first.

## At a glance

| Local by design | Geometry you can inspect | Powerful, portable runtime |
| --- | --- | --- |
| Study files remain on-device and annotations stay browser-local. Meridian makes no network requests. | Views identify acquired, reformatted, and rendered data; pixel spacing, obliquity, shear, and uneven slice gaps remain visible. | An HTML entry page plus classic scripts in `src/` and vendored libraries in `lib/` open straight from `file://`—no install or build. |

## Quick start

1. Clone or download the repository, keeping `index.html`, `src/`, and `lib/`
   together.
2. Open [`index.html`](index.html) in a modern desktop browser.
3. From **Overview**, drop a DICOM study folder onto the window or choose
   **Open study**.

TIFF stacks, raw volumes, and MetaImage files open the same way; Meridian asks
you to confirm the voxel size before importing them.

That is the entire setup. No DICOM files at hand? Choose **Load demo study** to
generate a small synthetic CT phantom in the browser and import it through the
normal pipeline. It is labelled synthetic throughout and is not patient data.
No real patient data is included in this repository.

If browser folder access is restricted over `file://`, serve the same files
locally:

```bash
python3 -m http.server 8137 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8137/>.

## Capabilities

### Review workspace

- **Overview, Viewer, and Series workspaces** with deep links, search, a command
  palette, and distraction-free viewing.
- **Acquired-series and MPR + 3D layouts** with aspect-aware packing, fixed
  PACS-style grids, linked zoom, matched physical scale, and draggable dividers.
- **Patient-space linking** that moves every series to the same anatomical point
  and draws true localizer lines for orthogonal, offset, and oblique acquisitions.
- **Honest image provenance** through persistent **ACQUIRED**, **REFORMAT**, and
  **RENDERED** labels, effective pixel size, and angle badges.

### Imaging and measurement

- DICOM VOI windows plus CT Brain, Stroke, Subdural, Abdomen, Lung, and Bone
  presets.
- Window/level, probe readout, Gray/Inferno/Viridis/Turbo maps, inversion,
  L/R convention control, mirror, cine playback, and PNG snapshots.
- Physical distance rulers and slice-attached elliptical ROIs reporting area,
  mean, and standard deviation from source voxels—not display pixels.
- Browser-local, per-series annotation persistence with portable JSON export and
  same-series import validation.

### Advanced volume rendering

- Half-float MIP, depth MIP, composite, and surface rendering.
- Soft-tissue, bone, lung, vascular, and layered tissue/bone transfer functions.
- Live density histogram, custom density band, adaptive refinement, crop box,
  oblique-aware clipping, filled MPR planes, and patient-axis camera views.
- Explicit WebGL2 fallback and context-loss recovery; 2D MPR remains available
  when 3D rendering is unavailable.

### Industrial and non-DICOM volumes

- **DICONDE / industrial CT** opens like any DICOM series. Full-range unsigned
  16-bit data (0–65,535) is kept exact, and a CT whose Rescale Type is not `HU`
  gets neutral windows and transfer functions instead of Hounsfield presets.
- **TIFF stacks** (one multi-page file or a folder of single pages, including
  BigTIFF; uncompressed, LZW, Deflate, or PackBits; 8/16/32-bit integer or
  float), **raw volumes** (`.raw`/`.vol`, with or without a header), and
  **MetaImage** (`.mhd` + data file, or `.mha`, optionally compressed).
- A confirmation dialog shows the voxel size read from the file—ImageJ spacing,
  MetaImage `ElementSpacing`—or asks for it, and infers a raw file's dimensions,
  sample type, and header size from names like `part_512x512x300_uint16.raw`.
- 8/16-bit data is imported exactly. 32-bit integer and float data is mapped to
  16 bits with the rescale carrying the true values; when that loses precision
  the quantization step is shown in the series name.

### Reformats and geometry checks

- Single-axis oblique MPR with a rotate handle; planes stay true in millimetre
  space.
- Semi-automatic spine centerline and straightened curved planar reformat with
  linked sagittal, coronal, and axial tabs.
- Tilted-gantry (sheared) stacks, non-uniform slice spacing, duplicate slice
  positions, and multi-slab series are detected and badged rather than silently
  resampled; interleaved multi-echo series are split into one series per echo.

## DICOM support

| Area | Supported coverage |
| --- | --- |
| Transfer syntaxes | Implicit/explicit VR little endian, explicit VR big endian, RLE Lossless, JPEG Lossless P14 and SV1, JPEG-LS, JPEG 2000, and 8-bit JPEG baseline |
| Pixel data | 8/16-bit signed or unsigned monochrome; RGB and YBR_FULL/_422 color; planar or interleaved samples |
| Frame models | Classic single-frame stacks and enhanced MR/CT multiframe objects with per-frame geometry |
| Geometry | Orthogonal and oblique stacks, multiple angled slabs, physical spacing, and patient-space cross-series localization |
| DICONDE | Industrial CT/DR objects using the same transfer syntaxes and pixel encodings; full-range unsigned 16-bit; non-HU Rescale Type respected |
| Other volumes | TIFF/BigTIFF stacks, raw `.raw`/`.vol`, MetaImage `.mhd`/`.mha` — imported as an unrotated grid with the voxel size you confirm |

Unsupported transfer syntaxes and invalid image objects are reported explicitly.
For the exact import contract, known limits, and browser matrix, see
[Browser and DICOM compatibility](docs/compatibility.md).

## Controls

| Action | Control |
| --- | --- |
| Move the linked crosshair | Click or drag on a slice in MPR layout |
| Navigate slices | Wheel, slider, `↑`/`↓`, or `PgUp`/`PgDn` for ±5 |
| Window / level | `Shift`-drag or choose a header preset |
| Zoom / pan | `Ctrl`/`⌘`-wheel or pinch · middle/`Alt`-drag |
| Probe source values | Hover a slice |
| Measure distance | Press `M`, then drag |
| Draw a quantitative ROI | Press `R`, then drag |
| Play cine | Hover a stack and press `Space` |
| Invert grayscale | Press `I` |
| Open the command palette | `Ctrl`/`⌘ K` |
| Switch workspaces | `Alt+1` through `Alt+3` |
| Enter distraction-free viewing | Press `F` |
| Orbit / pan / zoom 3D | Drag · `Shift`-drag · wheel/pinch or `+`/`−` |

The in-app **?** panel contains the complete mouse, touch, and keyboard reference.

## Architecture

Meridian is a small multi-file web app with no application server, runtime
package installation, bundler, or build step. The checkout *is* the deployable
artifact.

```text
index.html   Entry page: markup, styles, shared state, and script load order
src/         Ingestion, TIFF/raw/MetaImage import, windowing, MPR, oblique and CPR
             reformats, study layout, tools, annotations, demo study, and the
             WebGL2 raycaster
lib/         Vendored dicomParser, Three.js, and JPEG / JPEG-LS / JPEG 2000 decoders
tests/       Dependency-free headless-Chrome regressions through the real entry page
docs/        Architecture, compatibility, renderer contract, reviews, and checklists
```

The files in `src/` are classic scripts sharing one global scope rather than ES
modules, because browsers block modules over `file://`. Their load order in
`index.html` is therefore significant. See [Architecture](docs/architecture.md)
for the per-file responsibilities, load order, and data flow.

## Compatibility

The supported desktop baseline is Chrome 113+, Edge 113+, Firefox 115 ESR+, and
Safari 16.4+. WebGL2 is required for the 3D workspace; IndexedDB is required for
local annotation persistence. The automated regression runs in Chrome, so other
target browsers and graphics policies should be validated before release.

Use the [desktop golden-path checklist](docs/golden-path-checklist.md) with
de-identified studies for release sign-off.

## Validation

The regression harness uses the real application entry point and file input from
a clean Chrome profile. It requires Node.js 22+, Python 3, and a
`google-chrome` executable, but no npm dependencies.

| Command | What it proves |
| --- | --- |
| `npm run test:browser` | Generated synthetic CT import, cancellable decoding, viewer initialization, reference geometry, windowing, annotations, WebGL2 rendering, advanced controls, and context recovery |
| `npm run test:geometry` | Tilted-gantry shear detection, non-uniform and missing-slice spacing warnings, and multi-echo splitting, each paired with a control that must not trip |
| `npm run test:modality` | Lossless decoder parity, RGB/YBR conversion, multiframe expansion, memory preflight, and invalid-input recovery using locally held real DICOM fixtures |
| `npm run test:onboarding` | **Load demo study** from both empty states, the slicing gap-range row, and the per-cell shear badge |
| `npm run test:import` | DICONDE-style full-range unsigned CT and Rescale Type handling, plus TIFF (LZW, Deflate, PackBits, predictor, BigTIFF), raw, and MetaImage import through the real dialog |
| `npm test` | Runs all five suites in sequence |

The modality suite expects de-identification-reviewed objects under the
Git-ignored `testdata/` directory and reports a skip when they are absent. A skip
is not a decoder-coverage pass.

See the [Advanced volume renderer](docs/volume-renderer.md) for the rendering
contract, fallbacks, and remaining validation work.

## Documentation

| Document | Contents |
| --- | --- |
| [Architecture](docs/architecture.md) | Repository layout, script load order, per-file responsibilities, and data flow |
| [Browser and DICOM compatibility](docs/compatibility.md) | Supported browsers, import contract, and known limits |
| [Advanced volume renderer](docs/volume-renderer.md) | Raycaster pipeline, capacity, lifecycle, and its regression |
| [Math review, 2026-08-22](docs/math-review-2026-08-22.md) | Geometry, windowing, CPR, and raycaster review with ranked findings |
| [Desktop golden-path checklist](docs/golden-path-checklist.md) | Release sign-off matrix and recorded runs |
| [Roadmap](ROADMAP.md) | Release gates and the Android milestone |
| [Changelog](CHANGELOG.md) | Every change, under **Unreleased** until a release is cut |

The sprint and session handovers in `docs/` are dated snapshots. Some of their
`index.html` function references predate the split into `src/`.

## Test data

No patient data ships with Meridian. For public, de-identified fixtures, start
with:

- [The Cancer Imaging Archive](https://www.cancerimagingarchive.net/) — large
  CT, MR, and PET collections.
- [dclunie's medical image samples](https://www.dclunie.com/images.html) — broad
  transfer-syntax coverage.
- [Rubo Medical DICOM samples](https://www.rubomedical.com/dicom_files/) — small
  files for a quick first import.
- [OsiriX DICOM sample library](https://www.osirix-viewer.com/resources/dicom-image-library/)
  — varied anatomical studies.

Always verify provenance and de-identification before opening or sharing a
dataset.

## Contributing

Contributions are welcome. Every change must update [CHANGELOG.md](CHANGELOG.md)
under **Unreleased**; this is enforced for pull requests. Read
[CONTRIBUTING.md](CONTRIBUTING.md) for privacy rules, validation expectations,
and the required entry format.

## Disclaimer

Meridian is provided for **research and educational purposes only**. It is
**not a medical device**, is not cleared or certified by any regulatory body,
and must not be used for clinical diagnosis, treatment, or any medical purpose.
You are responsible for compliance with applicable privacy laws, including
HIPAA and GDPR. The software is provided “as is,” without warranty.

## License

[MIT](LICENSE) © Laurent Vandenaweele. Vendored libraries retain their own
licenses; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
