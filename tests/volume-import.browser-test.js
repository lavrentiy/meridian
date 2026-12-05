"use strict";

/* Non-DICOM and industrial-data regressions.

   1. DICONDE-style CT: unsigned 16-bit pixels using the full 0–65535 range and
      Rescale Type "US". Before the fix those voxels wrapped negative in the
      Int16 volume, and the series was offered HU windows it is not calibrated
      for. A medical-style control (no Rescale Type, small values) must keep its
      HU presets and its stored values untouched.
   2. The TIFF / raw / MetaImage importer (src/volume-import.js), driven through
      the real file input and the real confirmation dialog, across byte orders,
      sample types, compressions (none, LZW, Deflate, PackBits, predictor 2),
      BigTIFF, headered raw files, and compressed .mha.

   Every fixture is generated per run by an encoder written here, independent of
   the decoder under test, and contains no patient or scan data. Expected voxel
   values come from the same closed-form functions that wrote them. */

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");
const { launch } = require("./harness.js");

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "meridian-import-"));
const out = name => path.join(fixture, name);

/* ---------------- DICOM writer (explicit VR LE) ---------------- */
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

const DN = 16, DZ = 6;
const diconde = (x, y, z) => 1000 + x*2900 + y*700 + z*300;   // 1000 … 65,500: crosses 32767
const medical = (x, y, z) => 1024 + x*10 + y*5 + z;            // ≤ 1,250: an ordinary 12-bit CT
let uidSeq = 0;
function writeCT(name, value, rescaleType){
  const dir = out(name); fs.mkdirSync(dir);
  const uid = `1.2.826.0.1.3680043.10.5432.20261205.${++uidSeq}`;
  const metaBody = Buffer.concat([
    explicit(0x00020001, "OB", Buffer.from([0, 1])),
    explicit(0x00020002, "UI", "1.2.840.10008.5.1.4.1.1.2"),
    explicit(0x00020003, "UI", `${uid}.1`),
    explicit(0x00020010, "UI", "1.2.840.10008.1.2.1"),
    explicit(0x00020012, "UI", "1.2.826.0.1.3680043.10.5432")
  ]);
  const meta = Buffer.concat([us(0x00020000, metaBody.length), metaBody]);
  for (let z = 0; z < DZ; z++){
    const pixels = Buffer.alloc(DN*DN*2);
    for (let y = 0; y < DN; y++) for (let x = 0; x < DN; x++) pixels.writeUInt16LE(value(x, y, z), 2*(x + DN*y));
    const dataset = Buffer.concat([
      explicit(0x00080016, "UI", "1.2.840.10008.5.1.4.1.1.2"),
      explicit(0x00080018, "UI", `${uid}.${z + 1}`),
      explicit(0x00080060, "CS", "CT"),
      explicit(0x0008103e, "LO", `Meridian synthetic ${name}`),
      explicit(0x00100010, "PN", "Synthetic^Component"),
      explicit(0x0020000d, "UI", `${uid}.study`),
      explicit(0x0020000e, "UI", uid),
      explicit(0x00200011, "IS", "1"),
      explicit(0x00200013, "IS", String(z + 1)),
      explicit(0x00200032, "DS", `0\\0\\${z*0.5}`),
      explicit(0x00200037, "DS", "1\\0\\0\\0\\1\\0"),
      us(0x00280002, 1), explicit(0x00280004, "CS", "MONOCHROME2"),
      us(0x00280010, DN), us(0x00280011, DN), explicit(0x00280030, "DS", "0.5\\0.5"),
      us(0x00280100, 16), us(0x00280101, value === diconde ? 16 : 12), us(0x00280102, value === diconde ? 15 : 11),
      us(0x00280103, 0),
      explicit(0x00281052, "DS", "0"), explicit(0x00281053, "DS", "1"),
      ...(rescaleType ? [explicit(0x00281054, "LO", rescaleType)] : []),
      explicit(0x7fe00010, "OW", pixels)
    ]);
    fs.writeFileSync(path.join(dir, `s${z}.dcm`), Buffer.concat([Buffer.alloc(128), Buffer.from("DICM"), meta, dataset]));
  }
  return fs.readdirSync(dir).map(f => path.join(dir, f));
}

