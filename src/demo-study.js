"use strict";
/* ============================================================
   Demo study — synthetic phantom, through the REAL import path
   ============================================================
   "Load demo study" answers the first-30-seconds problem: someone who
   opens Meridian with no DICOM files at hand hits a dead end at the
   empty state. This file builds a small synthetic CT phantom entirely
   in-browser, writes it out as real explicit-VR-little-endian DICOM
   Part 10 files (actual `File` objects), and hands them to the SAME
   loadFiles() entry point a folder picked from disk goes through.
   Nothing is bypassed: parsing, series grouping, geometry detection,
   decoding and rendering are all exercised for real. There is no
   shortcut that injects a volume directly.

   PHANTOM CONTENTS — all synthetic, no patient data:
     - a torso-ish soft-tissue ellipsoid
     - two lung-shaped air cavities
     - a segmented spine (alternating vertebral-body / disc density)
       along the posterior midline
     - four rib-like bone spheres, bilateral
     - open air surrounding the body and inside the lungs
   Two series share one StudyInstanceUID: an AXIAL stack and a
   SAGITTAL stack, so the acquired-series grid, localizer lines and
   cross-series linking have something real to demonstrate.

   GEOMETRIC HONESTY: both stacks carry one constant
   ImageOrientationPatient and ImagePositionPatient advancing evenly
   along the normal by exactly the declared spacing — a rigid grid,
   not a tilted-gantry or gapped one. This fixture must NEVER trip the
   SHEARED STACK or ≠ SPACING warnings (docs/math-review-2026-08-22.md
   A1/A2); doing so would mean the "demo" is lying about what a clean
   acquisition looks like.
   ============================================================ */

/* ---- minimal explicit-VR little-endian DICOM writer (Uint8Array/DataView) ----
   Mirrors tests/gantry-tilt.browser-test.js's Node-side `explicit(tag,vr,value)`
   writer, rewritten over Uint8Array/DataView for in-page (browser) use — no
   Buffer, no Node APIs. */
const DEMO_LONG_VR = new Set(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UN", "UR", "UT"]);
function demoConcat(chunks){
  let total = 0; for (const c of chunks) total += c.length;
  const out = new Uint8Array(total);
  let o = 0; for (const c of chunks){ out.set(c, o); o += c.length; }
  return out;
}
/* DICOM's default character repertoire is 7-bit ASCII, and these datasets
   declare no SpecificCharacterSet. Masking a non-ASCII code point to one byte
   would emit a control character (U+2014 "—" becomes 0x14), which is what the
   viewer would then display, so anything outside the repertoire is folded to
   "?" and callers are expected to stick to ASCII punctuation. */
function demoAscii(str){
  const u = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++){
    const c = str.charCodeAt(i);
    u[i] = c >= 0x20 && c <= 0x7e ? c : 0x3f;
  }
  return u;
}
function demoEven(value, padChar){
  let b = demoAscii(String(value));
  if (b.length % 2){
    const p = new Uint8Array(b.length + 1);
    p.set(b); p[b.length] = padChar.charCodeAt(0);
    b = p;
  }
  return b;
}
function demoExplicit(tag, vr, value){
  const bytes = value instanceof Uint8Array ? value : demoEven(value, vr === "UI" ? "\0" : " ");
  const long = DEMO_LONG_VR.has(vr);
  const head = new Uint8Array(long ? 12 : 8);
  const dv = new DataView(head.buffer);
  dv.setUint16(0, tag >>> 16, true);
  dv.setUint16(2, tag & 0xffff, true);
  head[4] = vr.charCodeAt(0); head[5] = vr.charCodeAt(1);
  if (long) dv.setUint32(8, bytes.length, true);
  else dv.setUint16(6, bytes.length, true);
  return demoConcat([head, bytes]);
}
function demoUS(tag, value){
  const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, value, true);
  return demoExplicit(tag, "US", b);
}
function demoUL(tag, value){
  const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, value, true);
  return demoExplicit(tag, "UL", b);
}

