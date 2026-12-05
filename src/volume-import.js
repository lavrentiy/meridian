"use strict";
/* ============================================================
   Non-DICOM volume import — TIFF stacks, raw volumes, MetaImage
   ============================================================
   Industrial CT, micro-CT, and lab reconstructions usually leave the
   scanner as a TIFF stack, a headerless .raw/.vol, or an ITK MetaImage
   (.mhd + data file, or a single .mha), not as DICOM. This file reads
   those formats, asks the user to confirm the voxel geometry the files
   do not reliably carry, and then — exactly like the demo study — writes
   the volume out as real explicit-VR-little-endian DICOM Part 10 `File`
   objects and hands them to loadFiles(). Grouping, the memory preflight,
   decoding, geometry, windowing, and rendering therefore all run on the
   ordinary path; nothing injects a volume around it.

   Value fidelity:
     8/16-bit integers  stored exactly (unsigned 16-bit through the
                        full-range path in decodeVolume)
     32-bit integers,   linearly mapped onto the signed 16-bit range with
     float32/float64    RescaleSlope/Intercept carrying the true values.
                        Integer data spanning ≤ 65,535 values stays exact;
                        anything else is quantized, and the step is put in
                        the series description so it is never hidden.

   Geometry: imported volumes are written as a rigid, unrotated grid at the
   origin. Their plane labels (AXIAL/CORONAL/SAGITTAL) are only the volume's
   X/Y/Z axes; no anatomical orientation is implied. Modality is OT and Rescale
   Type is US, so HU presets are never offered.
   ============================================================ */

const VOLUME_FILE_RE = /\.(tiff?|raw|vol|mhd|mha)$/i;
const isVolumeFile = f => VOLUME_FILE_RE.test(f.name);
const extOf = name => (name.match(/\.([^.]+)$/) || ["", ""])[1].toLowerCase();
const baseName = name => name.replace(/\.[^.]+$/, "");
const naturalCompare = (a, b) => a.localeCompare(b, undefined, { numeric:true, sensitivity:"base" });

/* Sample types, keyed by the names the import dialog and MetaImage share. */
const VOXEL_TYPES = {
  uint8:   { bytes:1, array:Uint8Array,   get:"getUint8",   int:true  },
  int8:    { bytes:1, array:Int8Array,    get:"getInt8",    int:true  },
  uint16:  { bytes:2, array:Uint16Array,  get:"getUint16",  int:true  },
  int16:   { bytes:2, array:Int16Array,   get:"getInt16",   int:true  },
  uint32:  { bytes:4, array:Uint32Array,  get:"getUint32",  int:true  },
  int32:   { bytes:4, array:Int32Array,   get:"getInt32",   int:true  },
  float32: { bytes:4, array:Float32Array, get:"getFloat32", int:false },
  float64: { bytes:8, array:Float64Array, get:"getFloat64", int:false }
};
const HOST_LITTLE = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

/* Bytes → typed samples in host order, whatever the source byte order. */
function toSamples(bytes, type, littleEndian, count){
  const T = VOXEL_TYPES[type];
  if (bytes.length < count*T.bytes) throw new Error("The file ends before the volume it declares.");
  if (T.bytes === 1 || littleEndian === HOST_LITTLE){
    const copy = bytes.slice(0, count*T.bytes); // aligned, detached from the source buffer
    return new T.array(copy.buffer, 0, count);
  }
  const out = new T.array(count), dv = new DataView(bytes.buffer, bytes.byteOffset, count*T.bytes);
  for (let i = 0; i < count; i++) out[i] = dv[T.get](i*T.bytes, littleEndian);
  return out;
}