/* ---------------- TIFF writer ---------------- */
const SAMPLE = {
  uint8:  { bytes:1, bits:8,  fmt:1, w:(b,o,v,le) => b.writeUInt8(v, o) },
  uint16: { bytes:2, bits:16, fmt:1, w:(b,o,v,le) => le ? b.writeUInt16LE(v, o) : b.writeUInt16BE(v, o) },
  int16:  { bytes:2, bits:16, fmt:2, w:(b,o,v,le) => le ? b.writeInt16LE(v, o) : b.writeInt16BE(v, o) },
  float32:{ bytes:4, bits:32, fmt:3, w:(b,o,v,le) => le ? b.writeFloatLE(v, o) : b.writeFloatBE(v, o) },
  int32:  { bytes:4, bits:32, fmt:2, w:(b,o,v,le) => le ? b.writeInt32LE(v, o) : b.writeInt32BE(v, o) }
};
function samples(type, w, h, le, fn){
  const T = SAMPLE[type], b = Buffer.alloc(w*h*T.bytes);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) T.w(b, (y*w + x)*T.bytes, fn(x, y), le);
  return b;
}
/* Horizontal differencing (predictor 2) over integer samples, in file byte order. */
function predict(buf, type, w, h, le){
  const T = SAMPLE[type], b = Buffer.from(buf);
  const rd = o => T.bytes === 1 ? b.readUInt8(o) : le ? b.readUInt16LE(o) : b.readUInt16BE(o);
  for (let y = 0; y < h; y++) for (let x = w - 1; x > 0; x--){
    const o = (y*w + x)*T.bytes, p = o - T.bytes;
    const d = (rd(o) - rd(p)) & (T.bytes === 1 ? 0xff : 0xffff);
    if (T.bytes === 1) b.writeUInt8(d, o); else if (le) b.writeUInt16LE(d, o); else b.writeUInt16BE(d, o);
  }
  return b;
}
/* TIFF LZW encoder (MSB-first, ClearCode/EOI, early change) — libtiff-compatible. */
function lzw(data){
  const outBytes = [];
  let acc = 0, nbits = 0, width = 9;
  const put = code => {
    acc = (acc << width) | code; nbits += width;
    while (nbits >= 8){ outBytes.push((acc >>> (nbits - 8)) & 0xff); nbits -= 8; }
    acc &= (1 << nbits) - 1;
  };
  let dict = new Map(), next = 258;
  const reset = () => { dict = new Map(); for (let i = 0; i < 256; i++) dict.set(String.fromCharCode(i), i); next = 258; width = 9; };
  reset(); put(256);
  let w = "";
  for (const byte of data){
    const c = String.fromCharCode(byte), wc = w + c;
    if (dict.has(wc)){ w = wc; continue; }
    put(dict.get(w));
    dict.set(wc, next++);
    if (next + 1 > (1 << width) && width < 12) width++;   // early change
    if (next >= 4093){ put(256); reset(); }
    w = c;
  }
  if (w) put(dict.get(w));
  // The decoder adds one more entry than the encoder before reading EOI.
  if (next + 2 > (1 << width) && width < 12) width++;
  put(257);
  if (nbits) outBytes.push((acc << (8 - nbits)) & 0xff);
  return Buffer.from(outBytes);
}
function packbits(data){
  const o = [];
  for (let i = 0; i < data.length;){
    let run = 1;
    while (i + run < data.length && data[i + run] === data[i] && run < 128) run++;
    if (run > 1){ o.push((257 - run) & 0xff, data[i]); i += run; continue; }
    let lit = 1;
    // extend the literal until the next two bytes start a run
    while (i + lit < data.length && lit < 128 && !(i + lit + 1 < data.length && data[i + lit] === data[i + lit + 1])) lit++;
    o.push(lit - 1, ...data.subarray(i, i + lit)); i += lit;
  }
  return Buffer.from(o);
}
const COMPRESS = { none:1, lzw:5, deflate:8, packbits:32773 };
/* pages: [{ type, w, h, fn }]; options: { le, big, compression, predictor, desc, xres } */
function writeTiff(file, pages, { le = true, big = false, compression = "none", predictor = 1, desc = null, xres = null } = {}){
  const chunks = []; let size = big ? 16 : 8;
  const append = buf => { const at = size; chunks.push(buf); size += buf.length; if (size % 2){ chunks.push(Buffer.alloc(1)); size++; } return at; };
  const u16 = v => { const b = Buffer.alloc(2); le ? b.writeUInt16LE(v) : b.writeUInt16BE(v); return b; };
  const u32 = v => { const b = Buffer.alloc(4); le ? b.writeUInt32LE(v) : b.writeUInt32BE(v); return b; };
  const u64 = v => { const b = Buffer.alloc(8); le ? b.writeBigUInt64LE(BigInt(v)) : b.writeBigUInt64BE(BigInt(v)); return b; };
  const head = Buffer.alloc(big ? 16 : 8);
  head.write(le ? "II" : "MM", 0, "ascii");
  const ifdOffsets = [];
  const nextPointerAt = [];
  for (const [pi, p] of pages.entries()){
    let data = samples(p.type, p.w, p.h, le, p.fn);
    if (predictor === 2) data = predict(data, p.type, p.w, p.h, le);
    data = compression === "lzw" ? lzw(data) : compression === "deflate" ? zlib.deflateSync(data)
      : compression === "packbits" ? packbits(data) : data;
    const dataAt = append(data);
    const T = SAMPLE[p.type];
    const entries = [
      [256, 4, [p.w]], [257, 4, [p.h]], [258, 3, [T.bits]], [259, 3, [COMPRESS[compression]]], [262, 3, [1]],
      ...(pi === 0 && desc ? [[270, 2, desc]] : []),
      [273, big ? 16 : 4, [dataAt]], [277, 3, [1]], [278, 4, [p.h]], [279, big ? 16 : 4, [data.length]],
      ...(xres ? [[282, 5, [xres]], [283, 5, [xres]], [296, 3, [1]]] : []),
      ...(predictor === 2 ? [[317, 3, [2]]] : []),
      [339, 3, [T.fmt]]
    ];
    const encode = (type, vals) => type === 2 ? Buffer.from(vals + "\0", "latin1")
      : Buffer.concat(vals.map(v => type === 3 ? u16(v) : type === 4 ? u32(v) : type === 16 ? u64(v)
        : type === 5 ? Buffer.concat([u32(Math.round(v*1000)), u32(1000)]) : null));
    const slot = big ? 8 : 4;
    const encoded = entries.map(([tag, type, vals]) => ({ tag, type, count: type === 2 ? vals.length + 1 : vals.length, bytes: encode(type, vals) }));
    for (const e of encoded) if (e.bytes.length > slot) e.at = append(e.bytes);
    const ifd = Buffer.concat([
      big ? u64(encoded.length) : u16(encoded.length),
      ...encoded.map(e => Buffer.concat([u16(e.tag), u16(e.type), big ? u64(e.count) : u32(e.count),
        e.at !== undefined ? (big ? u64(e.at) : u32(e.at)) : Buffer.concat([e.bytes, Buffer.alloc(slot - e.bytes.length)])])),
      big ? u64(0) : u32(0)
    ]);
    const ifdAt = append(ifd);
    ifdOffsets.push(ifdAt);
    nextPointerAt.push(ifdAt + ifd.length - slot);
  }
  if (big){ u16(43).copy(head, 2); u16(8).copy(head, 4); u16(0).copy(head, 6); u64(ifdOffsets[0]).copy(head, 8); }
  else { u16(42).copy(head, 2); u32(ifdOffsets[0]).copy(head, 4); }
  const file_ = Buffer.concat([head, ...chunks]);
  for (let i = 0; i < pages.length - 1; i++) (big ? u64(ifdOffsets[i+1]) : u32(ifdOffsets[i+1])).copy(file_, nextPointerAt[i]);
  fs.writeFileSync(file, file_);
  return file;
}