let demoUidSeq = 0;
// Deliberately not a real registered UID root — this study never leaves the
// browser tab, so all it needs to be is unique within one demo generation.
const DEMO_UID_ROOT = "9.9.9";
const demoUID = tag => `${DEMO_UID_ROOT}.${Date.now()}.${++demoUidSeq}.${tag}`;

const CT_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.2"; // CT Image Storage (standard, not identifying)
const DEMO_STUDY_DESC = "Meridian demo study - synthetic phantom, not patient data";

/* ---- phantom density field (Hounsfield units) — deterministic, procedural ---- */
const HU_AIR = -1000, HU_TISSUE = 45, HU_LUNG = -780, HU_DISC = 180, HU_BONE = 650, HU_RIB = 850;
function demoHuAt(x, y, z){
  // torso-ish ellipsoid of soft tissue
  const torso = (x/90)**2 + (y/62)**2 + (z/95)**2;
  if (torso > 1) return HU_AIR;
  let hu = HU_TISSUE;
  // two lung-shaped air cavities
  const lungL = ((x-38)/24)**2 + (y/34)**2 + (z/68)**2;
  const lungR = ((x+38)/24)**2 + (y/34)**2 + (z/68)**2;
  if (lungL <= 1 || lungR <= 1) hu = HU_LUNG;
  // posterior-midline spine: alternating vertebral body / disc density
  const spineR = Math.hypot(x, y-42);
  if (spineR <= 11){
    const band = ((z % 24) + 24) % 24;
    hu = band < 14 ? HU_BONE : HU_DISC;
  }
  // four bilateral rib-like bone spheres
  const ribs = [[62,14,26],[-62,14,26],[60,16,-18],[-60,16,-18]];
  for (const [rx,ry,rz] of ribs) if (Math.hypot(x-rx, y-ry, z-rz) <= 9) hu = HU_RIB;
  return hu;
}
const HU_STORED_OFFSET = 1000; // unsigned pixel = HU + 1000 → RescaleIntercept -1000, RescaleSlope 1

/* One slice's dataset + pixel bytes. `sample(i,j)` returns the HU value at
   image column i, row j; geometry (iop/ipp/spacing) is supplied by the caller
   so this function stays orientation-agnostic. */
function demoBuildSliceFile({ studyUID, seriesUID, seriesDesc, num, k, rows, cols, sy, sx, iop, ipp, thickness, spacing, sample, name }){
  const pixels = new Uint16Array(rows*cols);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++)
    pixels[j*cols+i] = Math.max(0, Math.min(4095, sample(i, j) + HU_STORED_OFFSET));
  const pixelBytes = new Uint8Array(pixels.buffer);
  const sopUID = demoUID(`${num}.${k+1}`);
  const dataset = demoConcat([
    demoExplicit(0x00080016, "UI", CT_SOP_CLASS),
    demoExplicit(0x00080018, "UI", sopUID),
    demoExplicit(0x00080020, "DA", "20260101"),
    demoExplicit(0x00080060, "CS", "CT"),
    demoExplicit(0x0008103e, "LO", seriesDesc),
    demoExplicit(0x00081030, "LO", DEMO_STUDY_DESC),
    demoExplicit(0x00100010, "PN", "PHANTOM^SYNTHETIC"),
    demoExplicit(0x00100020, "LO", "MERIDIAN-DEMO"),
    demoExplicit(0x00100040, "CS", "O"),
    demoExplicit(0x00180015, "CS", "CHEST"),
    demoExplicit(0x00180050, "DS", thickness.toFixed(3)),
    demoExplicit(0x00180088, "DS", spacing.toFixed(3)),
    demoExplicit(0x0020000d, "UI", studyUID),
    demoExplicit(0x0020000e, "UI", seriesUID),
    demoExplicit(0x00200011, "IS", String(num)),
    demoExplicit(0x00200013, "IS", String(k+1)),
    demoExplicit(0x00200032, "DS", ipp.map(v => v.toFixed(3)).join("\\")),
    demoExplicit(0x00200037, "DS", iop.map(v => v.toFixed(3)).join("\\")),
    demoUS(0x00280002, 1), demoExplicit(0x00280004, "CS", "MONOCHROME2"),
    demoUS(0x00280010, rows), demoUS(0x00280011, cols),
    demoExplicit(0x00280030, "DS", `${sy}\\${sx}`),
    demoUS(0x00280100, 16), demoUS(0x00280101, 16), demoUS(0x00280102, 15), demoUS(0x00280103, 0),
    demoExplicit(0x00281050, "DS", "40"), demoExplicit(0x00281051, "DS", "400"),
    demoExplicit(0x00281052, "DS", "-1000"), demoExplicit(0x00281053, "DS", "1"),
    demoExplicit(0x00281054, "LO", "HU"), demoExplicit(0x00281055, "LO", "SOFT TISSUE"),
    demoExplicit(0x7fe00010, "OW", pixelBytes)
  ]);
  const metaBody = demoConcat([
    demoExplicit(0x00020001, "OB", new Uint8Array([0,1])),
    demoExplicit(0x00020002, "UI", CT_SOP_CLASS),
    demoExplicit(0x00020003, "UI", sopUID),
    demoExplicit(0x00020010, "UI", "1.2.840.10008.1.2.1"),
    demoExplicit(0x00020012, "UI", demoUID("impl"))
  ]);
  const meta = demoConcat([demoUL(0x00020000, metaBody.length), metaBody]);
  const bytes = demoConcat([new Uint8Array(128), demoAscii("DICM"), meta, dataset]);
  return new File([bytes], name, { type: "application/dicom" });
}