async function inflate(bytes, format="deflate"){
  if (typeof DecompressionStream === "undefined")
    throw new Error("This browser cannot decompress Deflate data (DecompressionStream is unavailable).");
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/* ---------------- TIFF (classic + BigTIFF) ---------------- */

const TIFF_TYPE_SIZE = { 1:1, 2:1, 3:2, 4:4, 5:8, 6:1, 7:1, 8:2, 9:4, 10:8, 11:4, 12:8, 16:8, 17:8, 18:8 };

function tiffLZW(src, expected){
  // TIFF LZW: MSB-first codes, 9–12 bits, ClearCode 256, EOI 257, "early change".
  const out = new Uint8Array(expected);
  let op = 0, bitPos = 0, width = 9, prev = null;
  let dict = [];
  const reset = () => { dict = []; for (let i = 0; i < 256; i++) dict[i] = [i]; dict[256] = dict[257] = null; width = 9; prev = null; };
  const read = () => {
    let code = 0;
    for (let i = 0; i < width; i++){
      const byte = src[(bitPos >> 3)];
      if (byte === undefined) return 257;
      code = (code << 1) | ((byte >> (7 - (bitPos & 7))) & 1);
      bitPos++;
    }
    return code;
  };
  const emit = seq => { for (let i = 0; i < seq.length && op < expected; i++) out[op++] = seq[i]; };
  reset();
  for (;;){
    const code = read();
    if (code === 257) break;
    if (code === 256){ reset(); continue; }
    let entry;
    if (code < dict.length && dict[code]) entry = dict[code];
    else if (prev && code === dict.length) entry = prev.concat(prev[0]);
    else throw new Error("Corrupt LZW data in TIFF strip.");
    emit(entry);
    if (prev) dict.push(prev.concat(entry[0]));
    prev = entry;
    if (dict.length + 1 >= (1 << width) && width < 12) width++;
    if (op >= expected) break;
  }
  return out;
}

function tiffPackBits(src, expected){
  const out = new Uint8Array(expected);
  let ip = 0, op = 0;
  while (ip < src.length && op < expected){
    const n = (src[ip++] << 24) >> 24;
    if (n >= 0){ for (let i = 0; i <= n && op < expected; i++) out[op++] = src[ip++]; }
    else if (n !== -128){ const b = src[ip++]; for (let i = 0; i < 1 - n && op < expected; i++) out[op++] = b; }
  }
  return out;
}

function parseTiffIFDs(bytes){
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const order = String.fromCharCode(bytes[0], bytes[1]);
  if (order !== "II" && order !== "MM") throw new Error("Not a TIFF file.");
  const le = order === "II";
  const magic = dv.getUint16(2, le);
  const big = magic === 43;
  if (magic !== 42 && !big) throw new Error("Not a TIFF file.");
  const u64 = o => { const v = dv.getBigUint64(o, le); if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("TIFF offset out of range."); return Number(v); };
  let next = big ? u64(8) : dv.getUint32(4, le);
  const ifds = [], seen = new Set();
  while (next && !seen.has(next)){
    seen.add(next);
    const count = big ? u64(next) : dv.getUint16(next, le);
    const entrySize = big ? 20 : 12, base = next + (big ? 8 : 2);
    const tags = {};
    for (let e = 0; e < count; e++){
      const o = base + e*entrySize;
      const tag = dv.getUint16(o, le), type = dv.getUint16(o+2, le);
      const n = big ? u64(o+4) : dv.getUint32(o+4, le);
      const size = TIFF_TYPE_SIZE[type];
      if (!size) continue;
      const inline = size*n <= (big ? 8 : 4);
      const at = inline ? o + (big ? 12 : 8) : (big ? u64(o+12) : dv.getUint32(o+8, le));
      const read = i => {
        const p = at + i*size;
        switch (type){
          case 1: case 7: return dv.getUint8(p);
          case 6: return dv.getInt8(p);
          case 3: return dv.getUint16(p, le);
          case 8: return dv.getInt16(p, le);
          case 4: return dv.getUint32(p, le);
          case 9: return dv.getInt32(p, le);
          case 5: return dv.getUint32(p, le) / (dv.getUint32(p+4, le) || 1);
          case 10: return dv.getInt32(p, le) / (dv.getInt32(p+4, le) || 1);
          case 11: return dv.getFloat32(p, le);
          case 12: return dv.getFloat64(p, le);
          case 16: case 18: return u64(p);
          case 17: return Number(dv.getBigInt64(p, le));
        }
      };
      if (type === 2) tags[tag] = new TextDecoder("latin1").decode(bytes.subarray(at, at + n)).replace(/\0+$/, "");
      else { const v = []; for (let i = 0; i < n; i++) v.push(read(i)); tags[tag] = v; }
    }
    ifds.push(tags);
    const nextAt = base + count*entrySize;
    next = big ? u64(nextAt) : dv.getUint32(nextAt, le);
  }
  return { le, ifds };
}

async function decodeTiffPage(bytes, le, t){
  const one = (tag, d) => (t[tag] ? t[tag][0] : d);
  const width = one(256), height = one(257);
  const spp = one(277, 1), bits = one(258, 1), fmt = one(339, 1);
  const compression = one(259, 1), predictor = one(317, 1), photometric = one(262, 1);
  if (!width || !height) throw new Error("TIFF page without image dimensions.");
  if (spp !== 1) throw new Error(`Only single-channel (grayscale) TIFF is supported; this file has ${spp} samples per pixel.`);
  const type = fmt === 3 ? (bits === 32 ? "float32" : bits === 64 ? "float64" : null)
    : bits === 8 ? (fmt === 2 ? "int8" : "uint8")
    : bits === 16 ? (fmt === 2 ? "int16" : "uint16")
    : bits === 32 ? (fmt === 2 ? "int32" : "uint32") : null;
  if (!type) throw new Error(`Unsupported TIFF sample format (${bits}-bit, format ${fmt}).`);
  if (![1, 5, 8, 32946, 32773].includes(compression))
    throw new Error(`Unsupported TIFF compression (${compression}). Supported: none, LZW, Deflate, PackBits.`);
  if (predictor === 3) throw new Error("TIFF floating-point predictor is not supported.");
  const T = VOXEL_TYPES[type], rowBytes = width*T.bytes;

  const tiled = !!t[322];
  const tw = tiled ? one(322) : width, th = tiled ? one(323) : one(278, height);
  const offsets = tiled ? t[324] : t[273], counts = tiled ? t[325] : t[279];
  if (!offsets || !counts) throw new Error("TIFF page without strip or tile data.");
  const out = new Uint8Array(rowBytes*height);
  const across = tiled ? Math.ceil(width/tw) : 1;
  for (let c = 0; c < offsets.length; c++){
    const raw = bytes.subarray(offsets[c], offsets[c] + counts[c]);
    const chunkRows = tiled ? th : Math.min(th, height - c*th);
    const chunkRowBytes = (tiled ? tw : width)*T.bytes;
    const expected = chunkRowBytes*chunkRows;
    let data = compression === 1 ? raw
      : compression === 5 ? tiffLZW(raw, expected)
      : compression === 32773 ? tiffPackBits(raw, expected)
      : await inflate(raw);
    if (predictor === 2){ // horizontal differencing, in file byte order, per row
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      const cols = chunkRowBytes / T.bytes;
      for (let r = 0; r < chunkRows; r++){
        const o = r*chunkRowBytes;
        if (o + chunkRowBytes > data.length) break;
        if (T.bytes === 1) for (let i = 1; i < cols; i++) data[o+i] = (data[o+i] + data[o+i-1]) & 0xff;
        else if (T.bytes === 2) for (let i = 1; i < cols; i++)
          dv.setUint16(o+i*2, (dv.getUint16(o+i*2, le) + dv.getUint16(o+(i-1)*2, le)) & 0xffff, le);
        else for (let i = 1; i < cols; i++)
          dv.setUint32(o+i*4, (dv.getUint32(o+i*4, le) + dv.getUint32(o+(i-1)*4, le)) >>> 0, le);
      }
    }
    if (!tiled){
      out.set(data.subarray(0, Math.min(expected, out.length - c*th*rowBytes)), c*th*rowBytes);
    } else {
      const tx = (c % across)*tw, ty = Math.floor(c / across)*th;
      for (let r = 0; r < th && ty + r < height; r++){
        const copy = Math.min(tw, width - tx)*T.bytes;
        out.set(data.subarray(r*chunkRowBytes, r*chunkRowBytes + copy), ((ty + r)*width + tx)*T.bytes);
      }
    }
  }
  const samples = toSamples(out, type, le, width*height);
  if (photometric === 0 && T.int){ // WhiteIsZero → MinIsBlack
    const max = type.startsWith("u") ? 2**bits - 1 : 0;
    for (let i = 0; i < samples.length; i++) samples[i] = type.startsWith("u") ? max - samples[i] : -samples[i];
  }
  return { width, height, type, samples };
}

/* ImageJ writes `spacing=` and `unit=` into ImageDescription; XResolution is in
   pixels per ResolutionUnit (2 = inch, 3 = cm). Both are hints the user confirms. */
function tiffSpacingHint(t){
  const hint = {};
  const desc = typeof t[270] === "string" ? t[270] : "";
  const unit = (desc.match(/^unit=(.+)$/m) || [])[1]?.trim().toLowerCase();
  const toMM = unit === "mm" ? 1 : unit === "cm" ? 10 : unit === "m" ? 1000
    : /^(micron|µm|um|\\u00b5m)$/.test(unit || "") ? 1e-3 : unit === "nm" ? 1e-6 : null;
  const xres = t[282]?.[0], yres = t[283]?.[0], resUnit = t[296]?.[0] ?? 2;
  if (toMM && xres) hint.sx = toMM / xres;
  else if (xres && resUnit === 3) hint.sx = 10 / xres;
  if (toMM && yres) hint.sy = toMM / yres;
  else if (yres && resUnit === 3) hint.sy = 10 / yres;
  const spacing = parseFloat((desc.match(/^spacing=(.+)$/m) || [])[1]);
  if (toMM && Number.isFinite(spacing)) hint.sz = spacing*toMM;
  return hint;
}

async function readTiffStack(files, signal){
  const pages = [];
  let hint = {};
  for (const f of files.slice().sort((a, b) => naturalCompare(a.name, b.name))){
    if (signal?.aborted) throw new LoadCancelledError();
    const bytes = new Uint8Array(await f.arrayBuffer());
    const { le, ifds } = parseTiffIFDs(bytes);
    // Skip reduced-resolution / thumbnail subfiles (NewSubfileType bit 0).
    const full = ifds.filter(t => !((t[254]?.[0] ?? 0) & 1));
    if (!pages.length) hint = tiffSpacingHint(full[0] || {});
    for (const t of full){
      pages.push(await decodeTiffPage(bytes, le, t));
      if (pages.length % 8 === 0){
        importStatus(`READING TIFF ${pages.length} page(s)…`);
        await new Promise(r => setTimeout(r, 0));
      }
    }
  }
  if (!pages.length) throw new Error("The TIFF selection contains no image pages.");
  const { width, height, type } = pages[0];
  if (pages.some(p => p.width !== width || p.height !== height))
    throw new Error("TIFF pages differ in size; a volume needs every slice the same width and height.");
  if (pages.some(p => p.type !== type))
    throw new Error("TIFF pages differ in sample type; a volume needs one type throughout.");
  return { nx:width, ny:height, nz:pages.length, type, slices:pages.map(p => p.samples), hint, format:"TIFF" };
}

/* ---------------- MetaImage (.mhd / .mha) ---------------- */

const MET_TYPES = { MET_UCHAR:"uint8", MET_CHAR:"int8", MET_USHORT:"uint16", MET_SHORT:"int16",
  MET_UINT:"uint32", MET_INT:"int32", MET_FLOAT:"float32", MET_DOUBLE:"float64" };

function parseMetaHeader(text){
  const h = {};
  for (const line of text.split(/\r?\n/)){
    const m = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m) h[m[1]] = m[2];
    if (m && m[1] === "ElementDataFile") break; // the header ends here; data may follow in .mha
  }
  return h;
}

