"use strict";

/* Modality-breadth regression — the study-set row of docs/golden-path-checklist.md.
   Unlike the synthetic fixture in volume-renderer.browser-test.js, this run needs
   real DICOM objects: transfer-syntax decoders, color photometric conversion,
   multiframe extraction, and invalid-input recovery cannot be proven by a
   generated uncompressed CT.

   The study set is real patient data and therefore lives outside the repository
   (see .gitignore). This test SKIPS with an explicit message when testdata/ is
   absent, so a clean checkout still passes. Only geometry, counts, checksums,
   and outcomes are asserted or printed — never identifiers, dates, or
   descriptions.

   Expected layout, all re-encodings of one source series:

     testdata/REF   uncompressed little-endian   (the pixel reference)
     testdata/JPLL  JPEG Lossless SV1  1.2.840.10008.1.2.4.70
     testdata/JLS   JPEG-LS lossless   1.2.840.10008.1.2.4.80
     testdata/J2K   JPEG 2000 lossless 1.2.840.10008.1.2.4.90
     testdata/RLE   RLE lossless       1.2.840.10008.1.2.5
     testdata/RGB   color objects (RGB and YBR_FULL_422)
     testdata/MF    one multiframe object
*/

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launch, root } = require("./harness.js");

const data = path.join(root, "testdata");
const required = ["REF", "JPLL", "JLS", "J2K", "RLE", "RGB", "MF"];
const missing = fs.existsSync(data)
  ? required.filter(name => !fs.existsSync(path.join(data, name)))
  : required;

if (missing.length) {
  console.log(`SKIP modality breadth — testdata/ is not present locally (missing: ${missing.join(", ")}).`);
  console.log("This suite needs a locally held, de-identification-reviewed study set that is never committed.");
  process.exit(0);
}

const listing = name => fs.readdirSync(path.join(data, name))
  .map(file => path.join(data, name, file))
  .filter(file => fs.statSync(file).isFile())
  .sort();

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "meridian-invalid-"));
let session = null;

/* Deliberately broken inputs, derived locally so no new data enters the repo. */
function writeInvalidInputs(){
  const reference = listing("REF")[0];
  const bytes = fs.readFileSync(reference);

  const notDicom = path.join(scratch, "notes.txt");
  fs.writeFileSync(notDicom, "This is not a DICOM object.\n".repeat(40));

  const truncated = path.join(scratch, "truncated.dcm");
  fs.writeFileSync(truncated, bytes.subarray(0, 900));

  const corrupt = path.join(scratch, "corrupt.dcm");
  const scrambled = Buffer.from(bytes.subarray(0, 200000));
  for (let i = 132; i < scrambled.length; i += 7) scrambled[i] = (scrambled[i] + 137) & 0xff;
  fs.writeFileSync(corrupt, scrambled);

  // Same object, relabelled as a transfer syntax Meridian does not claim to
  // decode. This exercises the SUPPORTED_TS refusal rather than a parser crash.
  const unsupported = path.join(scratch, "unsupported.dcm");
  fs.writeFileSync(unsupported, relabelTransferSyntax(bytes, "1.2.840.10008.1.2.4.51"));

  return { notDicom, truncated, corrupt, unsupported };
}

/* Rebuild the file meta group with a different TransferSyntaxUID. The UID is a
   different length than the original, so the group length must be recomputed —
   patching the value in place would leave an unparseable header and prove
   nothing about the transfer-syntax refusal. */