/* ---------------- fixtures ---------------- */
// B: six single-page uint16 LE TIFFs, Deflate + predictor 2, ImageJ spacing.
const TW = 20, TH = 14, TZ = 6;
const tiffA = (x, y, z) => (x*2400 + y*900 + z*1500) % 65536;           // up to ~59,000
const stackFiles = Array.from({ length:TZ }, (_, z) => writeTiff(out(`stack_${z + 1}.tif`),
  [{ type:"uint16", w:TW, h:TH, fn:(x, y) => tiffA(x, y, z) }],
  { le:true, compression:"deflate", predictor:2, desc:"ImageJ=1.54f\nimages=6\nslices=6\nunit=mm\nspacing=0.8\n", xres:2 }));
// C: one BigTIFF, big-endian, float32, 5 pages, uncompressed.
const tiffF = (x, y, z) => Math.fround(Math.sin(x*0.3)*12.5 + y*0.125 - z*3.25);
const bigTiff = writeTiff(out("recon_float.tif"),
  Array.from({ length:5 }, (_, z) => ({ type:"float32", w:12, h:9, fn:(x, y) => tiffF(x, y, z) })), { le:false, big:true });
// D: multi-page uint8 LZW (+ predictor 2) and multi-page int16 PackBits.
const tiffL = (x, y, z) => (x*17 + y*29 + z*53) & 0xff;
const lzwTiff = writeTiff(out("lzw8.tif"),
  Array.from({ length:4 }, (_, z) => ({ type:"uint8", w:40, h:30, fn:(x, y) => tiffL(x, y, z) })), { compression:"lzw", predictor:2 });