async function readMetaImage(header, files){
  const text = header.name.toLowerCase().endsWith(".mha")
    ? new TextDecoder("latin1").decode(new Uint8Array(await header.slice(0, 65536).arrayBuffer()))
    : await header.text();
  const h = parseMetaHeader(text);
  const dims = (h.DimSize || "").split(/\s+/).map(Number);
  if ((parseInt(h.NDims) || dims.length) !== 3 || dims.length !== 3 || !dims.every(n => n > 0))
    throw new Error("Only 3D MetaImage volumes are supported.");
  if ((parseInt(h.ElementNumberOfChannels) || 1) !== 1)
    throw new Error("Only single-channel MetaImage volumes are supported.");
  const type = MET_TYPES[h.ElementType];
  if (!type) throw new Error(`Unsupported MetaImage ElementType ${h.ElementType || "(missing)"}.`);
  const le = !/^true$/i.test(h.BinaryDataByteOrderMSB || h.ElementByteOrderMSB || "False");
  const spacing = (h.ElementSpacing || h.ElementSize || "1 1 1").split(/\s+/).map(Number);
  const compressed = /^true$/i.test(h.CompressedData || "");
  const dataName = h.ElementDataFile || "";

  let bytes;
  if (/^LOCAL$/i.test(dataName)){
    // .mha: the data begins right after the ElementDataFile line.
    const marker = text.search(/ElementDataFile\s*=\s*LOCAL[^\n]*\n/i);
    const start = marker + text.slice(marker).indexOf("\n") + 1;
    bytes = new Uint8Array(await header.slice(start).arrayBuffer());
  } else {
    if (/%|^LIST/i.test(dataName)) throw new Error("Multi-file MetaImage data (LIST or pattern ElementDataFile) is not supported.");
    const leaf = dataName.split(/[\\/]/).pop();
    const data = files.find(f => f.name === leaf);
    if (!data) throw new Error(`The MetaImage header refers to "${leaf}". Select it together with ${header.name}.`);
    bytes = new Uint8Array(await data.arrayBuffer());
  }
  const headerSize = parseInt(h.HeaderSize) || 0;
  const T = VOXEL_TYPES[type], n = dims[0]*dims[1]*dims[2];
  if (compressed) bytes = await inflate(bytes);
  else if (headerSize === -1) bytes = bytes.subarray(Math.max(0, bytes.length - n*T.bytes));
  else bytes = bytes.subarray(headerSize);
  return {
    nx:dims[0], ny:dims[1], nz:dims[2], type, le, bytes,
    hint:{ sx:spacing[0], sy:spacing[1], sz:spacing[2] }, format:"MetaImage", fixedLayout:true
  };
}

