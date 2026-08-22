"use strict";

/* Acquisition-geometry regressions — docs/math-review-2026-08-22.md A1–A3.

   A1  A tilted-gantry CT carries ONE ImageOrientationPatient on every slice while
       ImagePositionPatient drifts in-plane from slice to slice. Keying "rigid"
       off the orientation alone therefore accepts it and places slice k at
       origin + k·sz·nrm, silently shearing every reformat, localizer, and probe.
   A2  The stack is built on ONE through-plane step (the median gap), so a series
       with a missing or variable slice is compressed onto a grid it does not
       have. Meridian does not resample — it must at least say so.
   A3  Interleaved multi-echo MR ships every echo under one SeriesInstanceUID at
       pairwise-identical positions. Assembled as one volume, nz double-counts,
       the position sort interleaves the echoes, and the median gap collapses to
       zero, at which point the spacing fallback invents 1 mm.

   Every fixture is generated per run and contains no patient data. Each finding
   is paired with a control that must NOT trip it: a detector that fires on
   ordinary axials, or a split that renames single-echo series, would be worse
   than none. */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launch } = require("./harness.js");

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "meridian-tilt-"));

function even(value, pad = " "){
  const bytes = Buffer.from(String(value), "ascii");
  return bytes.length % 2 ? Buffer.concat([bytes, Buffer.from(pad)]) : bytes;
}

function explicit(tag, vr, value){
  const bytes = Buffer.isBuffer(value) ? value : even(value, vr === "UI" ? "\0" : " ");
  const head = Buffer.alloc(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UN", "UR", "UT"].includes(vr) ? 12 : 8);
  head.writeUInt16LE(tag >>> 16, 0); head.writeUInt16LE(tag & 0xffff, 2); head.write(vr, 4, 2, "ascii");
  if (head.length === 12) head.writeUInt32LE(bytes.length, 8); else head.writeUInt16LE(bytes.length, 6);
  return Buffer.concat([head, bytes]);
}

function us(tag, value){
  const bytes = Buffer.alloc(2); bytes.writeUInt16LE(value); return explicit(tag, "US", bytes);
}

/* Geometry constants are exact binary fractions so the expected patient
   coordinates can be compared to the viewer's at 1e-6 mm without the fixture's
   own decimal round-trip contributing any error. */
const NX = 32, NY = 32, NZ = 12;
const PS = 0.625;              // in-plane spacing (mm) -> detection tolerance 0.3125 mm
const DZ = 1.25;               // through-plane advance along the normal (mm)
const DRIFT = 0.75;            // per-slice in-plane (column-direction) drift (mm)
const MDZ = 3;                 // nominal gap of the missing-slice fixture (mm)
const MISSING_AT = 4;          // the gap after this slice is doubled
const NZM = 10;                // slices in the missing-slice fixture
const EDZ = 2.5;               // through-plane advance of the dual-echo fixture (mm)
const NZE = 6;                 // POSITIONS in the dual-echo fixture (2 files each)

/* One 32×32 sphere slice. `gain` gives the second echo its own contrast so the
   two split volumes are distinguishable by pixel data, not only by tags. */
function slicePixels(z, span, gain = 1){
  const pixels = Buffer.alloc(NX * NY * 2);
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++){
    const r = Math.hypot(x - 15.5, y - 15.5, (z - (span - 1)/2) * 2);
    pixels.writeInt16LE(Math.round((r < 7 ? 700 : r < 12 ? 50 : -900) * gain), 2 * (x + NX * y));
  }
  return pixels;
}

/* Write one synthetic series. `plan` is the per-file description — position,
   pixel index, and optional echo identity — so the fixtures differ only in the
   geometry they encode, never in how they are written. */
