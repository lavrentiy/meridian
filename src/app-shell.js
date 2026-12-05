"use strict";
/* ============================================================
   Application shell — routed workspaces around the imaging core
   ============================================================ */
const APP = { page:"home", focus:false, commandIndex:0, commandMatches:[] };
const appEsc = v => String(v ?? "").replace(/[<>&"'/]/g, ch => ({ "<":"&lt;", ">":"&gt;", "&":"&amp;", '"':"&quot;", "'":"&#x27;", "/":"&#x2F;" }[ch]));
const dsText = (ds, tag, fallback="—") => {
  try { return (ds?.string(tag) || fallback).replace(/\^/g, " ").trim() || fallback; }
  catch { return fallback; }
};
const studyDS = () => S.seriesList[0]?.slices[0]?.ds || null;
const dicomDate = v => /^\d{8}$/.test(v || "") ? `${v.slice(0,4)}-${v.slice(4,6)}-${v.slice(6,8)}` : (v || "—");

function contextData(){
  const d = studyDS(), entry = S.seriesList[S.curIdx];
  return {
    patient:dsText(d,"x00100010"),
    study:dsText(d,"x00081030"), date:dicomDate(dsText(d,"x00080020")),
    series:entry ? `${entry.tag} · ${entry.desc}` : "—"
  };
}

function restoreViewerMeta(){
  if (S.metaHTML) $("meta").innerHTML = S.metaHTML;
  else $("meta").textContent = "No study loaded";
}

function navigate(page, updateHash=true){
  if (!['home','viewer','series'].includes(page)){
    page = "home";
    if (location.hash !== "#home") history.replaceState(null,"","#home");
  }
  if (page !== "viewer" && APP.focus) toggleFocus(false);
  if (page !== "viewer" && $("v3d").parentElement.classList.contains("volume-max")) toggleVolumeMax(false);
  if (page !== "viewer" && typeof stopCine === "function") stopCine();
  APP.page = page;
  $("homePage").hidden = page !== "home";
  $("seriesPage").hidden = page !== "series";
  $("grid").hidden = page !== "viewer";
  $("rail").hidden = page !== "viewer";
  $("viewerActions").hidden = page !== "viewer";
  $("wl").hidden = page !== "viewer";
  $("viewerBlank").hidden = page !== "viewer" || !!S.vol;
  document.querySelectorAll(".app-nav").forEach(b => {
    const on = b.dataset.page === page;
    b.classList.toggle("active", on);
    if (on) b.setAttribute("aria-current","page"); else b.removeAttribute("aria-current");
  });
  if (page === "viewer"){
    restoreViewerMeta();
    requestAnimationFrame(() => layoutCells());
  } else {
    const label = { home:"Overview", series:"Series manager" }[page];
    const c = S.vol ? contextData() : null;
    $("meta").innerHTML = `<b>${label}</b>${c ? `<span>${appEsc(c.patient)}</span><span>${S.seriesList.length} series loaded</span>` : ""}`;
  }
  if (page === "home") renderHome();
  if (page === "series") renderSeriesWorkspace();
  syncAvailability();
  document.title = `${{home:"Overview",viewer:"Viewer",series:"Series"}[page]} — Meridian`;
  if (updateHash && location.hash !== `#${page}`) history.pushState(null,"",`#${page}`);
}

function syncAvailability(){
  const has = !!S.vol;
  for (const id of ["layoutSel","preset","invert","scaleBtn","linkZoom","convBtn","snap","infoBtn","settingsBtn","focusBtn","cineBtn"])
    $(id).disabled = !has;
  $("measure").disabled = !has || STUDY.active;
  $("roiBtn").disabled = !has || STUDY.active || !!S.volC;
  syncAnnotationButton();
  $("spineBtn").disabled = !has || STUDY.active || !spineAvailable();
  syncToolTitles();
}

function toggleFocus(force){
  const on = force === undefined ? !APP.focus : !!force;
  APP.focus = on && APP.page === "viewer" && !!S.vol;
  document.body.classList.toggle("focus-mode", APP.focus);
  press($("focusBtn"), APP.focus);
  $("focusBtn").title = APP.focus ? "Exit distraction-free viewer (F)" : "Distraction-free viewer (F)";
  $("focusBtn").setAttribute("aria-label", APP.focus ? "Exit distraction-free viewer" : "Distraction-free viewer");
  requestAnimationFrame(layoutCells);
}

function renderHome(){
  const strip = $("sessionStrip"), resume = $("resumeStudy");
  resume.hidden = !S.vol;
  if (!S.vol){
    strip.innerHTML = `<i class="pulse"></i><div class="summary"><b>No active study</b><span>Choose a folder or files to create a private working session.</span></div><button class="open-folder">Open study</button><button class="open-demo" title="Generates a small synthetic CT phantom in this tab and loads it through the normal import pipeline — not patient data">Load demo study</button>`;
  } else {
    const c = contextData();
    strip.innerHTML = `<i class="pulse"></i><div class="summary"><b>${appEsc(c.patient)} · ${appEsc(c.study)}</b><span>${S.seriesList.length} series · ${appEsc(c.date)} · active ${appEsc(c.series)}</span></div><button data-go-viewer>Continue review →</button>`;
  }
  bindOpenActions(strip);
  strip.querySelector("[data-go-viewer]")?.addEventListener("click", () => navigate("viewer"));
}

function renderSeriesWorkspace(){
  const host = $("seriesWorkspace"), q = ($("seriesSearch").value || "").trim().toLowerCase();
  if (!S.seriesList.length){
    host.innerHTML = `<div class="empty-state"><div><svg viewBox="0 0 40 40" aria-hidden="true"><path d="m6 12 14-6 14 6-14 6z"/><path d="m6 20 14 6 14-6M6 28l14 6 14-6"/></svg><h3>No series loaded</h3><p>Open a study to build a searchable local inventory.</p><button class="primary open-folder">Choose study folder</button></div></div>`;
    bindOpenActions(host); return;
  }
  const rows = S.seriesList.map((s,i) => ({s,i})).filter(({s}) => `${s.tag} ${s.desc} ${s.modality}`.toLowerCase().includes(q));
  host.innerHTML = `<div class="app-card" style="overflow:auto"><table class="series-table"><thead><tr><th>Series</th><th>Modality</th><th>Images</th><th>Geometry</th><th>Encoding</th><th></th></tr></thead><tbody>${rows.map(({s,i}) => {
    const geom = s.tiltMax >= 1 ? (s.slabs > 1 ? `${s.slabs} slabs · ${s.tiltMin.toFixed(1)}–${s.tiltMax.toFixed(1)}°` : `oblique · ${s.tiltMax.toFixed(1)}°`) : "orthogonal";
    const enc = TS_NAME[s.ts] || s.ts;
    return `<tr><td><span class="series-name">${appEsc(s.tag)} · ${appEsc(s.desc)}</span></td><td><span class="badge">${appEsc(s.modality || "OT")}</span></td><td>${s.slices.length}</td><td>${geom}</td><td title="${appEsc(enc)}">${appEsc(enc.replace("Explicit VR ","").replace("Implicit VR ",""))}</td><td>${i === S.curIdx ? '<span class="badge current">ACTIVE</span>' : `<button data-series="${i}">View</button>`}</td></tr>`;
  }).join("")}</tbody></table>${rows.length ? "" : '<div class="empty-state" style="min-height:220px;border:0"><div><h3>No matching series</h3><p>Try a description, modality, or series number.</p></div></div>'}</div>`;
  host.querySelectorAll("[data-series]").forEach(b => b.onclick = () => loadSeries(+b.dataset.series));
}

function bindOpenActions(root=document){
  root.querySelectorAll(".open-folder").forEach(b => b.onclick = () => $("fDir").click());
  root.querySelectorAll(".open-files").forEach(b => b.onclick = () => $("fFiles").click());
}

function commandItems(){
  const items = [
    {icon:"01",label:"Go to Overview",hint:"Alt 1",run:()=>navigate("home")},
    {icon:"02",label:"Go to Viewer",hint:"Alt 2",run:()=>navigate("viewer")},
    {icon:"03",label:"Go to Series manager",hint:"Alt 3",run:()=>navigate("series")},
    {icon:"+",label:"Open study folder",hint:"LOCAL",run:()=>$("fDir").click()},
    {icon:"+",label:"Select DICOM files",hint:"LOCAL",run:()=>$("fFiles").click()}
  ];
  if (S.vol) items.push(
    {icon:"ACQ",label:"Viewer: Acquired series",hint:"LAYOUT",run:()=>{ $("layoutSel").value="study"; setLayout("study"); navigate("viewer"); }},
    {icon:"3D",label:"Viewer: MPR + 3D",hint:"LAYOUT",run:()=>{ $("layoutSel").value="mpr"; setLayout("mpr"); navigate("viewer"); }},
    {icon:"VOL",label:$("v3d").parentElement.classList.contains("volume-max") ? "Restore MPR + 3D layout" : "Maximize Advanced Volume",hint:"3D",run:()=>{ $("layoutSel").value="mpr";setLayout("mpr");navigate("viewer");requestAnimationFrame(()=>toggleVolumeMax()); }},
    {icon:"F",label:APP.focus ? "Exit distraction-free viewer" : "Enter distraction-free viewer",hint:"VIEW",run:()=>{ navigate("viewer"); toggleFocus(); }},
    {icon:"PNG",label:"Save viewer snapshot",hint:"EXPORT",run:()=>$("snap").click()}
  );
  return items;
}
function renderCommands(){
  const q = $("commandSearch").value.trim().toLowerCase();
  APP.commandMatches = commandItems().filter(c => `${c.label} ${c.hint}`.toLowerCase().includes(q));
  APP.commandIndex = Math.min(APP.commandIndex,Math.max(0,APP.commandMatches.length-1));
  $("commandList").innerHTML = APP.commandMatches.length ? APP.commandMatches.map((c,i) => `<button data-command="${i}" class="${i===APP.commandIndex ? "selected" : ""}"><i>${appEsc(c.icon)}</i><span>${appEsc(c.label)}</span><small>${appEsc(c.hint)}</small></button>`).join("") : '<div id="commandEmpty">No matching commands</div>';
  $("commandList").querySelectorAll("[data-command]").forEach(b => {
    b.onmouseenter = () => { const i=+b.dataset.command; if (APP.commandIndex!==i){ APP.commandIndex=i; renderCommands(); } };
    b.onclick = () => runCommand(+b.dataset.command);
  });
}
function runCommand(i=APP.commandIndex){
  const cmd = APP.commandMatches[i]; if (!cmd) return;
  closeCommands(); cmd.run();
}
function openCommands(){
  $("commandOverlay").classList.add("show"); $("commandSearch").value = ""; APP.commandIndex = 0;
  renderCommands(); requestAnimationFrame(() => $("commandSearch").focus());
}
function closeCommands(){ $("commandOverlay").classList.remove("show"); }

document.querySelectorAll(".app-nav").forEach(b => b.onclick = () => navigate(b.dataset.page));
$("commandBtn").onclick = openCommands;
$("focusBtn").onclick = () => toggleFocus();
$("commandOverlay").onpointerdown = e => { if (e.target === $("commandOverlay")) closeCommands(); };
$("commandSearch").oninput = () => { APP.commandIndex=0; renderCommands(); };
$("commandSearch").onkeydown = e => {
  if (e.key === "ArrowDown"){ e.preventDefault(); APP.commandIndex = Math.min(APP.commandIndex+1,APP.commandMatches.length-1); renderCommands(); }
  else if (e.key === "ArrowUp"){ e.preventDefault(); APP.commandIndex = Math.max(0,APP.commandIndex-1); renderCommands(); }
  else if (e.key === "Enter"){ e.preventDefault(); runCommand(); }
  else if (e.key === "Escape"){ e.preventDefault(); closeCommands(); }
};
$("resumeStudy").onclick = () => navigate("viewer");
$("seriesSearch").oninput = renderSeriesWorkspace;
bindOpenActions();
addEventListener("hashchange", () => navigate(location.hash.slice(1) || "home", false));
addEventListener("keydown", e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k"){ e.preventDefault(); return !$("commandOverlay").classList.contains("show") ? openCommands() : closeCommands(); }
  if (e.key === "Escape" && $("commandOverlay").classList.contains("show")){ e.preventDefault(); return closeCommands(); }
  if (e.key === "Escape" && $("v3d").parentElement.classList.contains("volume-max")){ e.preventDefault(); return toggleVolumeMax(false); }
  if (e.key === "Escape" && $("v3d").parentElement.classList.contains("tools-open")){ e.preventDefault(); set3DToolsOpen(false); return $("tools3dToggle").focus(); }
  if (e.altKey && /^[1-3]$/.test(e.key)) { e.preventDefault(); navigate(["home","viewer","series"][+e.key-1]); }
  if (APP.page === "viewer" && S.vol && e.key.toLowerCase() === "f" && !["INPUT","TEXTAREA","SELECT"].includes(e.target.tagName)){ e.preventDefault(); toggleFocus(); }
});

/* ── compressed-frame decoders (all vendored in lib/, fully offline) ── */
const b64bytes = b64 => {
  const bin = atob(b64), u = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
  return u;
};
let _oj = null, _cl = null; // WASM modules, instantiated lazily on first use
const getOpenJPEG = () => (_oj ??= OpenJPEGWASM({ wasmBinary: b64bytes(OPENJPEG_WASM_B64) }));
const getCharLS   = () => (_cl ??= CharLSWASM({ wasmBinary: b64bytes(CHARLS_WASM_B64) }));

/* one frame's encoded bytes out of encapsulated pixel data */
function frameData(ds, frame, nframes){
  const pe = ds.elements.x7fe00010;
  if (pe.basicOffsetTable && pe.basicOffsetTable.length)
    return dicomParser.readEncapsulatedImageFrame(ds, pe, frame, pe.basicOffsetTable);
  if (nframes === 1)
    return dicomParser.readEncapsulatedPixelDataFromFragments(ds, pe, 0, pe.fragments.length);
  if (pe.fragments.length === nframes)
    return dicomParser.readEncapsulatedPixelDataFromFragments(ds, pe, frame, 1);
  throw new Error("Multi-frame with fragmented frames and no offset table — unsupported.");
}

/* DICOM RLE (PackBits byte planes, MSB plane first) → little-endian interleaved bytes */
function decodeRLE(bytes, npx, bps, samples){
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const nSeg = dv.getUint32(0, true);
  const out = new Uint8Array(npx*bps*samples);
  const plane = new Uint8Array(npx);
  for (let s = 0; s < nSeg; s++){
    const start = dv.getUint32(4 + s*4, true);
    const end = s + 1 < nSeg ? dv.getUint32(4 + (s+1)*4, true) : bytes.length;
    let i = start, o = 0;
    while (i < end && o < npx){
      const n = bytes[i++] << 24 >> 24;
      if (n >= 0){ for (let j = 0; j <= n && i < end; j++) plane[o++] = bytes[i++]; }
      else if (n !== -128){ const v = bytes[i++]; for (let j = 0; j < 1 - n; j++) plane[o++] = v; }
    }
    const sampleI = (s/bps)|0, byteI = s % bps; // byteI 0 = most significant
    for (let px = 0; px < npx; px++) out[(px*samples + sampleI)*bps + (bps-1-byteI)] = plane[px];
  }
  return out;
}

async function decodeWASM(modPromise, cls, data, lib){
  const mod = await modPromise.catch(() => { throw new Error(`${lib} decoder failed to initialize — lib/ files missing?`); });
  const dec = new mod[cls]();
  try {
    dec.getEncodedBuffer(data.length).set(data);
    dec.decode();
    const out = dec.getDecodedBuffer();
    const copy = new Uint8Array(out.length); // heap view — copy out before delete
    copy.set(out);
    return copy;
  } finally { dec.delete(); }
}

/* 8-bit JPEG baseline via the browser's own decoder */
async function decodeJPB(data){
  const bmp = await createImageBitmap(new Blob([data], { type:"image/jpeg" }));
  const cv = document.createElement("canvas");
  cv.width = bmp.width; cv.height = bmp.height;
  const ctx = cv.getContext("2d", { willReadFrequently:true });
  ctx.drawImage(bmp, 0, 0);
  const d = ctx.getImageData(0, 0, bmp.width, bmp.height).data;
  bmp.close();
  return d; // RGBA
}

const clamp255 = v => v < 0 ? 0 : v > 255 ? 255 : v|0;
function ybrToRGB(le, n){ // YBR_FULL, interleaved
  const o = new Uint8Array(n*3);
  for (let i = 0; i < n; i++){
    const y = le[i*3], cb = le[i*3+1]-128, cr = le[i*3+2]-128;
    o[i*3] = clamp255(y + 1.402*cr);
    o[i*3+1] = clamp255(y - 0.344136*cb - 0.714136*cr);
    o[i*3+2] = clamp255(y + 1.772*cb);
  }
  return o;
}
function ybr422ToRGB(le, n){ // Y0 Y1 Cb Cr per horizontal pixel pair
  const o = new Uint8Array(n*3);
  for (let p = 0, i = 0; p < n; p += 2, i += 4){
    const cb = le[i+2]-128, cr = le[i+3]-128;
    for (const [pp, y] of [[p, le[i]], [p+1, le[i+1]]]){
      o[pp*3] = clamp255(y + 1.402*cr);
      o[pp*3+1] = clamp255(y - 0.344136*cb - 0.714136*cr);
      o[pp*3+2] = clamp255(y + 1.772*cb);
    }
  }
  return o;
}

/* typed view over little-endian bytes; copies if misaligned */
const evenView = (u8, Ctor, n) => (u8.byteOffset % Ctor.BYTES_PER_ELEMENT === 0)
  ? new Ctor(u8.buffer, u8.byteOffset, n)
  : new Ctor(u8.slice(0, n*Ctor.BYTES_PER_ELEMENT).buffer, 0, n);

/* Decode one slice/frame → { gray: TypedArray(n) } or { rgb: Uint8Array(3n) } */
async function decodeFrame(s, ts, m){
  const ds = s.ds, pe = ds.elements.x7fe00010;
  const n = m.rows*m.cols, bps = m.bitsAlloc >> 3;
  let le, isRGBAlready = false;
  if (UNCOMPRESSED.has(ts)){
    const fb = m.photo === "YBR_FULL_422" ? n*2 : n*bps*m.samples;
    le = new Uint8Array(ds.byteArray.buffer, ds.byteArray.byteOffset + pe.dataOffset + s.frame*fb, fb);
    if (ts === TS.EBE && bps === 2){
      const c = new Uint8Array(fb);
      for (let i = 0; i < fb; i += 2){ c[i] = le[i+1]; c[i+1] = le[i]; }
      le = c;
    }
    if (m.planar === 1 && m.samples === 3){ // planar RRR…GGG…BBB → interleaved
      const c = new Uint8Array(n*3);
      for (let i = 0; i < n; i++){ c[i*3] = le[i]; c[i*3+1] = le[n+i]; c[i*3+2] = le[2*n+i]; }
      le = c;
    }
  } else if (ts === TS.RLE){
    le = decodeRLE(frameData(ds, s.frame, s.nframes), n, bps, m.samples);
  } else if (ts === TS.JPLL || ts === TS.JPLLSV1){
    if (typeof jpegLossless === "undefined") throw new Error("JPEG Lossless decoder missing — lib/jpeg-lossless.js must sit next to this page.");
    const data = frameData(ds, s.frame, s.nframes);
    const out = new jpegLossless.Decoder().decode(data.buffer, data.byteOffset, data.byteLength);
    le = new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  } else if (ts === TS.JLS || ts === TS.JLSN){
    le = await decodeWASM(getCharLS(), "JpegLSDecoder", frameData(ds, s.frame, s.nframes), "JPEG-LS");
  } else if (ts === TS.J2KL || ts === TS.J2K){
    le = await decodeWASM(getOpenJPEG(), "J2KDecoder", frameData(ds, s.frame, s.nframes), "JPEG 2000");
    isRGBAlready = true; // OpenJPEG applies the inverse component transform itself
  } else if (ts === TS.JPB){
    if (m.bitsAlloc !== 8) throw new Error("12-bit lossy JPEG (Extended) is not supported.");
    const rgba = await decodeJPB(frameData(ds, s.frame, s.nframes));
    if (m.samples === 3){
      const rgb = new Uint8Array(n*3);
      for (let i = 0; i < n; i++){ rgb[i*3] = rgba[i*4]; rgb[i*3+1] = rgba[i*4+1]; rgb[i*3+2] = rgba[i*4+2]; }
      return { rgb };
    }
    const g = new Uint8Array(n);
    for (let i = 0; i < n; i++) g[i] = rgba[i*4];
    return { gray: g };
  } else throw new Error(`Transfer syntax ${ts} is not supported.`);

  if (m.samples === 3){
    if (m.photo === "YBR_FULL_422" && UNCOMPRESSED.has(ts)) return { rgb: ybr422ToRGB(le, n) };
    if (m.photo === "YBR_FULL" && !isRGBAlready) return { rgb: ybrToRGB(le, n) };
    return { rgb: le.length >= n*3 ? le : (() => { throw new Error("Color frame shorter than expected."); })() };
  }
  if (bps === 1) return { gray: m.signed ? evenView(le, Int8Array, n) : le.subarray(0, n) };
  return { gray: evenView(le, m.signed ? Int16Array : Uint16Array, n) };
}

$("pickFiles").onclick = () => $("fFiles").click();
$("pickDir").onclick   = () => $("fDir").click();
$("fFiles").onchange = e => { showDrop(); loadFiles([...e.target.files]); e.target.value = ""; };
$("fDir").onchange   = e => { showDrop(); loadFiles([...e.target.files]); e.target.value = ""; };
/* The load screen must never trap the user away from a loaded study */
const showDrop = () => { $("backView").hidden = !S.vol; $("drop").classList.remove("hide"); };
const hideDrop = () => { $("drop").classList.add("hide"); status(""); };
$("reload").onclick = () => { status(""); showDrop(); };
$("backView").onclick = () => activeLoadJob ? cancelActiveLoad(true) : hideDrop();
$("drop").addEventListener("click", e => {
  if (e.target.id !== "drop" || !S.vol) return;
  if (activeLoadJob) cancelActiveLoad(true);
  else hideDrop();
});

class LoadCancelledError extends Error {
  constructor(message="Loading cancelled.") { super(message); this.name = "AbortError"; }
}
let loadJobId = 0, activeLoadJob = null;
const progressBar = r => "█".repeat(Math.round(r*24)).padEnd(24, "░");
function beginLoad(kind){
  if (activeLoadJob) activeLoadJob.controller.abort();
  const job = { id:++loadJobId, kind, controller:new AbortController(), cancellable:true };
  activeLoadJob = job;
  showDrop();
  $("drop").setAttribute("aria-busy", "true");
  $("cancelLoad").hidden = false;
  $("backView").hidden = !S.vol;
  return job;
}
function assertLoadActive(job){
  if (!job || job.controller.signal.aborted || activeLoadJob !== job) throw new LoadCancelledError();
}
function loadStatus(job, message){
  if (activeLoadJob === job && !job.controller.signal.aborted) status(message);
}
function loadingCommit(job){
  assertLoadActive(job);
  job.cancellable = false;
  $("cancelLoad").hidden = true;
}
function finishLoad(job){
  if (activeLoadJob !== job) return;
  activeLoadJob = null;
  $("drop").removeAttribute("aria-busy");
  $("cancelLoad").hidden = true;
}
function cancelActiveLoad(returnToStudy=false){
  const job = activeLoadJob;
  if (!job || !job.cancellable) return;
  job.cancellable = false;
  job.controller.abort();
  $("cancelLoad").hidden = true;
  if (returnToStudy && S.vol) hideDrop();
  else status("Loading cancelled. Choose a smaller study or another series.");
}
$("cancelLoad").onclick = () => cancelActiveLoad(!!S.vol);

const box = $("dropbox");
addEventListener("dragover", e => { e.preventDefault(); box.classList.add("over"); });
addEventListener("dragleave", () => box.classList.remove("over"));
addEventListener("drop", async e => {
  e.preventDefault(); box.classList.remove("over"); showDrop();
  const files = [];
  const walk = async entry => {
    if (entry.isFile) { files.push(await new Promise((res, rej) => entry.file(res, rej))); }
    else if (entry.isDirectory) {
      const rd = entry.createReader();
      let batch;
      do { batch = await new Promise((res, rej) => rd.readEntries(res, rej));
           for (const en of batch) await walk(en); } while (batch.length);
    }
  };
  if (e.dataTransfer.items && e.dataTransfer.items[0]?.webkitGetAsEntry) {
    for (const it of [...e.dataTransfer.items]) { const en = it.webkitGetAsEntry(); if (en) await walk(en); }
  } else files.push(...e.dataTransfer.files);
  loadFiles(files);
});

/* Echo discriminator for series grouping (docs/math-review-2026-08-22.md A3).
   Interleaved multi-echo MR ships every echo under ONE SeriesInstanceUID with
   pairwise-identical ImagePositionPatient. Grouped together the echoes
   double-count nz, interleave in the position sort, and — once at least half the
   gaps are zero — collapse the median gap, at which point the volume falls back
   to an invented 1 mm spacing. Echo Numbers (0018,0086) separates them; Echo
   Time (0018,0081) is the fallback for files that omit it.
   Read from the top-level dataset: an enhanced-multiframe object carries its
   echo identity in per-frame functional groups (which sliceStr resolves, but
   only for the geometry/rescale tags it maps), so such an object stays a single
   group here exactly as it did before. */
const echoOf = ds => {
  const num = (ds.string("x00180086") || "").split("\\")[0].trim();
  if (num) return { key:`E${num}`, label:`E${num}`, sort:parseFloat(num) || 0 };
  const te = parseFloat((ds.string("x00180081") || "").split("\\")[0]);
  return Number.isFinite(te)
    ? { key:`TE${te.toFixed(3)}`, label:`TE ${+te.toFixed(2)} ms`, sort:te }
    : { key:"", label:"", sort:0 };
};

/* Hounsfield calibration. Medical CT is HU unless Rescale Type (0028,1054)
   says otherwise; industrial CT (including DICONDE) is not calibrated to water,
   so a CT object that declares any other Rescale Type ("US", "OD", …) must not
   be offered HU windows, HU transfer functions, or "HU" units. */
const isHounsfield = ds => {
  if ((ds.string("x00080060") || "").trim().toUpperCase() !== "CT") return false;
  const type = (ds.string("x00281054") || "").trim().toUpperCase();
  return !type || type === "HU";
};

async function loadFiles(files){
  if (!files.length) return;
  const job = beginLoad("study");
  // TIFF / raw / MetaImage files are never parsed as DICOM. If the selection
  // holds no DICOM image at all, they are handed to the volume importer
  // (src/volume-import.js) once this job has finished; a DICOM folder with a
  // stray TIFF in it still loads as DICOM.
  const volumeFiles = files.filter(isVolumeFile);
  let handOff = false;
  try{
    if (typeof dicomParser === "undefined")
      throw new Error("DICOM parser library not found — lib/dicomParser.min.js must sit next to this page.");
    loadStatus(job, `Reading ${files.length} file(s)…`);
    const slices = [];
    let unreadable = 0, noPixel = 0, done = 0;
    for (const f of files){
      assertLoadActive(job);
      if (++done % 6 === 0 || done === files.length)
        loadStatus(job, `READING ${progressBar(done/files.length)} ${done}/${files.length}`);
      if (/\.(txt|json|html|xml|jpg|jpeg|png|pdf|zip|js|css)$/i.test(f.name) || isVolumeFile(f)) continue;
      let ds;
      try {
        const bytes = await f.arrayBuffer();
        assertLoadActive(job);
        ds = dicomParser.parseDicom(new Uint8Array(bytes));
      }
      catch(err) {
        if (err.name === "AbortError") throw err;
        unreadable++; continue; // not DICOM (reports, hidden files…)
      }
      if (!ds.elements.x7fe00010) { noPixel++; continue; } // DICOMDIR, SR…
      // multiframe: expand into per-frame slices sharing one dataset
      const nf = parseInt(ds.string("x00280008")) || 1;
      for (let fr = 0; fr < nf; fr++) slices.push({ ds, name: f.name, frame: fr, nframes: nf });
    }
    if (!slices.length && volumeFiles.length){ handOff = true; return; }
    if (!slices.length)
      throw new Error(`No DICOM image files in the selection (${unreadable} unreadable, ${noPixel} without pixel data).`);

    // Group by SeriesInstanceUID + dimensions + echo. A series that holds several
    // angled slabs (disc-angled axials sharing one UID) stays ONE series —
    // the per-slice angle variation is surfaced in the UI instead of split.
    // Echoes are the opposite case: they occupy the SAME positions, so they can
    // only ever be assembled as separate volumes.
    const groups = new Map();
    for (const s of slices){
      const uid = s.ds.string("x0020000e") || "unknown";
      const rows = s.ds.uint16("x00280010"), cols = s.ds.uint16("x00280011");
      const key = `${uid}|${rows}x${cols}|${echoOf(s.ds).key}`;
      (groups.get(key) || groups.set(key, []).get(key)).push(s);
    }
    const preflight = studyMemoryPreflight(groups, files.reduce((n, f) => n + (f.size || 0), 0));
    if (!preflight.safe) {
      throw new Error(`This selection is estimated to need ${fmtBytes(preflight.totalBytes)} of browser memory (${fmtBytes(preflight.decodedBytes)} decoded voxels + ${fmtBytes(preflight.proxyBytes)} rendering proxies + ${fmtBytes(preflight.inputBytes)} source files). The safe import limit on this device is ${fmtBytes(preflight.limitBytes)}. Select fewer series or a smaller study; the current study remains open.`);
    }
    assertLoadActive(job);
    const sliceTiltOf = s => {
      const v = (sliceStr(s, "x00200037") || "1\\0\\0\\0\\1\\0").split("\\").map(Number);
      const r = v.slice(0,3), c = v.slice(3,6);
      const n = [ r[1]*c[2]-r[2]*c[1], r[2]*c[0]-r[0]*c[2], r[0]*c[1]-r[1]*c[0] ];
      return { tilt: Math.max(devDeg(r), devDeg(c), devDeg(n)), key: v.map(x => x.toFixed(2)).join(",") };
    };
    const seriesList = [...groups.values()].map(sl => {
      const d = sl[0].ds;
      const ang = sl.map(sliceTiltOf);
      const tilts = ang.map(a => a.tilt);
      const echo = echoOf(d);
      return {
        slices: sl,
        num: parseInt(d.string("x00200011")) || 0,
        desc: (d.string("x0008103e") || d.string("x00081030") || "series").trim(),
        ts: d.string("x00020010") || "1.2.840.10008.1.2",
        modality: (d.string("x00080060") || "").trim().toUpperCase(),
        hu: isHounsfield(d),
        color: (d.uint16("x00280002") || 1) >= 3, // SamplesPerPixel — RGB/YBR objects
        tiltMin: Math.min(...tilts), tiltMax: Math.max(...tilts),
        slabs: new Set(ang.map(a => a.key)).size,
        uid: d.string("x0020000e") || "unknown",
        echoKey: echo.key, echoLabel: echo.label, echoSort: echo.sort, echoSplit: false
      };
    }).sort((a, b) => a.num - b.num || a.echoSort - b.echoSort);
    seriesList.forEach(s => s.tag = "S" + s.num);
    // Name the echoes only where the split actually happened. Every other series
    // — including single-echo MR that carries an Echo Numbers tag — keeps exactly
    // its stored description, and its annotation record keeps its existing key.
    const echoesOf = new Map();
    for (const s of seriesList) (echoesOf.get(s.uid) || echoesOf.set(s.uid, new Set()).get(s.uid)).add(s.echoKey);
    for (const s of seriesList) if (s.echoKey && echoesOf.get(s.uid).size > 1){
      s.echoSplit = true;
      s.desc = `${s.desc} · ${s.echoLabel}`;
    }

    // Default MPR volume: the series that REFORMATS best. Most slices alone is a
    // trap — it favours thick multi-angle stacks (e.g. a 37-slice disc-angled
    // axial) whose coronal/sagittal reformats come out sheared and 1-row-per-slice.
    // Prefer a single-geometry stack (slabs === 1, no shear) with enough slices to
    // reformat at all; fall back to most-slices overall if none qualify.
    const reformatScore = s => s.slices.length < 2 ? -1 : (s.slabs > 1 ? 0 : 1e6) + s.slices.length;
    let def = 0;
    seriesList.forEach((s, i) => { if (reformatScore(s) > reformatScore(seriesList[def])) def = i; });
    await activateSeries(def, seriesList, job, true);
  } catch(err){
    if (err.name !== "AbortError") {
      console.error(err);
      if (activeLoadJob === job) status(err.message || String(err));
    } else if (activeLoadJob === job && !$("drop").classList.contains("hide")) {
      status("Loading cancelled. Choose a smaller study or another series.");
    }
  } finally {
    finishLoad(job);
    if (handOff && !job.controller.signal.aborted) setTimeout(() => importVolumeFiles(volumeFiles), 0);
  }
}

/* Import preflight deliberately happens after lightweight DICOM parsing but before
   decodeFrame allocates any pixel volume. Parsed datasets retain their source
   byte arrays, and the acquired-series workspace can decode/cache every selected
   series, so checking only the series first opened is not enough. The estimate
   includes those input bytes, the Int16/RGBA decoded representation, and both
   the CPU staging and GPU copy of a bounded 16-bit rendering proxy. */
function fmtBytes(bytes){
  const units = ["B", "KB", "MB", "GB"];
  let n = Math.max(0, bytes), i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${n >= 100 || i === 0 ? Math.round(n) : n.toFixed(1)} ${units[i]}`;
}
function studyMemoryPreflight(groups, inputBytes=0, deviceMemory=navigator.deviceMemory || 4){
  const proxyBudget = (deviceMemory <= 4 ? 64 : 128) * 1048576;
  let decodedBytes = 0, proxyBytes = 0;
  const series = [];
  for (const slices of groups.values()){
    const d = slices[0].ds;
    const nx = d.uint16("x00280011") || 0, ny = d.uint16("x00280010") || 0, nz = slices.length;
    const color = (d.uint16("x00280002") || 1) >= 3;
    // Meridian always keeps a signed 16-bit luminance volume; color also keeps RGBA.
    const voxelBytes = color ? 6 : 2, voxels = nx * ny * nz;
    const decoded = voxels * voxelBytes;
    // Assume a conservative 2048 3D texture edge until WebGL exposes the actual
    // device cap. This is an estimate, never a guarantee of GPU availability.
    const ds = volumeProxyFactor(nx, ny, nz, 2048, proxyBudget);
    const proxy = Math.ceil(nx / ds) * Math.ceil(ny / ds) * Math.ceil(nz / ds) * 4;
    decodedBytes += decoded; proxyBytes += proxy;
    series.push({ nx, ny, nz, color, decodedBytes:decoded, proxyBytes:proxy });
  }
  // Leave headroom for DICOM parser structures, canvas backing stores, and the
  // browser itself. Smaller-memory devices get a lower explicit study limit.
  const limitBytes = (deviceMemory <= 4 ? 768 : 1536) * 1048576;
  const totalBytes = inputBytes + decodedBytes + proxyBytes;
  return { safe: totalBytes <= limitBytes, totalBytes, limitBytes, inputBytes, decodedBytes, proxyBytes, series };
}

function populateSeriesSelect(seriesList, selected){
  const sel = $("seriesSel");
  sel.innerHTML = "";
  seriesList.forEach((s, i) => {
    const o = document.createElement("option");
    o.value = i;
    o.textContent = `${s.tag} · ${s.desc} · ${s.slices.length} slice${s.slices.length > 1 ? "s" : ""}`
      + (s.tiltMax >= 1
          ? (s.slabs > 1 ? ` · ∠${fmtDeg(s.tiltMin)}–${fmtDeg(s.tiltMax)} (${s.slabs} angles)` : ` · ∠${fmtDeg(s.tiltMax)}`)
          : "");
    sel.appendChild(o);
  });
  sel.value = selected;
  sel.hidden = seriesList.length < 2;
}

async function activateSeries(idx, seriesList, job, replaceStudy=false){
  stopCine();
  const entry = seriesList[idx];
  if (!entry) throw new Error("The selected series is no longer available.");
  if (!SUPPORTED_TS.has(entry.ts))
    throw new Error(`${entry.tag} uses transfer syntax ${TS_NAME[entry.ts] || entry.ts}, which is not supported.\nSupported: uncompressed, RLE, JPEG Lossless, JPEG-LS, JPEG 2000, 8-bit JPEG baseline.`);
  loadStatus(job, `DECODING ${entry.tag} ${progressBar(0)} 0/${entry.slices.length}`);
  const V = entry.V || await decodeVolume(entry.slices.slice(), entry.ts, {
    signal:job.controller.signal,
    onProgress:(done, total) => loadStatus(job, `DECODING ${entry.tag} ${progressBar(done/total)} ${done}/${total}`)
  });
  assertLoadActive(job);

  // Decode into a staged volume first. Cancellation and codec errors therefore
  // leave the current study and its series selector untouched.
  loadingCommit(job);
  if (replaceStudy) {
    S.seriesList = seriesList;
    populateSeriesSelect(seriesList, idx);
  } else {
    $("seriesSel").value = idx;
  }
  entry.V = V;
  buildVolume(V, entry.slices);
  S.curIdx = idx;
  press($("invert"), S.invert);
  initViews();
  await restoreAnnotations(entry);
  drawAll();
  if (S.volC && S.roi) setROI(false);
  $("drop").classList.add("hide");
  $("wl").classList.add("show");
  if (STUDY.active){ destroyStudyCells(); buildStudyCells(); }
  if ($("infoPanel").classList.contains("show")) renderInfo();
  if (!Object.values(annotationSnapshot()).some(a => a.ruler || a.roi)) status("");
  // Honor the chosen layout on the first study loaded (default: Acquired series)
  if (!S.layoutInit){ S.layoutInit = true; const m = $("layoutSel").value; if (m !== "mpr") setLayout(m); }
  renderHome(); renderSeriesWorkspace();
  navigate("viewer");
}

async function loadSeries(idx){
  const job = beginLoad("series");
  try{
    await activateSeries(idx, S.seriesList, job);
  } catch(err){
    if (err.name !== "AbortError") {
      console.error(err);
      if (activeLoadJob === job) status(err.message || String(err));
    } else if (activeLoadJob === job && !$("drop").classList.contains("hide")) {
      status("Series loading cancelled. The current series remains open.");
    }
    // keep the working volume: revert the dropdown, leave a way back (Esc / ← Back)
    if (S.vol && S.curIdx != null) $("seriesSel").value = S.curIdx;
    if (activeLoadJob === job && err.name !== "AbortError") showDrop();
  } finally {
    finishLoad(job);
  }
}
$("seriesSel").onchange = e => loadSeries(+e.target.value);

/* Per-slice tag read that understands enhanced multiframe: geometry/rescale
   tags live in per-frame (x52009230) or shared (x52009229) functional groups,
   inside the sequence FG_OF maps them to; classic files read the tag directly. */
const FG_OF = {
  x00200032:"x00209113", x00200037:"x00209116",                    // plane position / orientation
  x00280030:"x00289110", x00180050:"x00289110", x00180088:"x00289110", // pixel measures
  x00281053:"x00289145", x00281052:"x00289145",                    // pixel value transformation
  x00281050:"x00289132", x00281051:"x00289132", x00281055:"x00289132" // frame VOI LUT
};
function sliceStr(s, tag){
  if (s.nframes > 1 && FG_OF[tag]){
    for (const fgTag of ["x52009230", "x52009229"]){
      const item = s.ds.elements[fgTag]?.items?.[fgTag === "x52009230" ? s.frame : 0];
      const v = item?.dataSet?.elements?.[FG_OF[tag]]?.items?.[0]?.dataSet?.string(tag);
      if (v != null) return v;
    }
  }
  return s.ds.string(tag);
}

/* Patient-axis helpers (DICOM LPS: +X=Left, +Y=Posterior, +Z=Superior) */
const axisOf = v => { const a = v.map(Math.abs); return a.indexOf(Math.max(...a)); };
const planeOf = v => ["SAGITTAL","CORONAL","AXIAL"][axisOf(v)];
const dirLetter = v => { const i = axisOf(v); return ["RL","AP","IS"][i][v[i] >= 0 ? 1 : 0]; };
// Display L/R convention. Native geometry puts patient-Left on the viewer's right
// (radiological). Neurological convention (S.neuro, the default) mirrors any view
// whose horizontal screen axis is left/right so patient-Left sits on the left —
// the less confusing "mirror-like" view. Views without an L/R horizontal axis
// (e.g. sagittal, which runs A–P) are never flipped.
const isLR = hv => axisOf(hv) === 0;           // horizontal screen axis is patient X (L/R)
const convFlip = hv => S.neuro && isLR(hv);    // should this view be mirrored for the convention?
const PLANE_COLOR = { AXIAL:"#ff5f5f", CORONAL:"#5fe884", SAGITTAL:"#ffd75f" };
const COLOR_3D = "#ff87d7";
const esc = s => s.replace(/[<>&"'/]/g, ch => ({ "<":"&lt;", ">":"&gt;", "&":"&amp;", '"':"&quot;", "'":"&#x27;", "/":"&#x2F;" }[ch])); // also quotes — used inside title="…"

/* Obliquity: worst deviation of the acquisition axes from the nearest patient
   axis (0° = squarely axial/coronal/sagittal). Shown as a badge + tilted chip. */
const devDeg = v => { const a = v.map(Math.abs); return Math.acos(Math.min(1, Math.max(...a)/(Math.hypot(...v) || 1)))*180/Math.PI; };
const tiltOf = V => Math.max(devDeg(V.rowD), devDeg(V.colD), devDeg(V.nrm));
const fmtDeg = d => (d < 10 ? d.toFixed(1) : Math.round(d)) + "°";
const oblBadge = d => d >= 1 ? `<em class="obl" title="acquired ${fmtDeg(d)} off the patient axes">∠${fmtDeg(d)}</em>` : "";
const tiltChip = d => `<i style="transform:rotate(${Math.min(45, d)}deg)"></i>`;
/* obliquity → colour: green (square) · yellow · orange · red (steep) */
const tiltColor = d => d < 1 ? "var(--green)" : d < 8 ? "var(--yellow)" : d < 18 ? "var(--orange)" : "var(--red)";
/* angle-profile strip: one segment per angled slab, sized by its slice count */
function buildSlabBar(slabSegs, nz){
  const el = document.createElement("div");
  el.className = "slabbar";
  el.innerHTML = slabSegs.map(s =>
    `<span style="flex:${s.count};background:${tiltColor(s.tilt)}" title="${s.count} slice${s.count>1?"s":""} · ∠${fmtDeg(s.tilt)}"></span>`).join("")
    + `<i class="cur"></i>`;
  return { el, cur: el.querySelector(".cur") };
}

/* Patient-space (LPS mm) ↔ voxel mapping, for linking series with different geometry */
const v3sub = (a,b) => [a[0]-b[0], a[1]-b[1], a[2]-b[2]];
const v3dot = (a,b) => a[0]*b[0] + a[1]*b[1] + a[2]*b[2];
const v3cross = (a,b) => [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]];
/* Exact intersection of `other` with an image plane. Plane origins are the
   centres of source pixel (0,0); returned endpoints use image-edge coordinates
   (pixel centres are n+.5), clipped to the visible [0,w]×[0,h] rectangle. */
function planeIntersectionOnImage(current, other, width, height, parallelEps = 0.017){
  const direction = v3cross(current.normal, other.normal);
  if (Math.hypot(...direction) < parallelEps) return null;
  const rs = current.rowSpacing, cs = current.columnSpacing;
  const A = rs*v3dot(other.normal, current.row);
  const B = cs*v3dot(other.normal, current.column);
  const topLeft = [
    current.origin[0]-.5*rs*current.row[0]-.5*cs*current.column[0],
    current.origin[1]-.5*rs*current.row[1]-.5*cs*current.column[1],
    current.origin[2]-.5*rs*current.row[2]-.5*cs*current.column[2]
  ];
  const D = v3dot(other.normal, v3sub(topLeft, other.origin));
  const scale = Math.max(Math.abs(A), Math.abs(B), 1);
  const eps = 1e-9*scale, edgeEps = 1e-7;
  const points = [];
  const add = (x,y) => {
    if (x < -edgeEps || x > width+edgeEps || y < -edgeEps || y > height+edgeEps) return;
    x = Math.min(width, Math.max(0, x)); y = Math.min(height, Math.max(0, y));
    if (!points.some(p => Math.hypot(p[0]-x,p[1]-y) < 1e-6)) points.push([x,y]);
  };
  if (Math.abs(B) > eps){ add(0, -D/B); add(width, -(A*width+D)/B); }
  if (Math.abs(A) > eps){ add(-D/A, 0); add(-(B*height+D)/A, height); }
  if (points.length < 2) return null;
  let pair = [points[0],points[1]], far = -1;
  for (let i=0;i<points.length;i++) for (let j=i+1;j<points.length;j++){
    const d = Math.hypot(points[j][0]-points[i][0], points[j][1]-points[i][1]);
    if (d > far){ far = d; pair = [points[i],points[j]]; }
  }
  return far > 1e-6 ? { from:pair[0], to:pair[1] } : null;
}
function voxToPat(V, i, j, k){
  if (V.sliceOrigin){ // multi-slab: use slice k's actual origin & in-plane axes
    const kk = Math.max(0, Math.min(V.nz-1, Math.round(k)));
    const o = V.sliceOrigin[kk], r = V.sliceRowD[kk], c = V.sliceColD[kk];
    return [0,1,2].map(a => o[a] + r[a]*V.sx*i + c[a]*V.sy*j);
  }
  const { origin:o, rowD:r, colD:c, nrm:n, sx, sy, sz } = V;
  return [0,1,2].map(a => o[a] + r[a]*sx*i + c[a]*sy*j + n[a]*sz*k);
}
function patToVox(V, P){
  if (V.sliceOrigin){ // multi-slab: pick the nearest slice plane, project in it
    let bestK = 0, bestD = Infinity;
    for (let k=0;k<V.nz;k++){
      const o = V.sliceOrigin[k], n = V.sliceNrm[k];
      const d = Math.abs((P[0]-o[0])*n[0] + (P[1]-o[1])*n[1] + (P[2]-o[2])*n[2]);
      if (d < bestD){ bestD = d; bestK = k; }
    }
    const o = V.sliceOrigin[bestK], r = V.sliceRowD[bestK], c = V.sliceColD[bestK];
    const dx = P[0]-o[0], dy = P[1]-o[1], dz = P[2]-o[2];
    return [ (dx*r[0]+dy*r[1]+dz*r[2])/V.sx, (dx*c[0]+dy*c[1]+dz*c[2])/V.sy, bestK ];
  }
  const d = v3sub(P, V.origin);
  return [ v3dot(d, V.rowD)/V.sx, v3dot(d, V.colD)/V.sy, v3dot(d, V.nrm)/V.sz ];
}

/* Decode one series into a volume object (does not touch global state).
   Handles classic + enhanced multiframe slices (sliceStr), all SUPPORTED_TS
   codecs (decodeFrame), and color: samples==3 additionally fills an RGBA
   volume volC while vol keeps the luminance for windowing/3D/probing. */
async function decodeVolume(series, ts, options={}){
  const signal = options.signal;
  const assertDecodeActive = () => {
    if (signal?.aborted || options.cancelled?.()) throw new LoadCancelledError();
  };
  assertDecodeActive();
  const s0 = series[0], d0 = s0.ds;
  const rows = d0.uint16("x00280010"), cols = d0.uint16("x00280011");
  const bitsAlloc = d0.uint16("x00280100") || 16;
  const signed = (d0.uint16("x00280103") || 0) === 1;
  const samples = d0.uint16("x00280002") || 1;
  const planar = d0.uint16("x00280006") || 0;
  const photo = (d0.string("x00280004") || "MONOCHROME2").trim();
  const rgb = samples === 3;
  // Meridian keeps one signed 16-bit volume. 32-bit integer pixel data (seen in
  // some industrial/DICONDE exports) cannot be represented without rescaling
  // the stored values, so it is refused rather than decoded at half width.
  if (bitsAlloc > 16)
    throw new Error(`${bitsAlloc}-bit pixel data is not supported (8- and 16-bit only).`);
  const slope = parseFloat(sliceStr(s0, "x00281053")) || 1;
  const intercept = parseFloat(sliceStr(s0, "x00281052")) || 0;
  const wcs = sliceStr(s0, "x00281050"), wws = sliceStr(s0, "x00281051");
  const winNames = sliceStr(s0, "x00281055");

  // Pixel Padding Value (0028,0120) and Pixel Padding Range Limit (0028,0121):
  // the constant(s) written outside the reconstruction circle. Read defensively —
  // the VR is US or SS depending on Pixel Representation, and implicit-VR files
  // declare no VR at all — so take the raw two bytes in the pixel representation's
  // signedness, and fall back to the text form for files that write it as a string.
  // The result is coerced through Int16 exactly as the decoded voxels are below,
  // so the comparison in autoWindowOf happens in the volume's stored domain.
  const padTag = tag => {
    const el = d0.elements?.[tag];
    if (!el) return null;
    let raw = null;
    try { if (el.length >= 2) raw = signed ? d0.int16(tag) : d0.uint16(tag); } catch { raw = null; }
    if (!Number.isFinite(raw)){
      try { raw = parseFloat(d0.string(tag)); } catch { raw = null; }
    }
    return Number.isFinite(raw) ? (raw << 16 >> 16) : null;
  };
  const padValue = padTag("x00280120");
  const padLimit = padValue === null ? null : padTag("x00280121");

  // Geometry
  const ps = (sliceStr(s0, "x00280030") || "1\\1").split("\\").map(Number);
  const sy = ps[0] || 1, sx = ps[1] || 1;
  const iop = (sliceStr(s0, "x00200037") || "1\\0\\0\\0\\1\\0").split("\\").map(Number);
  const rowD = iop.slice(0,3), colD = iop.slice(3,6);

  // Per-slice orientation — a single series may contain several angled slabs
  // (e.g. disc-angled axials). Record each slice's obliquity and order the whole
  // stack along the AVERAGE normal so the slabs concatenate in anatomical order.
  const cross = (r, c) => [ r[1]*c[2]-r[2]*c[1], r[2]*c[0]-r[0]*c[2], r[0]*c[1]-r[1]*c[0] ];
  for (const s of series){
    const v = (sliceStr(s, "x00200037") || "1\\0\\0\\0\\1\\0").split("\\").map(Number);
    const r = v.slice(0,3), c = v.slice(3,6), n = cross(r, c);
    s.rowS = r; s.colS = c; s.nrmS = n;
    s.tiltS = Math.max(devDeg(r), devDeg(c), devDeg(n));
    s.iopKey = v.map(x => x.toFixed(2)).join(",");
  }
  const nrm = (() => {
    const n0 = series[0].nrmS, a = [0,0,0];
    for (const s of series){ const sg = v3dot(s.nrmS, n0) < 0 ? -1 : 1; a[0]+=sg*s.nrmS[0]; a[1]+=sg*s.nrmS[1]; a[2]+=sg*s.nrmS[2]; }
    const l = Math.hypot(a[0],a[1],a[2]) || 1; return [a[0]/l, a[1]/l, a[2]/l];
  })();

  // Sort along the average normal; fallback InstanceNumber, then frame index
  for (const s of series){
    const ipp = sliceStr(s, "x00200032");
    s.pos = ipp ? ipp.split("\\").map(Number).reduce((a,v,i)=>a+v*nrm[i],0) : null;
    s.inst = parseInt(s.ds.string("x00200013")) || 0;
  }
  series.sort((a,b)=> (a.pos!=null && b.pos!=null) ? a.pos-b.pos : (a.inst-b.inst || a.frame-b.frame));

  // through-plane spacing: median inter-slice gap (robust to jumps between slabs).
  // Each gap keeps the index of its later slice so the uniformity check below can
  // tell an intra-slab gap from a legitimate jump between slabs.
  const gapAt = [];
  for (let i=1;i<series.length;i++)
    if (series[i].pos!=null && series[i-1].pos!=null) gapAt.push({ gap:Math.abs(series[i].pos-series[i-1].pos), k:i });
  const gaps = gapAt.map(g => g.gap).sort((a,b)=>a-b);
  const medianGap = gaps.length ? gaps[gaps.length>>1] : 0;
  let sz = gaps.length ? medianGap : (parseFloat(sliceStr(s0, "x00180088")) || parseFloat(sliceStr(s0, "x00180050")) || 1);
  // Positions exist but at least half the gaps are zero: slices share positions
  // (an unsplit multi-contrast series), so no spacing could be measured at all
  // and the 1 mm below is invented. That must never pass silently — it is folded
  // into the same warning as non-uniform spacing.
  const duplicated = gaps.length > 0 && medianGap === 0;
  sz = sz || 1;

  // per-slice tilt (sorted order) and contiguous same-orientation slab segments
  const sliceTilt = series.map(s => s.tiltS);
  const slabSegs = [];
  series.forEach((s, k) => {
    const last = slabSegs[slabSegs.length-1];
    if (last && last.iop === s.iopKey) last.count++;
    else slabSegs.push({ start:k, count:1, iop:s.iopKey, tilt:s.tiltS });
  });

  // Non-uniform spacing (finding A2). The volume is built on ONE through-plane
  // step, so a stack with missing or variable slices is silently compressed or
  // stretched onto it and every through-plane distance is then wrong. Meridian
  // does not resample; it reports the condition instead of implying a grid it
  // does not have. A disc-angled multi-slab series must not raise this, so two
  // things are kept out of the comparison: the gap straddling a slab boundary,
  // which is the expected jump between separately positioned slabs, and the other
  // slabs' gaps — spacing is measured along the stack's AVERAGE normal, so slabs
  // at different angles project to legitimately different steps and each is
  // therefore judged against its own median.
  const slabStarts = new Set(slabSegs.map(s => s.start));
  const slabOf = [];
  slabSegs.forEach((seg, si) => { for (let k = seg.start; k < seg.start + seg.count; k++) slabOf[k] = si; });
  const perSlab = slabSegs.map(() => []);
  for (const g of gapAt) if (!slabStarts.has(g.k)) perSlab[slabOf[g.k]].push(g.gap);
  let uneven = false, min = Infinity, max = -Infinity;
  for (const list of perSlab){
    if (!list.length) continue;
    const med = list.slice().sort((a,b) => a-b)[list.length>>1];
    for (const g of list){
      if (g < min) min = g;
      if (g > max) max = g;
      if (med > 0 && Math.abs(g - med) > 0.1*med) uneven = true;
    }
  }
  // A stack with no gap inside any slab has nothing to measure; if its median
  // still collapsed to zero, report the range over every gap rather than nothing.
  if (duplicated && min === Infinity) for (const g of gapAt){
    if (g.gap < min) min = g.gap;
    if (g.gap > max) max = g.gap;
  }
  const gapWarn = (uneven || duplicated) && min !== Infinity
    ? { min, max, median:medianGap, assumed:sz, duplicated }
    : null;

  // One shared orientation does not imply a rigid grid: a tilted-gantry CT keeps
  // a single IOP while ImagePositionPatient drifts in-plane, so placing slice k
  // at origin + k·sz·nrm shears the whole stack. Measure the in-plane residual of
  // every slice against the first; half a pixel is the smallest drift that can
  // move a reformat by a visible amount.
  const sliceIPP = series.map(s => {
    const p = (sliceStr(s, "x00200032") || "").split("\\").map(Number);
    return p.length === 3 && p.every(Number.isFinite) ? p : null;
  });
  let shear = 0;
  // Per-slice geometry needs every slice's own IPP; without one the fallback
  // origin would be worse than the sheared grid, so leave such a stack rigid.
  if (sliceIPP.every(Boolean)) for (const p of sliceIPP){
    const d = v3sub(p, sliceIPP[0]), a = v3dot(d, nrm);
    shear = Math.max(shear, Math.hypot(d[0]-a*nrm[0], d[1]-a*nrm[1], d[2]-a*nrm[2]));
  }
  const sheared = shear > 0.5*Math.max(sx, sy);

  // Per-slice patient geometry (sorted order). A multi-slab or sheared stack has
  // no single rigid geometry, so cross-series localization must use each slice's
  // actual position/orientation — otherwise a point picked in another series lands off.
  const perSliceGeom = slabSegs.length > 1 || sheared;
  const sliceOrigin = perSliceGeom ? sliceIPP.map(p => p || [0,0,0]) : null;
  const sliceRowD   = perSliceGeom ? series.map(s => s.rowS) : null;
  const sliceColD   = perSliceGeom ? series.map(s => s.colS) : null;
  const sliceNrm    = perSliceGeom ? series.map(s => s.nrmS) : null;

  const nx = cols, ny = rows, nz = series.length;
  const guardMB = nx*ny*nz*(rgb ? 6 : 2) / 1048576;
  if (guardMB > 900) throw new Error(`Volume too large for the browser (${guardMB|0} MB).`);
  const vol = new Int16Array(nx*ny*nz);
  const volC = rgb ? new Uint8ClampedArray(nx*ny*nz*4) : null;
  let minV = Infinity, maxV = -Infinity;
  const fmeta = { rows, cols, bitsAlloc, signed, samples, planar, photo };

  for (let k = 0; k < nz; k++){
    assertDecodeActive();
    const ds = series[k].ds;
    if (ds.uint16("x00280010") !== ny || ds.uint16("x00280011") !== nx)
      throw new Error("Slice dimensions vary within the series.");
    const f = await decodeFrame(series[k], ts, fmeta);
    assertDecodeActive();
    const n = nx*ny, base = k*n;
    if (f.rgb){
      const src = f.rgb;
      for (let i=0;i<n;i++){
        const r = src[i*3], g = src[i*3+1], b = src[i*3+2], o = (base+i)*4;
        volC[o] = r; volC[o+1] = g; volC[o+2] = b; volC[o+3] = 255;
        const v = (r*77 + g*150 + b*29) >> 8; // luminance drives W/L, 3D, probe
        vol[base+i] = v; if (v<minV)minV=v; if (v>maxV)maxV=v;
      }
    } else {
      const src = f.gray;
      for (let i=0;i<n;i++){ const v = src[i]; vol[base+i] = v; if (v<minV)minV=v; if (v>maxV)maxV=v; }
    }
    if (options.onProgress) options.onProgress(k + 1, nz);
    // Some codecs resolve synchronously. Yield periodically so pointer/keyboard
    // cancellation and newer series selections are observed between frames.
    if ((k + 1) % 4 === 0 && k + 1 < nz) {
      await new Promise(resolve => setTimeout(resolve, 0));
      assertDecodeActive();
    }
  }

  // Full-range unsigned 16-bit data (BitsStored 16, values above 32767) is
  // common in industrial CT and DICONDE radiography. The Int16 volume wrapped
  // those voxels negative while minV/maxV kept the true values, so bright
  // material rendered dark and every statistic over it was wrong. Re-centre the
  // stored values by 32768 and fold the shift into the intercept: the rescaled
  // (displayed/measured) values are exactly the source values. Only volumes that
  // actually exceed the Int16 range take this path, so every other series keeps
  // its stored values and DICOM rescale unchanged.
  let interceptOut = intercept, storageOffset = 0, padOut = padValue, padLimitOut = padLimit;
  if (!rgb && !signed && bitsAlloc === 16 && maxV > 32767){
    storageOffset = 32768;
    for (let i = 0; i < vol.length; i++){
      const raw = vol[i] < 0 ? vol[i] + 65536 : vol[i]; // undo the wrap: the source is unsigned
      vol[i] = raw - 32768;
    }
    minV -= 32768; maxV -= 32768;
    interceptOut = intercept + slope*32768;
    const shiftPad = p => p === null ? null : (p < 0 ? p + 65536 : p) - 32768;
    padOut = shiftPad(padValue); padLimitOut = shiftPad(padLimit);
  }

  const origin = (sliceStr(series[0], "x00200032") || "0\\0\\0").split("\\").map(Number);

  const wcList = (wcs || "").split("\\").map(Number).filter(Number.isFinite);
  const wwList = (wws || "").split("\\").map(Number).filter(Number.isFinite);
  const nameList = (winNames || "").split("\\");
  const storedWindows = wcList.map((wc, i) => ({ wc, ww:Math.max(1,wwList[i] || wwList[0] || 1), name:(nameList[i] || "").trim() }));
  return {
    vol, volC, nx, ny, nz, sx, sy, sz, slope, intercept:interceptOut, minV, maxV,
    padValue:padOut, padLimit:padLimitOut, storageOffset,
    rowD, colD, nrm, origin, sliceTilt, slabSegs, sliceShear: sheared ? shear : 0, gapWarn,
    sliceOrigin, sliceRowD, sliceColD, sliceNrm,
    photoInvert: photo === "MONOCHROME1",
    storedWC: storedWindows[0]?.wc ?? null,
    storedWW: storedWindows[0]?.ww ?? null,
    storedWindows,
    labels: { XY: planeOf(nrm), YZ: planeOf(rowD), XZ: planeOf(colD) }
  };
}

function buildVolume(V, series){
  Object.assign(S, {
    vol:V.vol, volC:V.volC || null, nx:V.nx, ny:V.ny, nz:V.nz, sx:V.sx, sy:V.sy, sz:V.sz,
    slope:V.slope, intercept:V.intercept, minV:V.minV, maxV:V.maxV, storageOffset:V.storageOffset || 0,
    padValue:V.padValue ?? null, padLimit:V.padLimit ?? null,
    storedWC:V.storedWC, storedWW:V.storedWW, storedWindows:V.storedWindows, invert:V.photoInvert,
    rowD:V.rowD, colD:V.colD, nrm:V.nrm, origin:V.origin, labels:V.labels,
    sliceTilt:V.sliceTilt, slabSegs:V.slabSegs, sliceShear:V.sliceShear || 0, gapWarn:V.gapWarn || null,
    sliceOrigin:V.sliceOrigin, sliceRowD:V.sliceRowD, sliceColD:V.sliceColD, sliceNrm:V.sliceNrm,
    ix:V.nx>>1, iy:V.ny>>1, iz:V.nz>>1,
    rotK:null, rotAng:0 // reset oblique for the new volume
  });
  autoWindow();
  const d0 = series[0].ds;
  configureWindowPresets(isHounsfield(d0));
  const pn = d0.string("x00100010") || "—";
  const desc = d0.string("x0008103e") || d0.string("x00081030") || "";
  S.meta = `${pn.replace(/\^/g," ").trim()} · ${desc} · ${V.nx}×${V.ny}×${V.nz} · ${S.sx.toFixed(2)}/${S.sy.toFixed(2)}/${S.sz.toFixed(2)} mm`;
  const tmin = Math.min(...S.sliceTilt), tmax = Math.max(...S.sliceTilt);
  const angMeta = tmax < 1 ? ""
    : S.slabSegs.length > 1
      ? `<span style="color:var(--orange)">∠${fmtDeg(tmin)}–${fmtDeg(tmax)} · ${S.slabSegs.length} ANGLES</span>`
      : `<span style="color:var(--orange)">∠${fmtDeg(tmax)} OBLIQUE</span>`;
  // Slice origins drift in-plane (tilted gantry): the stack is reformatted from
  // each slice's own position, and no single rigid grid describes it.
  const shearMeta = S.sliceShear > 0
    ? `<span style="color:var(--orange)" title="slice origins drift up to ${S.sliceShear.toFixed(2)} mm in-plane; per-slice geometry is in use">⇗ SHEARED STACK ${S.sliceShear.toFixed(1)} mm</span>`
    : "";
  // Through-plane distance assumes ONE spacing for the whole stack. Missing or
  // variable slices — and duplicate positions that leave no spacing to measure —
  // make that assumption wrong, so say so rather than reformat in silence.
  const gw = S.gapWarn;
  const gapRange = gw ? `${gw.min.toFixed(1)}–${gw.max.toFixed(1)} mm` : "";
  const gapMeta = !gw ? "" : `<span style="color:var(--orange)" title="${esc(
      (gw.duplicated
        ? `slices share positions, so no through-plane spacing could be measured and ${S.sz.toFixed(2)} mm is assumed`
        : `inter-slice gaps run ${gapRange} but the volume is built on the median ${gw.median.toFixed(2)} mm`)
      + " — through-plane distances, reformats and 3D proportions may be wrong. Meridian does not resample the stack."
    )}">≠ SPACING ${gw.duplicated ? `DUPLICATE POSITIONS · ${S.sz.toFixed(2)} mm ASSUMED` : gapRange}</span>`;
  S.metaHTML =
    `<b>${esc(pn.replace(/\^/g," ").trim())}</b><span>${esc(desc)}</span>` +
    `<span>${V.nx}×${V.ny}×${V.nz} vox</span>` +
    `<span>${S.sx.toFixed(2)}/${S.sy.toFixed(2)}/${S.sz.toFixed(2)} mm</span>` +
    angMeta + shearMeta + gapMeta;
  $("meta").innerHTML = S.metaHTML;
}