/* ---------------- raw ---------------- */

/* Many CT exports encode the size in the file name: part_512x512x300.raw,
   scan-1024x1024x800_uint16.vol, … Take the last W×H×D triple and any type word. */
function rawNameHint(name){
  const hint = {};
  const dims = [...name.matchAll(/(\d+)\s*[x×]\s*(\d+)\s*[x×]\s*(\d+)/gi)].pop();
  if (dims) [hint.nx, hint.ny, hint.nz] = dims.slice(1, 4).map(Number);
  const t = name.toLowerCase().match(/(u?int(?:8|16|32)|float(?:32|64)|f32|f64|u8|u16|i16)/);
  if (t) hint.type = { f32:"float32", f64:"float64", u8:"uint8", u16:"uint16", i16:"int16" }[t[1]] || t[1];
  return hint;
}

/* ---------------- confirmation dialog ---------------- */

function importStatus(message){ status(message); }

function askVolumeGeometry(source){
  const dlg = $("volImport"), form = $("volImportForm");
  const set = (id, v) => { if (v !== undefined && v !== null && !Number.isNaN(v)) $(id).value = v; };
  set("viNx", source.nx); set("viNy", source.ny); set("viNz", source.nz);
  set("viType", source.type || "uint16");
  set("viEndian", source.le === false ? "big" : "little");
  set("viHeader", source.headerBytes ?? 0);
  set("viSx", source.hint?.sx ? +source.hint.sx.toPrecision(6) : 1);
  set("viSy", source.hint?.sy ? +source.hint.sy.toPrecision(6) : (source.hint?.sx ? +source.hint.sx.toPrecision(6) : 1));
  set("viSz", source.hint?.sz ? +source.hint.sz.toPrecision(6) : (source.hint?.sx ? +source.hint.sx.toPrecision(6) : 1));
  $("viUnit").value = "mm";
  const layoutKnown = !!source.fixedLayout;
  for (const id of ["viNx", "viNy", "viNz", "viType", "viEndian", "viHeader"]) $(id).disabled = layoutKnown;
  $("viRawRow").hidden = layoutKnown;
  $("viSource").textContent = source.summary;
  $("viError").textContent = "";
  const spacingHint = source.hint && (source.hint.sx || source.hint.sz);
  $("viSpacingNote").textContent = spacingHint
    ? "Voxel size read from the file. Check it: TIFF and raw headers are often wrong or missing."
    : "The file does not state a voxel size. Enter it; every distance and the 3D proportions depend on it.";

  return new Promise(resolve => {
    const done = value => { form.onsubmit = null; $("viCancel").onclick = null; dlg.onclose = null; if (dlg.open) dlg.close(); resolve(value); };
    $("viCancel").onclick = () => done(null);
    dlg.onclose = () => done(null);
    form.onsubmit = e => {
      e.preventDefault();
      const num = id => parseFloat($(id).value);
      const scale = $("viUnit").value === "um" ? 1e-3 : 1;
      const out = {
        nx:Math.round(num("viNx")), ny:Math.round(num("viNy")), nz:Math.round(num("viNz")),
        type:$("viType").value, le:$("viEndian").value === "little",
        headerBytes:Math.max(0, Math.round(num("viHeader")) || 0),
        sx:num("viSx")*scale, sy:num("viSy")*scale, sz:num("viSz")*scale
      };
      const err = source.validate ? source.validate(out) : "";
      if (![out.sx, out.sy, out.sz].every(v => v > 0 && Number.isFinite(v))) { $("viError").textContent = "Voxel sizes must be positive numbers."; return; }
      if (err){ $("viError").textContent = err; return; }
      done(out);
    };
    dlg.showModal();
  });
}