let uidSeq = 0;
function writeSeries(name, modality, plan){
  const dir = path.join(fixture, name);
  fs.mkdirSync(dir, { recursive:true });
  const uid = `1.2.826.0.1.3680043.10.5432.20260822.${++uidSeq}`;
  const metaBody = Buffer.concat([
    explicit(0x00020001, "OB", Buffer.from([0, 1])),
    explicit(0x00020002, "UI", "1.2.840.10008.5.1.4.1.1.2"),
    explicit(0x00020003, "UI", `${uid}.1`),
    explicit(0x00020010, "UI", "1.2.840.10008.1.2.1"),
    explicit(0x00020012, "UI", "1.2.826.0.1.3680043.10.5432")
  ]);
  const meta = Buffer.concat([us(0x00020000, metaBody.length), metaBody]);
  const files = [], origins = [];
  const desc = `Meridian synthetic ${name} ${modality}`;
  plan.forEach((frame, i) => {
    origins.push(frame.ipp);
    const dataset = Buffer.concat([
      explicit(0x00080016, "UI", "1.2.840.10008.5.1.4.1.1.2"),
      explicit(0x00080018, "UI", `${uid}.${i + 1}`),
      explicit(0x00080060, "CS", modality),
      explicit(0x0008103e, "LO", desc),
      explicit(0x00100010, "PN", "Test^Patient"),
      // Echo identity, present only on the multi-echo fixture.
      ...(frame.echo ? [
        explicit(0x00180081, "DS", String(frame.echo.te)),   // Echo Time
        explicit(0x00180086, "IS", String(frame.echo.num))   // Echo Numbers
      ] : []),
      explicit(0x0020000d, "UI", `${uid}.study`),
      explicit(0x0020000e, "UI", uid),
      explicit(0x00200011, "IS", "1"),
      explicit(0x00200013, "IS", String(i + 1)),
      explicit(0x00200032, "DS", frame.ipp.join("\\")),
      explicit(0x00200037, "DS", "1\\0\\0\\0\\1\\0"),
      us(0x00280002, 1), explicit(0x00280004, "CS", "MONOCHROME2"),
      us(0x00280010, NY), us(0x00280011, NX), explicit(0x00280030, "DS", `${PS}\\${PS}`),
      us(0x00280100, 16), us(0x00280101, 16), us(0x00280102, 15), us(0x00280103, 1),
      explicit(0x00281052, "DS", "0"), explicit(0x00281053, "DS", "1"),
      explicit(0x7fe00010, "OW", frame.pixels)
    ]);
    const file = path.join(dir, `slice-${String(i + 1).padStart(2, "0")}.dcm`);
    fs.writeFileSync(file, Buffer.concat([Buffer.alloc(128), Buffer.from("DICM"), meta, dataset]));
    files.push(file);
  });
  return { files, origins, desc, uid };
}

/* A1 — constant IOP, position advancing along the normal PLUS a fixed in-plane
   drift along the column direction: the signature of a tilted gantry. */
const stack = (drift) => Array.from({ length:NZ }, (_, z) =>
  ({ ipp:[0, z * drift, z * DZ], pixels:slicePixels(z, NZ) }));
const tilted = writeSeries("tilted", "CT", stack(DRIFT));
const control = writeSeries("control", "CT", stack(0));

/* A2 — uniform MDZ spacing with exactly one slice left out, so a single gap is
   twice the median. Nothing else about the stack is unusual. */
const missing = writeSeries("missing", "CT", Array.from({ length:NZM }, (_, z) =>
  ({ ipp:[0, 0, MDZ * (z + (z > MISSING_AT ? 1 : 0))], pixels:slicePixels(z, NZM) })));

/* A3 — two echoes interleaved file by file: one SeriesInstanceUID, pairwise
   duplicate ImagePositionPatient, distinct EchoNumbers/EchoTime. */
const echoes = writeSeries("echoes", "MR", Array.from({ length:NZE * 2 }, (_, i) => {
  const z = i >> 1, e = i % 2;
  return {
    ipp:[0, 0, z * EDZ],
    echo:{ num:e + 1, te:e ? 90 : 9 },
    pixels:slicePixels(z, NZE, e ? 0.5 : 1)
  };
}));

/* A3 backstop — duplicate positions that carry NO echo identity at all, so no
   split is possible. The invented 1 mm spacing must still be declared. */
const dupes = writeSeries("dupes", "MR", Array.from({ length:NZE * 2 }, (_, i) =>
  ({ ipp:[0, 0, (i >> 1) * EDZ], pixels:slicePixels(i >> 1, NZE) })));

const gapBadge = (min, max) => `≠ SPACING ${min.toFixed(1)}–${max.toFixed(1)} mm`;

let session = null;