const tiffP = (x, y, z) => (x < 8 ? -1200 : 300) + z*7 + (y % 3);
const packTiff = writeTiff(out("pack16.tif"),
  Array.from({ length:3 }, (_, z) => ({ type:"int16", w:24, h:10, fn:(x, y) => tiffP(x, y, z) })), { le:false, compression:"packbits" });
// E: headered raw int16 big-endian; dimensions and type only in the name.
const RX = 12, RY = 10, RZ = 7, RHEAD = 64;
const rawV = (x, y, z) => -3000 + x*111 + y*37 + z*400;
const rawFile = out(`part_${RX}x${RY}x${RZ}_int16.raw`);
{ const b = Buffer.alloc(RHEAD + RX*RY*RZ*2, 0xab);
  for (let z = 0; z < RZ; z++) for (let y = 0; y < RY; y++) for (let x = 0; x < RX; x++)
    b.writeInt16BE(rawV(x, y, z), RHEAD + 2*((z*RY + y)*RX + x));
  fs.writeFileSync(rawFile, b); }
// F: .mhd + .raw, int32 with a range wider than 16 bits.
const MX = 10, MY = 8, MZ = 5;
const mhdV = (x, y, z) => -100000 + x*20000 + y*3000 + z*7;
{ const b = Buffer.alloc(MX*MY*MZ*4);
  for (let z = 0; z < MZ; z++) for (let y = 0; y < MY; y++) for (let x = 0; x < MX; x++) b.writeInt32LE(mhdV(x, y, z), 4*((z*MY + y)*MX + x));
  fs.writeFileSync(out("vol_data.raw"), b);
  fs.writeFileSync(out("vol.mhd"), `ObjectType = Image\nNDims = 3\nDimSize = ${MX} ${MY} ${MZ}\nElementType = MET_INT\nElementSpacing = 0.25 0.25 0.4\nBinaryData = True\nBinaryDataByteOrderMSB = False\nElementDataFile = vol_data.raw\n`); }