/* ---------------- DICOM writer ---------------- */

/* Choose the stored representation. Returns a per-voxel mapper plus the DICOM
   pixel and rescale attributes that make rescaled values equal the source. */
function storedMapping(type, min, max){
  if (type === "uint8") return { bits:8, signed:false, slope:1, intercept:0, map:v => v, exact:true };
  if (type === "int8") return { bits:16, signed:true, slope:1, intercept:0, map:v => v, exact:true };
  if (type === "uint16") return { bits:16, signed:false, slope:1, intercept:0, map:v => v, exact:true };
  if (type === "int16") return { bits:16, signed:true, slope:1, intercept:0, map:v => v, exact:true };
  // 32-bit and float: put [min,max] onto [-32768, 32767].
  const span = max - min;
  const integral = VOXEL_TYPES[type].int || false;
  const slope = span <= 0 ? 1 : integral && span <= 65535 ? 1 : span / 65535;
  const intercept = min + 32768*slope;
  return {
    bits:16, signed:true, slope, intercept, exact: slope === 1 && Number.isInteger(intercept),
    map: v => Number.isFinite(v) ? Math.max(-32768, Math.min(32767, Math.round((v - intercept)/slope))) : -32768
  };
}

const SC_SOP_CLASS = "1.2.840.10008.5.1.4.1.1.7"; // Secondary Capture Image Storage
const dsNum = v => { const s = String(+v.toPrecision(12)); return s.length <= 16 ? s : v.toExponential(9); };

