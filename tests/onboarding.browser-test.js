"use strict";

/* Onboarding regressions — the "Load demo study" empty-state path
   (src/demo-study.js) plus the two honesty-gap fixes that ship with it:
   the SLICING gap-range row in the info panel (index.html renderInfo)
   and the per-cell shear indicator in the acquired-series grid
   (src/study-layout.js buildStudyCells).

   The demo generator itself runs entirely in-browser (it must, to build
   real File objects and hand them to the real loadFiles()), so this test
   drives it the same way a person would: clicking the actual button in
   the actual empty state, over a clean headless-Chrome profile. Nothing
   here manufactures S.vol directly. */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launch } = require("./harness.js");

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "meridian-onboarding-"));

/* ---- tiny Node-side explicit-VR-LE writer, independent of src/demo-study.js ----
   Used only to build a throwaway fixture with a genuinely non-uniform gap, so
   the SLICING "gap range" row can be exercised without needing the in-browser
   generator (which is deliberately kept geometrically honest and must never
   produce this case). Mirrors the same minimal pattern as
   tests/gantry-tilt.browser-test.js's `explicit(tag, vr, value)`. */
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
function us(tag, value){ const b = Buffer.alloc(2); b.writeUInt16LE(value); return explicit(tag, "US", b); }

const GNX = 24, GNY = 24, GNZ = 8, GMDZ = 3, GMISSING_AT = 3; // one doubled gap in an otherwise 3 mm stack

function gapSlicePixels(z){
  const pixels = Buffer.alloc(GNX * GNY * 2);
  for (let y = 0; y < GNY; y++) for (let x = 0; x < GNX; x++){
    const r = Math.hypot(x - 11.5, y - 11.5, (z - 3.5) * 2);
    pixels.writeInt16LE(Math.round(r < 6 ? 500 : -900), 2 * (x + GNX * y));
  }
  return pixels;
}

function writeGapFixture(){
  const dir = path.join(fixture, "gap");
  fs.mkdirSync(dir, { recursive: true });
  const uid = "1.2.826.0.1.3680043.10.9999.1";
  const metaBody = Buffer.concat([
    explicit(0x00020001, "OB", Buffer.from([0, 1])),
    explicit(0x00020002, "UI", "1.2.840.10008.5.1.4.1.1.2"),
    explicit(0x00020003, "UI", `${uid}.1`),
    explicit(0x00020010, "UI", "1.2.840.10008.1.2.1"),
    explicit(0x00020012, "UI", "1.2.826.0.1.3680043.10.9999")
  ]);
  const meta = Buffer.concat([us(0x00020000, metaBody.length), metaBody]);
  const files = [];
  for (let z = 0; z < GNZ; z++){
    const zi = z + (z > GMISSING_AT ? 1 : 0); // the gap after slice GMISSING_AT doubles
    const dataset = Buffer.concat([
      explicit(0x00080016, "UI", "1.2.840.10008.5.1.4.1.1.2"),
      explicit(0x00080018, "UI", `${uid}.${z + 1}`),
      explicit(0x00080060, "CS", "CT"),
      explicit(0x0008103e, "LO", "Onboarding gap-range fixture"),
      explicit(0x00100010, "PN", "Test^Gap"),
      explicit(0x0020000d, "UI", `${uid}.study`),
      explicit(0x0020000e, "UI", uid),
      explicit(0x00200011, "IS", "1"),
      explicit(0x00200013, "IS", String(z + 1)),
      explicit(0x00200032, "DS", `0\\0\\${GMDZ * zi}`),
      explicit(0x00200037, "DS", "1\\0\\0\\0\\1\\0"),
      us(0x00280002, 1), explicit(0x00280004, "CS", "MONOCHROME2"),
      us(0x00280010, GNY), us(0x00280011, GNX), explicit(0x00280030, "DS", "1\\1"),
      us(0x00280100, 16), us(0x00280101, 16), us(0x00280102, 15), us(0x00280103, 1),
      explicit(0x00281052, "DS", "0"), explicit(0x00281053, "DS", "1"),
      explicit(0x7fe00010, "OW", gapSlicePixels(z))
    ]);
    const file = path.join(dir, `gap-${String(z + 1).padStart(2, "0")}.dcm`);
    fs.writeFileSync(file, Buffer.concat([Buffer.alloc(128), Buffer.from("DICM"), meta, dataset]));
    files.push(file);
  }
  return files;
}

