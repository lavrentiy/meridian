# Browser and DICOM compatibility

Meridian is a desktop-browser workstation for research and education. It is not
a medical device and its output must not be used for diagnosis or treatment.

## Supported desktop baseline

The supported baseline is a current, unmodified release of one of these desktop
browsers. WebGL2 must be enabled and available to the page.

| Browser | Minimum version | Expected behavior |
| --- | ---: | --- |
| Google Chrome | 113 | Full import, 2D MPR, and WebGL2 volume workspace. Automated regression runs in Chrome. |
| Microsoft Edge | 113 | Same Chromium/WebGL2 expectations as Chrome; validate locally before a release. |
| Mozilla Firefox | 115 ESR | 2D MPR and WebGL2 volume workspace; validate file/folder picking locally before a release. |
| Safari on macOS | 16.4 | 2D MPR and WebGL2 volume workspace; folder selection and compressed-study behavior require local validation. |

Private/incognito windows and browsers with IndexedDB disabled can view studies,
but local annotation restore is unavailable. Hardware acceleration or enterprise
graphics policy can disable WebGL2; in that case Meridian leaves 2D MPR active
and marks the 3D view unavailable. Mobile browsers and Android packaging remain
roadmap work, not part of this desktop support baseline.

Annotation JSON is bound to the DICOM Study Instance UID and Series Instance UID
from which it was exported. Import rejects a different series, unsupported schema
versions, unexpected fields, and coordinates outside the active volume. Meridian
also leaves IndexedDB untouched when storage cannot be opened; use JSON export for
a portable backup before clearing browser data.

## Import contract

Meridian accepts individual DICOM image files, browser-selected folders, and
dragged files/folders where the browser exposes them as `File` objects. Files
stay in the browser tab; the application does not upload them. Folder recursion
uses the Chromium drag-and-drop entry API, so individual-file selection is the
portable fallback when a browser does not expose a dropped folder's contents.

The importer silently skips ordinary non-DICOM files, DICOMDIR records, and
DICOM objects with no Pixel Data. TIFF, raw, and MetaImage files are never
parsed as DICOM; they are imported only when the selection holds no DICOM
image (see above). If no image object remains, it reports the
unreadable and no-pixel counts. A parse, decode, geometry, or size error is
shown in the import status; when a study is already open, that working study is
kept available behind the import panel. Parsing and per-frame decoding expose a
cancel action; cancellation or a newer selection prevents the staged study from
replacing the active one.

## Industrial and non-DICOM volumes

DICONDE objects are DICOM files and use the same import path and the same
supported transfer syntaxes and pixel encodings. Meridian does not look for
DICONDE-specific attributes; it handles what such data actually differs in:

- Unsigned 16-bit pixel data using the full 0–65,535 range is re-centred into
  the signed volume with the shift folded into the rescale intercept, so every
  displayed, probed, and measured value equals the source value.
- A CT object whose Rescale Type (0028,1054) is present and not `HU` is treated
  as uncalibrated: no HU window presets, HU transfer functions, or HU units.
  A CT object without Rescale Type is treated as Hounsfield, as before.
- Patient fields are shown as stored; DICONDE keeps component information in
  those same tags.

When a selection contains no DICOM image, these formats are imported instead:

| Format | Supported |
| --- | --- |
| TIFF | Classic and BigTIFF, either byte order; one multi-page file or several files sorted by name; single-channel 8/16/32-bit integer or 32/64-bit float; uncompressed, LZW, Deflate, or PackBits; horizontal predictor; strips or tiles (tiled layouts are implemented but not yet covered by the regression). Reduced-resolution subfiles are skipped. |
| Raw | `.raw` / `.vol`, any of the above sample types, either byte order, optional leading header. Dimensions, type, and header size are guessed from names such as `part_512x512x300_uint16.raw` and the file size, and must be confirmed. |
| MetaImage | `.mhd` with one data file selected alongside it, or `.mha`; 3D, single channel; `CompressedData` (zlib) supported. |