async function main(){
  session = await launch({ port: 8139 });
  const { evaluate, setFiles } = session;

  const importFiles = async files => {
    await evaluate(`window.__before = { jobId:loadJobId }; true`);
    await setFiles("#fFiles", files);
    return evaluate(`new Promise(resolve => {
      const started = performance.now();
      const poll = () => {
        if (loadJobId !== __before.jobId && activeLoadJob === null) return resolve({
          timedOut:false, status:$("status").textContent, nz:S.nz
        });
        if (performance.now() - started > 30000) return resolve({ timedOut:true, status:$("status").textContent, nz:S.nz });
        setTimeout(poll, 60);
      };
      poll();
    })`, true);
  };

  // ---- Tilted gantry: per-slice geometry must engage (A1) -------------------
  const imported = await importFiles(tilted.files);
  assert.equal(imported.timedOut, false, `tilted series should import: ${imported.status}`);
  assert.equal(imported.nz, NZ, "every fixture slice should reach the volume");

  const geometry = await evaluate(`(() => {
    const k = S.nz-1, i = S.nx-1, j = S.ny-1;
    const round = patToVox(S, voxToPat(S, i, j, k));
    return {
      perSlice:!!S.sliceOrigin,
      sliceOriginCount:S.sliceOrigin ? S.sliceOrigin.length : 0,
      slabs:S.slabSegs.length,
      shear:S.sliceShear,
      sz:S.sz,
      gapWarn:S.gapWarn,
      corner:voxToPat(S, i, j, k),
      // What the rigid single-grid assumption would have produced for the same
      // voxel: origin + row*sx*i + col*sy*j + nrm*sz*k.
      rigidCorner:[0,1,2].map(a => S.origin[a] + S.rowD[a]*S.sx*i + S.colD[a]*S.sy*j + S.nrm[a]*S.sz*k),
      lastPlaneOrigin:acquiredSlicePlane(S, k).origin,
      roundTrip:round,
      spineOffered:spineAvailable(),
      badge:$("meta").textContent
    };
  })()`);

  assert.equal(geometry.slabs, 1,
    "the fixture must present one orientation segment — otherwise it would not exercise finding A1");
  assert.equal(geometry.perSlice, true,
    "a stack whose slice origins drift in-plane must use per-slice geometry, not a rigid grid");
  assert.equal(geometry.sliceOriginCount, NZ, "per-slice geometry should cover every slice");
  assert(Math.abs(geometry.sz - DZ) < 1e-9, `through-plane spacing should follow the normal advance (${geometry.sz})`);
  assert(Math.abs(geometry.shear - DRIFT*(NZ-1)) < 1e-6,
    `reported shear should be the largest in-plane residual (${geometry.shear})`);
  // Shear and spacing are independent conditions: this stack advances evenly.
  assert.equal(geometry.gapWarn, null,
    `an evenly spaced stack must not be flagged for spacing, sheared or not: ${JSON.stringify(geometry.gapWarn)}`);

  // The decisive assertion: the far corner of the last slice must land on the
  // position the fixture actually encoded, to well under a micron.
  const trueCorner = [
    tilted.origins[NZ-1][0] + PS*(NX-1),
    tilted.origins[NZ-1][1] + PS*(NY-1),
    tilted.origins[NZ-1][2]
  ];
  const error = Math.hypot(...geometry.corner.map((v, a) => v - trueCorner[a]));
  assert(error < 1e-6,
    `voxToPat should reproduce the encoded slice position (off by ${error} mm: `
    + `${JSON.stringify(geometry.corner)} vs ${JSON.stringify(trueCorner)})`);

  // ...and that assertion is only meaningful because the rigid grid gets it
  // badly wrong: the whole point of the regression.
  const rigidError = Math.hypot(...geometry.rigidCorner.map((v, a) => v - trueCorner[a]));
  assert(rigidError > DRIFT*(NZ-1) - 1e-6,
    `the rigid-grid placement should be off by the accumulated drift (${rigidError} mm)`);

  const planeError = Math.hypot(...geometry.lastPlaneOrigin.map((v, a) => v - tilted.origins[NZ-1][a]));
  assert(planeError < 1e-6,
    `localizer planes should use each slice's encoded origin (off by ${planeError} mm)`);
  assert(Math.hypot(geometry.roundTrip[0]-(NX-1), geometry.roundTrip[1]-(NY-1), geometry.roundTrip[2]-(NZ-1)) < 1e-6,
    `patient<->voxel mapping should round-trip on a sheared stack: ${JSON.stringify(geometry.roundTrip)}`);
  assert.equal(geometry.spineOffered, false,
    "CPR must stay unavailable on a non-rigid stack, as it already is for multi-slab series");
  assert(/SHEARED STACK/.test(geometry.badge),
    `non-rigid geometry must be visible in the study metadata: ${geometry.badge}`);

  // ---- Undrifted control: nothing changes ---------------------------------
  const controlRun = await importFiles(control.files);
  assert.equal(controlRun.timedOut, false, `control series should import: ${controlRun.status}`);
  const rigid = await evaluate(`(() => {
    const k = S.nz-1, i = S.nx-1, j = S.ny-1;
    return {
      perSlice:!!S.sliceOrigin, shear:S.sliceShear, spineOffered:spineAvailable(),
      corner:voxToPat(S, i, j, k), badge:$("meta").textContent,
      gapWarn:S.gapWarn, seriesCount:S.seriesList.length, desc:S.seriesList[0].desc
    };
  })()`);
  assert.equal(rigid.perSlice, false, "an ordinary axial stack must keep the rigid single-grid geometry");
  assert.equal(rigid.shear, 0, "an ordinary axial stack must report no shear");
  assert.equal(rigid.spineOffered, true, "a rigid stack should still offer CPR");
  assert(!/SHEARED STACK/.test(rigid.badge), `a rigid stack must not be badged as sheared: ${rigid.badge}`);
  assert.equal(rigid.gapWarn, null, "an evenly spaced stack must carry no spacing warning");
  assert(!/SPACING/.test(rigid.badge), `an evenly spaced stack must not be badged: ${rigid.badge}`);
  assert.equal(rigid.seriesCount, 1, "a single-echo stack must stay one series");
  assert.equal(rigid.desc, control.desc,
    `a series with no echo split must keep its stored description verbatim: ${rigid.desc}`);
  const controlError = Math.hypot(
    rigid.corner[0] - (control.origins[NZ-1][0] + PS*(NX-1)),
    rigid.corner[1] - (control.origins[NZ-1][1] + PS*(NY-1)),
    rigid.corner[2] - control.origins[NZ-1][2]
  );
  assert(controlError < 1e-6, `rigid geometry should still be exact (off by ${controlError} mm)`);

  // ---- Missing slice: the uniform grid must be declared, not assumed (A2) ---
  const missingRun = await importFiles(missing.files);
  assert.equal(missingRun.timedOut, false, `missing-slice series should import: ${missingRun.status}`);
  const gapped = await evaluate(`({
    nz:S.nz, sz:S.sz, gapWarn:S.gapWarn, badge:$("meta").textContent, perSlice:!!S.sliceOrigin
  })`);
  assert.equal(gapped.nz, NZM, "the fixture slices should all reach the volume — nothing is interpolated in");
  assert(Math.abs(gapped.sz - MDZ) < 1e-9,
    `the median gap should still drive the grid (${gapped.sz})`);
  assert(gapped.gapWarn, "a stack with a doubled gap must record a spacing warning");
  assert.equal(gapped.gapWarn.duplicated, false, "a missing slice is not a duplicate-position stack");
  assert(Math.abs(gapped.gapWarn.min - MDZ) < 1e-9, `the smallest gap should be reported (${gapped.gapWarn.min})`);
  assert(Math.abs(gapped.gapWarn.max - 2*MDZ) < 1e-9, `the largest gap should be reported (${gapped.gapWarn.max})`);
  assert(Math.abs(gapped.gapWarn.median - MDZ) < 1e-9, `the assumed median should be reported (${gapped.gapWarn.median})`);
  assert(gapped.badge.includes(gapBadge(MDZ, 2*MDZ)),
    `the spacing range must be visible in the study metadata: ${gapped.badge}`);
  // The stack is otherwise ordinary: the warning must not drag in per-slice
  // geometry or any other change of behaviour.
  assert.equal(gapped.perSlice, false, "a spacing warning must not silently switch the stack to per-slice geometry");

  // ---- Dual echo: one UID, two volumes (A3) --------------------------------
  const echoRun = await importFiles(echoes.files);
  assert.equal(echoRun.timedOut, false, `dual-echo series should import: ${echoRun.status}`);
  const split = await evaluate(`({
    seriesCount:S.seriesList.length,
    series:S.seriesList.map(s => ({ tag:s.tag, desc:s.desc, uid:s.uid, echoKey:s.echoKey, slices:s.slices.length })),
    options:[...$("seriesSel").options].map(o => o.textContent),
    active:{ nz:S.nz, sz:S.sz, gapWarn:S.gapWarn, maxV:S.maxV, badge:$("meta").textContent }
  })`);
  assert.equal(split.seriesCount, 2,
    `two echoes under one UID must present as two series: ${JSON.stringify(split.series)}`);
  assert.equal(split.series[0].uid, split.series[1].uid, "the split must not invent new SeriesInstanceUIDs");
  assert.deepEqual(split.series.map(s => s.slices), [NZE, NZE],
    `each echo should keep its own slices, not double-count: ${JSON.stringify(split.series)}`);
  assert.deepEqual(split.series.map(s => s.echoKey), ["E1", "E2"], "echoes should be ordered by echo number");
  assert.equal(split.series[0].desc, `${echoes.desc} · E1`, `echo 1 should be labelled: ${split.series[0].desc}`);
  assert.equal(split.series[1].desc, `${echoes.desc} · E2`, `echo 2 should be labelled: ${split.series[1].desc}`);
  assert.notEqual(split.options[0], split.options[1],
    `the series picker must distinguish the echoes: ${JSON.stringify(split.options)}`);
  assert.equal(split.active.nz, NZE, `the first echo should assemble ${NZE} slices, not ${NZE*2}`);
  assert(Math.abs(split.active.sz - EDZ) < 1e-9,
    `the split must recover the true spacing rather than the 1 mm fallback (${split.active.sz})`);
  assert.equal(split.active.gapWarn, null,
    `a correctly split echo is evenly spaced and must carry no warning: ${JSON.stringify(split.active.gapWarn)}`);
  assert(!/SPACING/.test(split.active.badge), `a correctly split echo must not be badged: ${split.active.badge}`);

  const secondEcho = await evaluate(`(async () => {
    await loadSeries(1);
    return { nz:S.nz, sz:S.sz, gapWarn:S.gapWarn, maxV:S.maxV, idx:S.curIdx, key:annotationKey() };
  })()`, true);
  assert.equal(secondEcho.idx, 1, "the second echo should be selectable");
  assert.equal(secondEcho.nz, NZE, `the second echo should assemble ${NZE} slices (${secondEcho.nz})`);
  assert(Math.abs(secondEcho.sz - EDZ) < 1e-9, `the second echo should carry the true spacing (${secondEcho.sz})`);
  assert.equal(secondEcho.gapWarn, null, "the second echo is evenly spaced too");
  assert(secondEcho.maxV < split.active.maxV,
    `the echoes should be genuinely different volumes (${secondEcho.maxV} vs ${split.active.maxV})`);
  const firstKey = await evaluate(`annotationKey(S.seriesList[0])`);
  assert.notEqual(firstKey, secondEcho.key,
    `split echoes must not share one annotation record: ${firstKey}`);

  // ---- Duplicate positions with no echo tags: never silent (A3 backstop) ----
  const dupeRun = await importFiles(dupes.files);
  assert.equal(dupeRun.timedOut, false, `duplicate-position series should import: ${dupeRun.status}`);
  const collapsed = await evaluate(`({
    seriesCount:S.seriesList.length, nz:S.nz, sz:S.sz, gapWarn:S.gapWarn, badge:$("meta").textContent
  })`);
  assert.equal(collapsed.seriesCount, 1, "with no echo identity there is nothing to split on");
  assert.equal(collapsed.nz, NZE*2, "the duplicated slices are all still there");
  assert.equal(collapsed.sz, 1, "the invented fallback spacing is unchanged — only its silence was the bug");
  assert(collapsed.gapWarn, "a stack whose median gap collapsed to zero must record a warning");
  assert.equal(collapsed.gapWarn.duplicated, true, "the warning should name the duplicate-position case");
  assert.equal(collapsed.gapWarn.median, 0, "the measured median gap was zero");
  assert(/≠ SPACING DUPLICATE POSITIONS/.test(collapsed.badge),
    `an invented spacing must be declared in the study metadata: ${collapsed.badge}`);

  session.close();
  console.log("PASS acquisition geometry");
  console.log(`  A1 tilted stack   ${NZ} slices, ${DRIFT} mm/slice in-plane drift`
    + ` — per-slice geometry engaged, badge shown, shear ${geometry.shear} mm`);
  console.log(`     corner error   ${error.toExponential(2)} mm (rigid grid would be ${rigidError.toFixed(3)} mm off)`);
  console.log(`     control stack  no drift — rigid geometry retained, no badge, CPR still offered`);
  console.log(`  A2 missing slice  ${NZM} slices, one ${2*MDZ} mm gap in a ${MDZ} mm stack`
    + ` — "${gapBadge(gapped.gapWarn.min, gapped.gapWarn.max)}", grid unchanged at ${gapped.sz} mm`);
  console.log(`     even controls  tilted and undrifted stacks raise no spacing warning`);
  console.log(`  A3 dual echo      ${NZE*2} files, one UID — 2 series of ${NZE} at ${split.active.sz} mm,`
    + ` labelled E1/E2, separate annotation records`);
  console.log(`     no echo tags   duplicate positions kept as one series, 1 mm fallback badged not silent`);
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
}).finally(async () => {
  await session?.dispose();
  fs.rmSync(fixture, { recursive:true, force:true, maxRetries:3, retryDelay:100 });
});