function relabelTransferSyntax(bytes, uid){
  const start = 132;
  assert.equal(bytes.toString("ascii", 128, 132), "DICM", "the reference object should have a DICM preamble");
  assert.equal(bytes.readUInt32LE(start), 0x00000002, "file meta should begin with (0002,0000)");
  const metaEnd = start + 12 + bytes.readUInt32LE(start + 8);

  const long = new Set(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UN", "UR", "UT"]);
  const elements = [];
  let at = start + 12;
  while (at < metaEnd){
    const group = bytes.readUInt16LE(at), element = bytes.readUInt16LE(at + 2);
    const vr = bytes.toString("ascii", at + 4, at + 6);
    const headLength = long.has(vr) ? 12 : 8;
    const length = long.has(vr) ? bytes.readUInt32LE(at + 8) : bytes.readUInt16LE(at + 6);
    let value = bytes.subarray(at + headLength, at + headLength + length);
    if (group === 0x0002 && element === 0x0010){
      const padded = uid.length % 2 ? uid + "\0" : uid;
      value = Buffer.from(padded, "ascii");
    }
    const head = Buffer.alloc(headLength);
    head.writeUInt16LE(group, 0); head.writeUInt16LE(element, 2); head.write(vr, 4, 2, "ascii");
    if (headLength === 12) head.writeUInt32LE(value.length, 8); else head.writeUInt16LE(value.length, 6);
    elements.push(Buffer.concat([head, value]));
    at += headLength + length;
  }
  const meta = Buffer.concat(elements);
  const groupLength = Buffer.alloc(12);
  groupLength.writeUInt16LE(0x0002, 0); groupLength.writeUInt16LE(0x0000, 2);
  groupLength.write("UL", 4, 2, "ascii"); groupLength.writeUInt16LE(4, 6);
  groupLength.writeUInt32LE(meta.length, 8);
  return Buffer.concat([bytes.subarray(0, start), groupLength, meta, bytes.subarray(metaEnd)]);
}

async function main(){
  session = await launch({ port: 8138 });
  const { evaluate, setFiles } = session;

  /* Drive the real file input and wait for the load job to settle. Returns the
     honest end state whether the import succeeded or was refused. */
  const importFiles = async files => {
    await evaluate(`window.__before = { series:S.seriesList, jobId:loadJobId }; true`);
    await setFiles("#fFiles", files);
    // Key off the load-job counter, not the status text: two refused imports can
    // legitimately produce the same message, and a text diff would hang.
    return evaluate(`new Promise(resolve => {
      const started = performance.now();
      const settled = () => loadJobId !== __before.jobId && activeLoadJob === null;
      const report = timedOut => resolve({
        timedOut,
        status: $("status").textContent,
        seriesCount: S.seriesList.length,
        changed: S.seriesList !== __before.series,
        series: S.seriesList.map(s => ({
          ts:s.ts, modality:s.modality, color:!!s.color, slices:s.slices.length, slabs:s.slabs
        })),
        active: S.vol ? {
          nx:S.nx, ny:S.ny, nz:S.nz,
          sx:+S.sx.toFixed(6), sy:+S.sy.toFixed(6), sz:+S.sz.toFixed(6),
          minV:S.minV, maxV:S.maxV, slope:S.slope, intercept:S.intercept,
          color:!!S.volC,
          // FNV-1a over the decoded luminance volume: any decoder disagreement
          // between transfer syntaxes changes this value.
          checksum:(() => {
            let h = 0x811c9dc5;
            for (let i = 0; i < S.vol.length; i++){
              h ^= S.vol[i] & 0xffff;
              h = Math.imul(h, 0x01000193) >>> 0;
            }
            return h;
          })()
        } : null
      });
      const poll = () => {
        if (settled()) return report(false);
        if (performance.now() - started > 60000) return report(true);
        setTimeout(poll, 60);
      };
      poll();
    })`, true);
  };

  const results = {};

  // ---- Lossless transfer-syntax parity -----------------------------------
  const reference = await importFiles(listing("REF"));
  assert.equal(reference.timedOut, false, `uncompressed reference should import: ${reference.status}`);
  assert(reference.active, `uncompressed reference should produce a volume: ${reference.status}`);
  assert.equal(reference.active.nz, listing("REF").length, "every reference slice should reach the volume");
  results.reference = reference.active;

  const codecs = [
    { dir:"JPLL", ts:"1.2.840.10008.1.2.4.70", label:"JPEG Lossless SV1" },
    { dir:"JLS",  ts:"1.2.840.10008.1.2.4.80", label:"JPEG-LS lossless" },
    { dir:"J2K",  ts:"1.2.840.10008.1.2.4.90", label:"JPEG 2000 lossless" },
    { dir:"RLE",  ts:"1.2.840.10008.1.2.5",    label:"RLE lossless" }
  ];
  results.codecs = [];
  for (const codec of codecs){
    const run = await importFiles(listing(codec.dir));
    assert.equal(run.timedOut, false, `${codec.label} should import: ${run.status}`);
    assert(run.active, `${codec.label} should produce a volume: ${run.status}`);
    assert.equal(run.series[0].ts, codec.ts, `${codec.label} series should report its actual transfer syntax`);
    assert.deepEqual(
      [run.active.nx, run.active.ny, run.active.nz],
      [reference.active.nx, reference.active.ny, reference.active.nz],
      `${codec.label} should decode to the reference dimensions`
    );
    // The decisive assertion: a lossless codec that disagrees with the
    // uncompressed original by a single voxel changes the checksum.
    assert.equal(run.active.checksum, reference.active.checksum,
      `${codec.label} should decode bit-identically to the uncompressed reference`);
    assert.equal(run.active.minV, reference.active.minV, `${codec.label} value range should match the reference`);
    assert.equal(run.active.maxV, reference.active.maxV, `${codec.label} value range should match the reference`);
    results.codecs.push({ label:codec.label, checksum:run.active.checksum });
  }

  // ---- Color objects ------------------------------------------------------
  const colorRun = await importFiles(listing("RGB"));
  assert.equal(colorRun.timedOut, false, `color objects should import: ${colorRun.status}`);
  const colorSeries = colorRun.series.filter(s => s.color);
  assert(colorSeries.length >= 1, `color objects should be reported as color series: ${JSON.stringify(colorRun.series)}`);

  const colorChecks = await evaluate(`(async () => {
    const out = [];
    for (let i = 0; i < S.seriesList.length; i++){
      if (!S.seriesList[i].color) continue;
      await loadSeries(i);
      const n = S.nx*S.ny*S.nz;
      let chromatic = 0, opaque = true, lit = 0;
      for (let p = 0; p < n; p++){
        const o = p*4, r = S.volC[o], g = S.volC[o+1], b = S.volC[o+2];
        if (S.volC[o+3] !== 255) opaque = false;
        if (r !== g || g !== b) chromatic++;
        if (r || g || b) lit++;
      }
      out.push({
        photometric:(S.seriesList[i].slices[0].ds.string("x00280004")||"").trim(),
        nx:S.nx, ny:S.ny, nz:S.nz,
        hasRGBA:!!S.volC, opaque,
        chromaticFraction:+(chromatic/n).toFixed(4),
        litFraction:+(lit/n).toFixed(4),
        roiDisabled:$("roiBtn").disabled
      });
    }
    return out;
  })()`, true);
  assert(colorChecks.length >= 1, "at least one color series should be selectable");
  const photometrics = colorChecks.map(c => c.photometric);
  for (const check of colorChecks){
    assert.equal(check.hasRGBA, true, `${check.photometric} should keep an RGBA volume alongside luminance`);
    assert.equal(check.opaque, true, `${check.photometric} RGBA alpha should be fully opaque`);
    assert(check.litFraction > 0.05, `${check.photometric} should decode to non-empty pixels`);
    // A YBR object decoded as if it were grayscale collapses to r===g===b
    // everywhere; a real conversion leaves genuine chroma behind.
    assert(check.chromaticFraction > 0.01,
      `${check.photometric} should retain chroma after conversion (${check.chromaticFraction})`);
    assert.equal(check.roiDisabled, true, "ROI statistics should stay disabled on color volumes");
  }
  assert(photometrics.some(p => p.startsWith("YBR")),
    `the color set should include a YBR object: ${photometrics.join(", ")}`);
  results.color = colorChecks;

  // ---- Multiframe ---------------------------------------------------------
  const multiframeFiles = listing("MF");
  assert.equal(multiframeFiles.length, 1, "the multiframe fixture should be a single object");
  const multiframe = await importFiles(multiframeFiles);
  assert.equal(multiframe.timedOut, false, `multiframe object should import: ${multiframe.status}`);
  assert(multiframe.active, `multiframe object should produce a volume: ${multiframe.status}`);
  assert.equal(multiframe.seriesCount, 1, "one multiframe object should produce one series");
  assert(multiframe.active.nz > 1,
    `a multiframe object should expand to its frames, not a single slice (nz=${multiframe.active.nz})`);
  assert(multiframe.active.sz > 0, "multiframe through-plane spacing should be derived");
  results.multiframe = multiframe.active;

  // ---- Invalid input, over an already loaded study -------------------------
  const invalid = writeInvalidInputs();
  const cases = [
    { name:"non-DICOM file", files:[invalid.notDicom] },
    { name:"truncated object", files:[invalid.truncated] },
    { name:"corrupt pixel data", files:[invalid.corrupt] },
    { name:"unsupported transfer syntax", files:[invalid.unsupported] }
  ];
  const dicomdir = path.join(root, "DICOMDIR");
  if (fs.existsSync(dicomdir)) cases.push({ name:"DICOMDIR directory record", files:[dicomdir] });

  results.invalid = [];
  for (const testCase of cases){
    const before = await evaluate(`({ vol:!!S.vol, nz:S.nz, series:S.seriesList.length })`);
    const run = await importFiles(testCase.files);
    const after = await evaluate(`({
      vol:!!S.vol, nz:S.nz, series:S.seriesList.length,
      idle:activeLoadJob === null, status:$("status").textContent, page:APP.page
    })`);
    assert.equal(run.timedOut, false, `${testCase.name} should settle rather than hang`);
    assert.equal(after.idle, true, `${testCase.name} should release its load job`);
    assert(after.status.trim().length > 0, `${testCase.name} should surface an actionable status message`);
    assert.equal(after.vol, before.vol, `${testCase.name} should preserve the previously loaded study`);
    assert.equal(after.nz, before.nz, `${testCase.name} should not disturb the active volume`);
    assert.equal(after.series, before.series, `${testCase.name} should not disturb the series inventory`);
    assert.equal(after.page, "viewer", `${testCase.name} should leave the viewer reachable`);
    results.invalid.push({ name:testCase.name, status:after.status.split("\n")[0] });
  }
  const unsupportedStatus = results.invalid.find(r => r.name === "unsupported transfer syntax").status;
  assert(/transfer syntax/i.test(unsupportedStatus),
    `an unsupported syntax should be named as such, not reported as a generic failure: ${unsupportedStatus}`);

  // ---- Whole-study preflight against the real set --------------------------
  const wholeStudy = listing("REF").concat(listing("JPLL"), listing("JLS"), listing("J2K"), listing("RLE"));
  const combined = await importFiles(wholeStudy);
  assert.equal(combined.timedOut, false, `the combined study should import: ${combined.status}`);
  assert(combined.active, `the combined study should produce a volume: ${combined.status}`);
  assert(combined.seriesCount >= 2,
    `distinct re-encodings should present as separate series (${combined.seriesCount})`);
  const preflight = await evaluate(`(() => {
    const groups = new Map(S.seriesList.map((s, i) => [String(i), s.slices]));
    const input = ${wholeStudy.reduce((n, f) => n + fs.statSync(f).size, 0)};
    const real = studyMemoryPreflight(groups, input);
    const near = studyMemoryPreflight(groups, real.limitBytes);
    return {
      safe:real.safe, total:real.totalBytes, limit:real.limitBytes,
      decoded:real.decodedBytes, proxy:real.proxyBytes, input:real.inputBytes,
      nearLimitSafe:near.safe
    };
  })()`);
  assert.equal(preflight.safe, true, "a study that imported successfully must also pass preflight");
  assert(preflight.decoded > 0 && preflight.proxy > 0, "preflight should account for decoded voxels and GPU proxies");
  assert(preflight.total <= preflight.limit, "a safe verdict must respect the reported limit");
  assert.equal(preflight.nearLimitSafe, false,
    "the same study at the memory limit should be refused before decoding");
  results.preflight = preflight;

  const gl = await evaluate(`R3 ? R3.diagnostics() : null`);
  if (gl) assert.equal(gl.glError, 0, `no WebGL errors should remain after the pass: ${JSON.stringify(gl)}`);

  session.close();
  const mb = bytes => `${(bytes/1048576).toFixed(1)} MB`;
  console.log("PASS modality breadth");
  console.log(`  reference volume  ${results.reference.nx}x${results.reference.ny}x${results.reference.nz}`
    + ` checksum ${results.reference.checksum}`);
  console.log(`  lossless parity   ${results.codecs.map(c => c.label).join(", ")} — all bit-identical`);
  console.log(`  color             ${results.color.map(c => `${c.photometric} ${c.nx}x${c.ny}x${c.nz} (${c.chromaticFraction} chroma)`).join(", ")}`);
  console.log(`  multiframe        ${results.multiframe.nz} frames, ${results.multiframe.sz} mm spacing`);
  console.log(`  invalid input     ${results.invalid.length} cases refused with the active study intact`);
  console.log(`  preflight         ${mb(preflight.total)} of ${mb(preflight.limit)}`
    + ` (decoded ${mb(preflight.decoded)}, proxies ${mb(preflight.proxy)})`);
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
}).finally(async () => {
  await session?.dispose();
  fs.rmSync(scratch, { recursive:true, force:true, maxRetries:3, retryDelay:100 });
});