Every import shows a dialog to confirm the voxel size. It is prefilled from
ImageJ TIFF metadata (`unit=` / `spacing=` with X/Y resolution) or MetaImage
`ElementSpacing` when present; TIFF X/Y resolution alone is used only when its
unit is centimetres. Imported volumes become one series with Modality `OT` and
Rescale Type `US`, laid out as an unrotated grid at the origin. Plane labels
(AXIAL/CORONAL/SAGITTAL) then just name the volume's Z/Y/X axes, and MetaImage
`Offset` and orientation are ignored. 8- and 16-bit samples are exact. 32-bit
integer and float samples are mapped linearly onto 16 bits, which is exact when
the data spans at most 65,536 integer values; otherwise the quantization step is
appended to the series description.

| Input | Expected behavior |
| --- | --- |
| RGB / multi-channel TIFF, floating-point predictor, JPEG-in-TIFF | Rejected with the reason. |
| MetaImage with `LIST` or pattern `ElementDataFile`, or not 3D | Rejected. |
| `.mhd` selected without its data file | Rejected, naming the file to add. |
| Raw layout larger than the file | The dialog refuses it and stays open. |
| 32-bit integer DICOM pixel data | Rejected; only 8- and 16-bit DICOM pixel data is decoded. |
| Volume too large | Refused before decoding with the same memory limits as DICOM. Conversion temporarily holds the source samples and the generated DICOM, so the practical size limit is lower than for an equivalent DICOM series. |

## Supported image objects

- Transfer syntaxes: uncompressed implicit/explicit VR little-endian, explicit
  VR big-endian, RLE Lossless, JPEG Lossless (Process 14 and SV1), JPEG-LS,
  JPEG 2000, and 8-bit JPEG baseline.
- Pixel data: 8- and 16-bit signed or unsigned monochrome; interleaved or
  planar RGB; YBR_FULL and uncompressed YBR_FULL_422.
- Geometry: classic single-frame stacks and enhanced MR/CT multiframe objects
  with usable shared or per-frame geometry and rescale fields.

## Known limits and expected behavior

| Input or condition | Expected behavior |
| --- | --- |
| JPEG Extended / 12-bit lossy JPEG | Rejected as unsupported. |
| Other transfer syntaxes | Rejected with the transfer syntax and supported list. |
| Multiframe encapsulated data without a basic offset table or one fragment per frame | Rejected as unsupported; frames cannot be located safely. |
| Palette-color, CMYK, float pixel data, SEG, RTSTRUCT, SR, waveform, PDF, or DICOMDIR | Not rendered as an image series. No-pixel objects are skipped; unsupported pixel encodings can fail during decode. |
| Mixed rows or columns within one selected series | Rejected; Meridian does not resample irregular source frames on import. |
| Multiple orientations in one series | Loaded as angle-tagged slabs; cross-series linking uses each slice geometry. Reformats across slab boundaries are approximate and must not be treated as a rigid acquisition. |
| Large selected study | Before decoding, Meridian estimates retained source files, decoded CPU voxels for every selected series, and CPU/GPU rendering-proxy copies. It rejects an estimate above 768 MB on devices reporting 4 GB memory or less, or 1.5 GB otherwise. Select fewer series or a smaller study; an already open study remains available. This is conservative preflight, not a guarantee that browser or GPU memory is available. |
| Import or series decode cancelled | Work stops between file reads or decoded frames. The staged selection is discarded and the previously active study/series remains available. An individual codec call cannot be interrupted mid-frame. |
| GPU texture size or 64/128 MB 3D proxy budget exceeded | The 3D view uses a uniformly downsampled rendering proxy and reports its dimensions. Source MPR, probes, measurements, and ROI statistics remain on decoded source voxels. |
| WebGL2 unavailable or context lost | The 3D panel reports the condition while 2D MPR stays available; a restored context rebuilds the active volume renderer. |

The importer does not currently provide progressive companion-series rendering,
inactive-series eviction, Android content-URI handling, or durable study reload.
Those are explicit roadmap items.