// G: single-file .mha, zlib-compressed uint16.
const AX = 9, AY = 9, AZ = 4;
const mhaV = (x, y, z) => 40000 + x*100 - y*50 + z*1000;
{ const b = Buffer.alloc(AX*AY*AZ*2);
  for (let z = 0; z < AZ; z++) for (let y = 0; y < AY; y++) for (let x = 0; x < AX; x++) b.writeUInt16LE(mhaV(x, y, z), 2*((z*AY + y)*AX + x));
  const body = zlib.deflateSync(b);
  fs.writeFileSync(out("scan.mha"), Buffer.concat([Buffer.from(`ObjectType = Image\nNDims = 3\nDimSize = ${AX} ${AY} ${AZ}\nElementType = MET_USHORT\nElementSpacing = 0.1 0.1 0.1\nCompressedData = True\nCompressedDataSize = ${body.length}\nElementDataFile = LOCAL\n`), body])); }

const dicondeFiles = writeCT("diconde", diconde, "US");
const medicalFiles = writeCT("medical", medical, null);

/* ---------------- browser driving ---------------- */
let session;
const until = (expr, ms = 30000) => `new Promise(resolve => {
  const started = performance.now();
  const poll = () => {
    let v; try { v = (${expr}); } catch { v = false; }
    if (v) return resolve(v);
    if (performance.now() - started > ${ms}) return resolve({ timedOut:true, status:$("status").textContent });
    setTimeout(poll, 50);
  };
  poll();
})`;

/* Read the loaded volume's rescaled values at chosen voxels. */
const probe = points => `(() => ({
  nx:S.nx, ny:S.ny, nz:S.nz, sx:S.sx, sy:S.sy, sz:S.sz,
  slope:S.slope, intercept:S.intercept, offset:S.storageOffset,
  modality:S.seriesList[S.curIdx].modality, hu:isCTVolume(), desc:S.seriesList[S.curIdx].desc,
  presets:[...$("preset").options].map(o => o.value),
  values:${JSON.stringify(points)}.map(([x,y,z]) => S.vol[z*S.nx*S.ny + y*S.nx + x]*S.slope + S.intercept)
}))()`;

function points(nx, ny, nz){
  const p = [];
  for (const z of [0, nz - 1, nz >> 1]) for (const [x, y] of [[0,0],[nx-1,0],[0,ny-1],[nx-1,ny-1],[nx>>1,ny>>1],[1,2]]) p.push([x, y, z]);
  return p;
}

async function loadDicom(files){
  await session.evaluate(`window.__job = loadJobId; true`);
  await session.setFiles("#fFiles", files);
  const r = await session.evaluate(until(`loadJobId !== __job && activeLoadJob === null && S.vol`), true);
  assert(!r.timedOut, `DICOM load timed out: ${r.status}`);
}

/* Import through the dialog. `fill` overrides dialog fields; returns what the
   dialog was prefilled with. */
async function importVolume(files, fill = {}){
  await session.evaluate(`window.__job = loadJobId; window.__seriesBefore = S.seriesList; true`);
  await session.setFiles("#fFiles", files);
  const shown = await session.evaluate(until(`$("volImport").open && {
    nx:$("viNx").value, ny:$("viNy").value, nz:$("viNz").value, type:$("viType").value,
    endian:$("viEndian").value, header:$("viHeader").value,
    sx:$("viSx").value, sy:$("viSy").value, sz:$("viSz").value,
    layoutLocked:$("viNx").disabled, source:$("viSource").textContent }`), true);
  assert(!shown.timedOut, `the import dialog never opened: ${shown.status}`);
  await session.evaluate(`(() => {
    for (const [id, v] of Object.entries(${JSON.stringify(fill)})) $(id).value = v;
    $("viImport").click(); return true; })()`);
  const done = await session.evaluate(until(`S.seriesList !== __seriesBefore && activeLoadJob === null && S.vol`), true);
  assert(!done.timedOut, `import did not finish: ${done.status}`);
  return shown;
}