function buildImportedDicom(vol, geom, label){
  const { nx, ny, nz, type, slices } = vol;
  let min = Infinity, max = -Infinity;
  for (const s of slices) for (let i = 0; i < s.length; i++){ const v = s[i]; if (v < min) min = v; if (v > max) max = v; }
  if (!Number.isFinite(min)) { min = 0; max = 0; }
  const m = storedMapping(type, min, max);
  const studyUID = demoUID("import-study"), seriesUID = demoUID("import-series");
  const stepNote = m.exact ? "" : ` - quantized to 16 bit, step ${+m.slope.toPrecision(4)}`;
  const desc = `${label} (${vol.format} import${stepNote})`.slice(0, 64);
  const files = [];
  for (let k = 0; k < nz; k++){
    const src = slices[k];
    const pix = m.bits === 8 ? new Uint8Array(nx*ny) : m.signed ? new Int16Array(nx*ny) : new Uint16Array(nx*ny);
    for (let i = 0; i < pix.length; i++) pix[i] = m.map(src[i]);
    const pixelBytes = new Uint8Array(pix.buffer.byteLength % 2 ? (() => { const b = new Uint8Array(pix.byteLength + 1); b.set(new Uint8Array(pix.buffer)); return b.buffer; })() : pix.buffer);
    const sopUID = demoUID(`import.${k+1}`);
    const dataset = demoConcat([
      demoExplicit(0x00080016, "UI", SC_SOP_CLASS),
      demoExplicit(0x00080018, "UI", sopUID),
      demoExplicit(0x00080060, "CS", "OT"),
      demoExplicit(0x0008103e, "LO", desc),
      demoExplicit(0x00081030, "LO", `Imported ${vol.format} volume - not DICOM source data`),
      demoExplicit(0x00100010, "PN", baseName(label).slice(0, 60)),
      demoExplicit(0x00180050, "DS", dsNum(geom.sz)),
      demoExplicit(0x00180088, "DS", dsNum(geom.sz)),
      demoExplicit(0x0020000d, "UI", studyUID),
      demoExplicit(0x0020000e, "UI", seriesUID),
      demoExplicit(0x00200011, "IS", "1"),
      demoExplicit(0x00200013, "IS", String(k+1)),
      demoExplicit(0x00200032, "DS", ["0", "0", dsNum(k*geom.sz)].join("\\")),
      demoExplicit(0x00200037, "DS", "1\\0\\0\\0\\1\\0"),
      demoUS(0x00280002, 1), demoExplicit(0x00280004, "CS", "MONOCHROME2"),
      demoUS(0x00280010, ny), demoUS(0x00280011, nx),
      demoExplicit(0x00280030, "DS", `${dsNum(geom.sy)}\\${dsNum(geom.sx)}`),
      demoUS(0x00280100, m.bits), demoUS(0x00280101, m.bits), demoUS(0x00280102, m.bits - 1),
      demoUS(0x00280103, m.signed ? 1 : 0),
      demoExplicit(0x00281052, "DS", dsNum(m.intercept)), demoExplicit(0x00281053, "DS", dsNum(m.slope)),
      demoExplicit(0x00281054, "LO", "US"),
      demoExplicit(0x7fe00010, m.bits === 8 ? "OB" : "OW", pixelBytes)
    ]);
    const metaBody = demoConcat([
      demoExplicit(0x00020001, "OB", new Uint8Array([0,1])),
      demoExplicit(0x00020002, "UI", SC_SOP_CLASS),
      demoExplicit(0x00020003, "UI", sopUID),
      demoExplicit(0x00020010, "UI", "1.2.840.10008.1.2.1"),
      demoExplicit(0x00020012, "UI", demoUID("impl"))
    ]);
    const meta = demoConcat([demoUL(0x00020000, metaBody.length), metaBody]);
    files.push(new File([demoConcat([new Uint8Array(128), demoAscii("DICM"), meta, dataset])],
      `${baseName(label)}-${String(k+1).padStart(4, "0")}.dcm`, { type:"application/dicom" }));
    slices[k] = null; // release source samples as soon as they are written
  }
  return files;
}