let session = null;

async function main(){
  session = await launch({ port: 8141 }); // default hash:"#viewer" — the empty state under test
  const { evaluate, setFiles } = session;

  // ---- Load demo study: clicking the empty-state button must load a real
  // study through the real pipeline (loadFiles), not a manufactured volume. --
  await evaluate(`window.__before = { jobId:loadJobId }; true`);
  const clicked = await evaluate(`(() => {
    const btn = document.querySelector(".open-demo");
    if (!btn) return false;
    btn.click();
    return true;
  })()`);
  assert.equal(clicked, true, "the viewer empty state must expose a .open-demo button");

  const demo = await evaluate(`new Promise(resolve => {
    const started = performance.now();
    const poll = () => {
      if (loadJobId !== __before.jobId && activeLoadJob === null) return resolve({
        timedOut:false, status:$("status").textContent,
        hasVol: !!S.vol, nx:S.nx, ny:S.ny, nz:S.nz,
        seriesCount: S.seriesList.length,
        seriesDims: S.seriesList.map(s => s.slices.length),
        sliceShear:S.sliceShear, gapWarn:S.gapWarn,
        patientName: S.seriesList[0].slices[0].ds.string("x00100010"),
        descriptions: S.seriesList.map(s => s.desc),
        studyDesc: S.seriesList[0].slices[0].ds.string("x00081030"),
        badge: $("meta").textContent,
        route: APP.page
      });
      if (performance.now() - started > 30000) return resolve({ timedOut:true, status:$("status").textContent });
      setTimeout(poll, 60);
    };
    poll();
  })`, true);

  assert.equal(demo.timedOut, false, `demo study should import: ${demo.status}`);
  assert.equal(demo.hasVol, true, "S.vol should exist after loading the demo study");
  assert.equal(demo.route, "viewer", "loading the demo study should route to the viewer");
  assert.equal(demo.seriesCount, 2, `the demo should present two series (axial + sagittal): ${demo.seriesCount}`);
  assert.deepEqual(demo.seriesDims.slice().sort((a,b) => a-b), [64, 80],
    `demo series should have the designed slice counts: ${JSON.stringify(demo.seriesDims)}`);
  assert.equal(demo.nx, 96, `the default (axial, most slices) series should be 96 wide (${demo.nx})`);
  assert.equal(demo.nz, 80, `the axial series should have 80 slices (${demo.nz})`);

  // The decisive assertion for geometric honesty: this fixture must not trip
  // either warning added by today's earlier geometry work.
  assert.equal(demo.sliceShear, 0, `the demo phantom must be a rigid stack, not sheared: ${demo.sliceShear}`);
  assert.equal(demo.gapWarn, null, `the demo phantom must be evenly spaced: ${JSON.stringify(demo.gapWarn)}`);
  assert(!/SHEARED STACK/.test(demo.badge), `the demo study must not be badged as sheared: ${demo.badge}`);
  assert(!/SPACING/.test(demo.badge), `the demo study must not be badged for spacing: ${demo.badge}`);

  // Patient identity must mark the study as synthetic, not real.
  assert.equal(demo.patientName, "PHANTOM^SYNTHETIC", `demo patient name should mark the study as synthetic: ${demo.patientName}`);

  // The generated strings must reach the UI exactly as written. DICOM's default
  // repertoire is 7-bit, so a non-ASCII character in a source literal (an
  // em-dash, say) is mangled by the writer -- originally into a control byte the
  // viewer rendered verbatim, and now into a stray "?" from demoAscii's fold.
  // Exact-match rather than a character-class check: the fold produces legal
  // ASCII and slips straight past one. Found in a real browser only after the
  // rest of this suite already passed.
  assert.deepEqual(demo.descriptions.slice().sort(), [
    "Synthetic demo phantom - axial - not patient data",
    "Synthetic demo phantom - sagittal - not patient data"
  ], `demo series descriptions should be intact ASCII: ${JSON.stringify(demo.descriptions)}`);
  assert.equal(demo.studyDesc, "Meridian demo study - synthetic phantom, not patient data",
    `demo study description should be intact ASCII: ${JSON.stringify(demo.studyDesc)}`);

  // ---- The second series (sagittal) must be equally honest -----------------
  const second = await evaluate(`(async () => {
    await loadSeries(S.curIdx === 0 ? 1 : 0);
    return { nz:S.nz, nx:S.nx, sliceShear:S.sliceShear, gapWarn:S.gapWarn, badge:$("meta").textContent };
  })()`, true);
  assert.equal(second.nz, 64, `the sagittal series should have 64 slices (${second.nz})`);
  assert.equal(second.sliceShear, 0, "the sagittal series must be rigid too");
  assert.equal(second.gapWarn, null, "the sagittal series must be evenly spaced too");
  assert(!/SHEARED STACK|SPACING/.test(second.badge), `the sagittal series must carry no geometry warning: ${second.badge}`);

  // ---- Task 3: per-cell shear indicator must not appear for an honest study,
  // and the acquired-series grid must actually build (proves the layout code
  // sees V.sliceShear === 0 too, not just S.sliceShear). ---------------------
  const grid = await evaluate(`(async () => {
    $("layoutSel").value = "study"; setLayout("study");
    await new Promise(r => setTimeout(r, 400)); // study cells decode asynchronously
    return {
      cells: document.querySelectorAll(".study-cell").length,
      shearBadges: document.querySelectorAll(".study-cell em.obl").length
    };
  })()`, true);
  assert(grid.cells >= 1, `the acquired-series grid should build at least one cell: ${grid.cells}`);
  assert.equal(grid.shearBadges, 0,
    `an honest demo study must not show the per-cell shear indicator: ${grid.shearBadges}`);

  // ---- Task 2: SLICING gap-range row is absent for this uniform demo -------
  const uniformInfo = await evaluate(`(() => {
    $("layoutSel").value = "mpr"; setLayout("mpr");
    toggleInfo(true);
    return $("infoPanel").innerHTML;
  })()`);
  assert(!/<dt>gap range<\/dt>/.test(uniformInfo),
    "a uniform, evenly spaced series must not show a gap-range row in the info panel");

  // ---- Task 2: SLICING gap-range row IS shown for a genuinely non-uniform
  // stack (constructed here, independent of the honest demo generator). -----
  await evaluate(`window.__before = { jobId:loadJobId }; true`);
  await setFiles("#fFiles", writeGapFixture());
  const gapped = await evaluate(`new Promise(resolve => {
    const poll = () => {
      if (loadJobId !== __before.jobId && activeLoadJob === null){
        toggleInfo(true);
        return resolve({ gapWarn:S.gapWarn, infoHTML: $("infoPanel").innerHTML });
      }
      setTimeout(poll, 60);
    };
    poll();
  })`, true);
  assert(gapped.gapWarn, "the constructed fixture should carry a gap warning");
  assert.equal(gapped.gapWarn.min, GMDZ, `the fixture's min gap should be ${GMDZ} mm (${gapped.gapWarn.min})`);
  assert.equal(gapped.gapWarn.max, 2*GMDZ, `the fixture's max gap should be ${2*GMDZ} mm (${gapped.gapWarn.max})`);
  const rangeText = `${GMDZ.toFixed(2)}–${(2*GMDZ).toFixed(2)} mm`;
  assert(gapped.infoHTML.includes("<dt>gap range</dt>"),
    `a non-uniform stack must show a gap-range row: ${gapped.infoHTML}`);
  assert(gapped.infoHTML.includes(rangeText),
    `the gap-range row should show the measured range ${rangeText}: ${gapped.infoHTML}`);
  assert(/assumed/.test(gapped.infoHTML),
    `the gap-range row should say the volume is built on one assumed step: ${gapped.infoHTML}`);

  session.close();
  console.log("PASS onboarding");
  console.log(`  demo study      2 series (axial ${demo.nx}×${demo.nx}×${demo.nz}, sagittal ${second.nx}×${second.nx}×${second.nz}),`
    + ` patient "${demo.patientName}", no shear/spacing warning on either series`);
  console.log(`  acquired grid   ${grid.cells} cell(s) built, 0 per-cell shear badges (honest fixture)`);
  console.log(`  info panel      uniform demo shows no gap-range row; constructed ${GMDZ}/${2*GMDZ} mm fixture shows "${rangeText}"`);
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
}).finally(async () => {
  await session?.dispose();
  fs.rmSync(fixture, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});