/* AXIAL stack: rowD=+X, colD=+Y, normal=+Z. 96×96×80 voxels. */
function demoAxialSeries(studyUID){
  const seriesUID = demoUID("axial-series");
  const rows = 96, cols = 96, nz = 80, sx = 2.2, sy = 2.2, dz = 2.5;
  const xStart = -(cols/2)*sx, yStart = -(rows/2)*sy, zStart = -(nz/2)*dz;
  const iop = [1,0,0, 0,1,0];
  const files = [];
  for (let k = 0; k < nz; k++){
    const z = zStart + k*dz;
    files.push(demoBuildSliceFile({
      studyUID, seriesUID, seriesDesc: "Synthetic demo phantom - axial - not patient data",
      num: 1, k, rows, cols, sy, sx, iop, ipp: [xStart, yStart, z],
      thickness: dz, spacing: dz,
      sample: (i, j) => demoHuAt(xStart + i*sx, yStart + j*sy, z),
      name: `demo-axial-${String(k+1).padStart(3,"0")}.dcm`
    }));
  }
  return files;
}

/* SAGITTAL stack: rowD=+Y, colD=+Z, normal=+X. 80×80×64 voxels. */
function demoSagittalSeries(studyUID){
  const seriesUID = demoUID("sagittal-series");
  const rows = 80, cols = 80, nz = 64, sx = 2.5, sy = 2.5, dz = 3.0;
  const yStart = -(cols/2)*sx, zStart = -(rows/2)*sy, xStart = -(nz/2)*dz;
  const iop = [0,1,0, 0,0,1];
  const files = [];
  for (let k = 0; k < nz; k++){
    const x = xStart + k*dz;
    files.push(demoBuildSliceFile({
      studyUID, seriesUID, seriesDesc: "Synthetic demo phantom - sagittal - not patient data",
      num: 2, k, rows, cols, sy, sx, iop, ipp: [x, yStart, zStart],
      thickness: dz, spacing: dz,
      sample: (i, j) => demoHuAt(x, yStart + i*sx, zStart + j*sy),
      name: `demo-sagittal-${String(k+1).padStart(3,"0")}.dcm`
    }));
  }
  return files;
}

function buildDemoStudyFiles(){
  const studyUID = demoUID("study");
  return [...demoAxialSeries(studyUID), ...demoSagittalSeries(studyUID)];
}

/* ---- wiring: one delegated click handler ----
   Both empty states carry a `.open-demo` button in their own markup — the
   viewer's in index.html, the Overview strip's in renderHome (app-shell.js).
   One delegated listener therefore covers both, including the strip's markup
   being re-rendered on every navigation. */
document.addEventListener("click", e => {
  const btn = e.target.closest(".open-demo");
  if (!btn) return;
  e.preventDefault();
  loadFiles(buildDemoStudyFiles());
});