/* Early memory refusal, before the source is decoded. loadFiles runs the exact
   preflight again on the DICOM it receives; this only avoids allocating a
   volume that has no chance of passing it. */
function importPreflight(nx, ny, nz, bytesPerVoxel, sourceBytes){
  const deviceMemory = navigator.deviceMemory || 4;
  const limit = (deviceMemory <= 4 ? 768 : 1536) * 1048576;
  const voxels = nx*ny*nz;
  // source samples + written DICOM + decoded Int16 volume + rendering proxy
  const need = sourceBytes + voxels*bytesPerVoxel + voxels*2 + voxels*2 + Math.min(voxels*2, 128*1048576);
  if (need > limit)
    throw new Error(`This ${nx}×${ny}×${nz} volume is estimated to need ${fmtBytes(need)} of browser memory; the safe import limit on this device is ${fmtBytes(limit)}. Crop or downsample it before importing.`);
}

/* ---------------- entry point ---------------- */

async function importVolumeFiles(files){
  const job = beginLoad("import");
  let dicom = null;
  try {
    const signal = job.controller.signal;
    const tiffs = files.filter(f => /^tiff?$/.test(extOf(f.name)));
    const headers = files.filter(f => /^(mhd|mha)$/.test(extOf(f.name)));
    const raws = files.filter(f => /^(raw|vol)$/.test(extOf(f.name)));
    let vol, geom, label;

    if (headers.length){
      if (headers.length > 1) throw new Error("Select one MetaImage volume at a time.");
      loadStatus(job, `Reading ${headers[0].name}…`);
      const meta = await readMetaImage(headers[0], files);
      importPreflight(meta.nx, meta.ny, meta.nz, VOXEL_TYPES[meta.type].bytes, meta.bytes.length);
      const g = await askVolumeGeometry({ ...meta,
        summary:`${headers[0].name} · MetaImage · ${meta.nx}×${meta.ny}×${meta.nz} · ${meta.type}` });
      if (!g) throw new LoadCancelledError();
      const n = meta.nx*meta.ny;
      const all = toSamples(meta.bytes, meta.type, meta.le, n*meta.nz);
      vol = { ...meta, slices:Array.from({ length:meta.nz }, (_, k) => all.subarray(k*n, (k+1)*n)) };
      geom = g; label = headers[0].name;
    } else if (tiffs.length){
      loadStatus(job, `Reading ${tiffs.length} TIFF file(s)…`);
      vol = await readTiffStack(tiffs, signal);
      assertLoadActive(job);
      importPreflight(vol.nx, vol.ny, vol.nz, VOXEL_TYPES[vol.type].bytes, 0);
      const g = await askVolumeGeometry({ ...vol, fixedLayout:true,
        summary:`${tiffs.length === 1 ? tiffs[0].name : `${tiffs.length} TIFF files`} · ${vol.nx}×${vol.ny}×${vol.nz} · ${vol.type}` });
      if (!g) throw new LoadCancelledError();
      geom = g; label = tiffs.length === 1 ? tiffs[0].name : baseName(tiffs.slice().sort((a, b) => naturalCompare(a.name, b.name))[0].name);
    } else if (raws.length){
      if (raws.length > 1) throw new Error("Select one raw volume file at a time (or a .mhd header with its data file).");
      const f = raws[0], hint = rawNameHint(f.name);
      const guessHeader = (h => {
        if (!(h.nx && h.ny && h.nz && h.type)) return 0;
        const extra = f.size - h.nx*h.ny*h.nz*VOXEL_TYPES[h.type].bytes;
        return extra > 0 ? extra : 0;
      })(hint);
      loadStatus(job, `Waiting for the layout of ${f.name}…`);
      const g = await askVolumeGeometry({
        ...hint, headerBytes:guessHeader, le:true, hint:{},
        summary:`${f.name} · ${fmtBytes(f.size)} · headerless raw`,
        validate: o => {
          if (!(o.nx > 0 && o.ny > 0 && o.nz > 0)) return "Width, height and slice count must be positive whole numbers.";
          const need = o.headerBytes + o.nx*o.ny*o.nz*VOXEL_TYPES[o.type].bytes;
          if (need > f.size) return `That layout needs ${need.toLocaleString()} bytes but the file has ${f.size.toLocaleString()}.`;
          return "";
        }
      });
      if (!g) throw new LoadCancelledError();
      importPreflight(g.nx, g.ny, g.nz, VOXEL_TYPES[g.type].bytes, g.nx*g.ny*g.nz*VOXEL_TYPES[g.type].bytes);
      loadStatus(job, `Reading ${f.name}…`);
      const n = g.nx*g.ny, T = VOXEL_TYPES[g.type];
      const bytes = new Uint8Array(await f.slice(g.headerBytes, g.headerBytes + n*g.nz*T.bytes).arrayBuffer());
      assertLoadActive(job);
      const all = toSamples(bytes, g.type, g.le, n*g.nz);
      vol = { nx:g.nx, ny:g.ny, nz:g.nz, type:g.type, format:"raw",
              slices:Array.from({ length:g.nz }, (_, k) => all.subarray(k*n, (k+1)*n)) };
      geom = g; label = f.name;
    } else throw new Error("No TIFF, raw, or MetaImage volume in the selection.");

    assertLoadActive(job);
    if (vol.nx > 65535 || vol.ny > 65535) throw new Error("Slices wider than 65,535 pixels cannot be represented.");
    loadStatus(job, `Converting ${vol.nx}×${vol.ny}×${vol.nz} ${vol.type} volume…`);
    await new Promise(r => setTimeout(r, 0));
    dicom = buildImportedDicom(vol, geom, label);
  } catch (err){
    dicom = null;
    if (err.name !== "AbortError"){
      console.error(err);
      if (activeLoadJob === job) status(err.message || String(err));
    } else if (activeLoadJob === job) status("Import cancelled.");
  } finally {
    finishLoad(job);
  }
  if (dicom) await loadFiles(dicom);
}