function checkValues(label, got, fn, pts, tol = 0){
  pts.forEach(([x, y, z], i) => {
    const want = fn(x, y, z), have = got.values[i];
    assert(Math.abs(have - want) <= tol, `${label}: voxel ${x},${y},${z} should be ${want}, got ${have} (tol ${tol})`);
  });
}

async function main(){
  session = await launch({ port:8143 });
  const report = [];

  // ---- 1. DICONDE-style full-range unsigned CT, Rescale Type US ----
  await loadDicom(dicondeFiles);
  let pts = points(DN, DN, DZ);
  let got = await session.evaluate(probe(pts));
  checkValues("DICONDE full-range uint16", got, diconde, pts);
  assert.equal(got.offset, 32768, "full-range unsigned data should be stored re-centred");
  assert.equal(got.hu, false, "a CT with Rescale Type US must not be treated as Hounsfield");
  assert(!got.presets.some(p => p.startsWith("ct:")), `no HU window presets for Rescale Type US: ${got.presets}`);
  const info = await session.evaluate(`(() => { toggleInfo(true); const h = $("infoPanel").innerHTML; toggleInfo(false); return h; })()`);
  assert(!/<dt>rescale<\/dt>/.test(info), "the info panel should report the file's own (identity) rescale, not the storage offset");
  assert(/<dt>rescale type<\/dt><dd>US<\/dd>/.test(info), "the info panel should show Rescale Type");
  report.push(`DICONDE CT      ${DN}×${DN}×${DZ} uint16 to 65,500 exact; no HU presets (Rescale Type US)`);

  // ---- control: ordinary medical CT is unchanged ----
  await loadDicom(medicalFiles);
  got = await session.evaluate(probe(pts));
  checkValues("medical control", got, medical, pts);
  assert.equal(got.offset, 0, "an in-range volume must keep its stored values");
  assert.equal(got.intercept, 0, "an in-range volume must keep its DICOM intercept");
  assert.equal(got.hu, true, "a CT without Rescale Type is Hounsfield");
  assert(got.presets.includes("ct:bone"), "HU presets must remain for medical CT");
  report.push(`medical control stored values and HU presets unchanged`);

  // ---- 2a. TIFF stack: Deflate + predictor, ImageJ spacing ----
  let shown = await importVolume(stackFiles);
  assert.equal(shown.layoutLocked, true, "TIFF layout comes from the file and must not be editable");
  assert.equal(+shown.sx, 0.5, `ImageJ XResolution should prefill 0.5 mm (${shown.sx})`);
  assert.equal(+shown.sz, 0.8, `ImageJ spacing should prefill 0.8 mm (${shown.sz})`);
  pts = points(TW, TH, TZ);
  got = await session.evaluate(probe(pts));
  assert.deepEqual([got.nx, got.ny, got.nz], [TW, TH, TZ]);
  assert.deepEqual([got.sx, got.sy, got.sz], [0.5, 0.5, 0.8]);
  checkValues("TIFF stack uint16", got, tiffA, pts);
  assert.equal(got.modality, "OT"); assert.equal(got.hu, false);
  assert(/TIFF import/.test(got.desc), `the series should say it was imported: ${got.desc}`);
  report.push(`TIFF stack      ${TZ} files, uint16 Deflate+predictor, exact; ImageJ voxel size prefilled`);

  // ---- 2b. BigTIFF, big-endian float32 ----
  await importVolume([bigTiff], { viSx:"0.2", viSy:"0.2", viSz:"0.3" });
  pts = points(12, 9, 5);
  got = await session.evaluate(probe(pts));
  let lo = Infinity, hi = -Infinity;
  for (let z = 0; z < 5; z++) for (let y = 0; y < 9; y++) for (let x = 0; x < 12; x++){ const v = tiffF(x, y, z); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  const step = (hi - lo)/65535;
  checkValues("BigTIFF float32", got, tiffF, pts, step/2 + 1e-9);
  assert(/quantized to 16 bit, step/.test(got.desc), `float import must state its quantization: ${got.desc}`);
  assert.deepEqual([got.sx, got.sz], [0.2, 0.3]);
  report.push(`BigTIFF         big-endian float32, within half a quantization step (${step.toExponential(2)})`);

  // ---- 2c. LZW uint8, PackBits int16 ----
  await importVolume([lzwTiff]);
  pts = points(40, 30, 4);
  checkValues("LZW uint8", await session.evaluate(probe(pts)), tiffL, pts);
  await importVolume([packTiff]);
  pts = points(24, 10, 3);
  checkValues("PackBits int16", await session.evaluate(probe(pts)), tiffP, pts);
  report.push(`TIFF codecs     LZW+predictor uint8 and big-endian PackBits int16, exact`);

  // ---- 2d. headered raw, layout from the name ----
  shown = await importVolume([rawFile], { viEndian:"big", viSx:"0.1", viSy:"0.1", viSz:"0.1", viUnit:"mm" });
  assert.deepEqual([+shown.nx, +shown.ny, +shown.nz, shown.type], [RX, RY, RZ, "int16"], "raw layout should be prefilled from the file name");
  assert.equal(+shown.header, RHEAD, "the header size should be inferred from the file size");
  pts = points(RX, RY, RZ);
  checkValues("raw int16 BE", await session.evaluate(probe(pts)), rawV, pts);
  report.push(`raw            ${RX}×${RY}×${RZ} int16 BE, layout and ${RHEAD}-byte header inferred from name and size`);

  // ---- 2e. MetaImage pair (int32 wider than 16 bits) and compressed .mha ----
  shown = await importVolume([out("vol.mhd"), out("vol_data.raw")]);
  assert.deepEqual([+shown.sx, +shown.sy, +shown.sz], [0.25, 0.25, 0.4], "ElementSpacing should prefill the voxel size");
  pts = points(MX, MY, MZ);
  got = await session.evaluate(probe(pts));
  const mStep = (mhdV(MX-1, MY-1, MZ-1) - mhdV(0, 0, 0))/65535;
  checkValues("MetaImage int32", got, mhdV, pts, mStep/2 + 1e-6);
  await importVolume([out("scan.mha")]);
  pts = points(AX, AY, AZ);
  got = await session.evaluate(probe(pts));
  checkValues("compressed .mha uint16", got, mhaV, pts);
  assert.equal(got.offset, 32768, "full-range unsigned imports go through the same re-centred storage");
  report.push(`MetaImage      .mhd+.raw int32 (quantized, stated) and zlib .mha uint16, exact`);

  // ---- 3. a bad raw layout is refused in the dialog, not imported ----
  await session.evaluate(`window.__seriesBefore = S.seriesList; true`);
  await session.setFiles("#fFiles", [rawFile]);
  await session.evaluate(until(`$("volImport").open`), true);
  const refused = await session.evaluate(`(() => { $("viNz").value = "999"; $("viImport").click();
    return { open:$("volImport").open, error:$("viError").textContent }; })()`);
  assert.equal(refused.open, true, "an impossible layout must keep the dialog open");
  assert(/bytes but the file has/.test(refused.error), `the dialog should explain the size mismatch: ${refused.error}`);
  await session.evaluate(`$("viCancel").click(); true`);
  const kept = await session.evaluate(until(`activeLoadJob === null && { same:S.seriesList === __seriesBefore, status:$("status").textContent }`), true);
  assert.equal(kept.same, true, "cancelling an import must keep the open volume");
  report.push(`raw refusal     impossible layout refused in the dialog; cancel keeps the open volume`);

  console.log("PASS volume-import");
  for (const line of report) console.log(`  ${line}`);
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
}).finally(async () => {
  await session?.dispose();
  fs.rmSync(fixture, { recursive:true, force:true, maxRetries:3, retryDelay:100 });
});
