"use strict";
/* ============================================================
   Annotation persistence and portable-file contract
   ============================================================ */
/* Records contain geometry-relative coordinates and DICOM UIDs, never pixels
   or patient metadata. Storage errors fail closed: opening the database never
   deletes it, and user-visible state changes only after a transaction commits. */
const ANNOTATION_DB_NAME = "meridian-annotations";
const ANNOTATION_SCHEMA_VERSION = 1;
const ANNOTATION_FILE_LIMIT = 1024 * 1024;
const ANNOTATION_PLANES = ["XY", "XZ", "YZ"];
const ANNOTATIONS = { db:null, opening:null, key:"", writeTimer:0, pending:null, revision:0, epoch:0, session:0 };
let annotationNoticeTimer = 0;

function annotationNotice(message, error=false){
  const el = $("annotationNotice");
  clearTimeout(annotationNoticeTimer);
  el.textContent = message || "";
  el.classList.toggle("error", error);
  el.classList.toggle("show", !!message);
  if (message) annotationNoticeTimer = setTimeout(() => el.classList.remove("show"), error ? 8000 : 4500);
}

function annotationKey(entry = S.seriesList[S.curIdx]){
  const first = entry?.slices?.[0];
  const d = first?.ds;
  const study = d?.string("x0020000d") || "study-unknown";
  const series = d?.string("x0020000e") || (first?.name ? `series-${first.name}` : "series-unknown");
  // A multi-echo acquisition splits into several series entries under ONE
  // SeriesInstanceUID (see echoOf in app-shell.js). Without the echo
  // discriminator they would share one annotation record and overwrite each
  // other. Entries that were not split carry no echoKey, so their keys — and any
  // record already stored under them — are unchanged.
  return `${study}/${series}${entry?.echoSplit ? `/${entry.echoKey}` : ""}`;
}

/* Bumping the epoch invalidates any open still in flight. Without it, a request
   issued before the close installs its connection afterwards, and that orphan
   connection then blocks deleteDatabase. */
function closeAnnotationDB(){
  ANNOTATIONS.epoch++;
  ANNOTATIONS.db?.close();
  ANNOTATIONS.db = null;
  ANNOTATIONS.opening = null;
}

/* Explicit maintenance/test hook. Ordinary read/open errors must never call it. */
function resetAnnotationDB(){
  cancelPendingAnnotationWrite();
  closeAnnotationDB();
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(ANNOTATION_DB_NAME);
    // `blocked` is transient, not a failure: the request stays pending and still
    // completes once the other connection closes. Rejecting here reported a
    // failure for a delete that then destroyed the database anyway — the exact
    // inverse of this module's fail-closed contract. Wait instead.
    req.onblocked = () => console.warn("Annotation storage reset is waiting for another connection to close.");
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error("Could not reset annotation storage."));
  });
}

function openAnnotationDB(){
  if (ANNOTATIONS.db) return Promise.resolve(ANNOTATIONS.db);
  if (ANNOTATIONS.opening) return ANNOTATIONS.opening;
  const epoch = ANNOTATIONS.epoch;
  const opening = new Promise((resolve, reject) => {
    const req = indexedDB.open(ANNOTATION_DB_NAME, ANNOTATION_SCHEMA_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains("series"))
        req.result.createObjectStore("series", { keyPath:"key" });
    };
    req.onsuccess = () => {
      const db = req.result;
      if (epoch !== ANNOTATIONS.epoch){
        // Closed (or reset) while this open was in flight — do not install it.
        db.close();
        reject(new Error("Annotation storage was closed while opening."));
        return;
      }
      db.onversionchange = () => {
        db.close();
        if (ANNOTATIONS.db === db) ANNOTATIONS.db = null;
      };
      ANNOTATIONS.db = db;
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error("Could not open annotation storage."));
  });
  ANNOTATIONS.opening = opening.finally(() => { ANNOTATIONS.opening = null; });
  return ANNOTATIONS.opening;
}

async function annotationRequest(mode, makeRequest){
  const db = await openAnnotationDB();
  return new Promise((resolve, reject) => {
    let request;
    let transaction;
    try {
      transaction = db.transaction("series", mode);
      transaction.oncomplete = () => resolve(request?.result);
      transaction.onabort = () => reject(transaction.error || request?.error || new Error("Annotation transaction was aborted."));
      request = makeRequest(transaction.objectStore("series"));
    } catch (error) {
      try { transaction?.abort(); } catch {}
      reject(error);
    }
  });
}

async function annotationRecord(key){
  return (await annotationRequest("readonly", store => store.get(key))) || null;
}

function annotationSnapshot(){
  const out = {};
  for (const k of ANNOTATION_PLANES){
    const v = views[k];
    if (v.ruler) out[k] = { ...(out[k] || {}), ruler:{...v.ruler} };
    if (v.roi) out[k] = { ...(out[k] || {}), roi:{...v.roi} };
  }
  return out;
}

function applyAnnotationSnapshot(snapshot){
  for (const k of ANNOTATION_PLANES){
    views[k].ruler = snapshot[k]?.ruler ? {...snapshot[k].ruler} : null;
    views[k].roi = snapshot[k]?.roi ? {...snapshot[k].roi} : null;
  }
}

function syncAnnotationButton(){
  const has = Object.values(annotationSnapshot()).some(a => a.ruler || a.roi);
  $("clearAnnotations").disabled = !S.vol || !has;
  $("exportAnnotations").disabled = !S.vol || !has;
  $("importAnnotations").disabled = !S.vol;
}

async function writeAnnotations(key = ANNOTATIONS.key, annotations = annotationSnapshot()){
  if (!key) return;
  if (Object.keys(annotations).length) {
    await annotationRequest("readwrite", store => store.put({
      key, version:ANNOTATION_SCHEMA_VERSION, savedAt:Date.now(), annotations
    }));
  } else {
    await annotationRequest("readwrite", store => store.delete(key));
  }
}

function cancelPendingAnnotationWrite(){
  clearTimeout(ANNOTATIONS.writeTimer);
  ANNOTATIONS.writeTimer = 0;
  ANNOTATIONS.pending = null;
  ANNOTATIONS.revision++;
}

async function flushPendingAnnotationWrite(){
  const pending = ANNOTATIONS.pending;
  if (!pending) return;
  clearTimeout(ANNOTATIONS.writeTimer);
  ANNOTATIONS.writeTimer = 0;
  ANNOTATIONS.pending = null;
  if (pending.revision !== ANNOTATIONS.revision) return;
  try {
    await writeAnnotations(pending.key, pending.annotations);
  } catch (error) {
    console.warn("Could not save annotations", error);
    annotationNotice("Could not save annotations locally. Export them before closing this study.", true);
  }
}

function persistAnnotations(){
  cancelPendingAnnotationWrite();
  const pending = {
    key:ANNOTATIONS.key,
    annotations:annotationSnapshot(),
    revision:ANNOTATIONS.revision
  };
  ANNOTATIONS.pending = pending;
  ANNOTATIONS.writeTimer = setTimeout(() => { flushPendingAnnotationWrite(); }, 120);
  syncAnnotationButton();
}

function annotationLimits(k){
  const canvas = views[k]?.c;
  const sliceMax = k === "XY" ? S.nz - 1 : k === "XZ" ? S.ny - 1 : S.nx - 1;
  return { x:canvas?.width - 1, y:canvas?.height - 1, slice:sliceMax };
}

function checkedAnnotation(value, k, kind){
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const coords = [value.x0, value.y0, value.x1, value.y1];
  if (!coords.every(Number.isFinite)) return null;
  const limit = annotationLimits(k);
  if (!Number.isFinite(limit.x) || !Number.isFinite(limit.y)) return null;
  if (value.x0 < 0 || value.x0 > limit.x || value.x1 < 0 || value.x1 > limit.x ||
      value.y0 < 0 || value.y0 > limit.y || value.y1 < 0 || value.y1 > limit.y) return null;
  const clean = { x0:value.x0, y0:value.y0, x1:value.x1, y1:value.y1 };
  if (kind === "roi") {
    if (!Number.isFinite(value.at) || value.at < 0 || value.at > limit.slice) return null;
    clean.at = value.at;
  }
  return clean;
}

function checkedAnnotationSet(input, strict=false){
  if (!input || typeof input !== "object" || Array.isArray(input))
    return { annotations:{}, count:0, invalid:1 };
  let count = 0, invalid = 0;
  const annotations = {};
  if (strict) invalid += Object.keys(input).filter(k => !ANNOTATION_PLANES.includes(k)).length;
  for (const k of ANNOTATION_PLANES){
    const plane = input[k];
    if (plane == null) continue;
    if (typeof plane !== "object" || Array.isArray(plane)) { invalid++; continue; }
    if (strict) invalid += Object.keys(plane).filter(kind => kind !== "ruler" && kind !== "roi").length;
    for (const kind of ["ruler", "roi"]){
      if (!(kind in plane)) continue;
      const clean = checkedAnnotation(plane[kind], k, kind);
      if (!clean) { invalid++; continue; }
      annotations[k] = { ...(annotations[k] || {}), [kind]:clean };
      count++;
    }
  }
  return { annotations, count, invalid };
}

// A series UID alone cannot distinguish A → B → A. Every activation owns a
// session; edits/clear/import advance revision so late reads cannot undo them.
function annotationContext(){
  return { key:ANNOTATIONS.key, session:ANNOTATIONS.session, revision:ANNOTATIONS.revision };
}
function annotationContextIsCurrent(context){
  return context.key === ANNOTATIONS.key && context.session === ANNOTATIONS.session &&
    context.revision === ANNOTATIONS.revision;
}

async function restoreAnnotations(entry){
  ANNOTATIONS.session++;
  ANNOTATIONS.key = annotationKey(entry);
  const context = annotationContext();
  // A newer import may fail without replacing this volume. Ownership follows
  // committed activations, so that surviving series can still finish restoring.
  const current = () => annotationContextIsCurrent(context);
  applyAnnotationSnapshot({});
  try {
    const record = await annotationRecord(context.key);
    if (!current()) return { count:0, error:null, stale:true };
    if (!record) { syncAnnotationButton(); return { count:0, error:null }; }
    if (record.version !== ANNOTATION_SCHEMA_VERSION)
      throw new Error(`Unsupported saved annotation version ${record.version ?? "unknown"}.`);
    const checked = checkedAnnotationSet(record.annotations);
    if (checked.invalid) throw new Error("Saved annotations do not match this series geometry.");
    applyAnnotationSnapshot(checked.annotations);
    annotationNotice(`Restored ${checked.count} saved annotation${checked.count === 1 ? "" : "s"} for this series.`);
    syncAnnotationButton();
    return { count:checked.count, error:null };
  } catch (error) {
    if (!current()) return { count:0, error:null, stale:true };
    console.warn("Could not restore annotations", error);
    annotationNotice("Saved annotations are unavailable; Meridian preserved the existing database.", true);
    syncAnnotationButton();
    return { count:0, error };
  }
}

async function clearAnnotations(){
  cancelPendingAnnotationWrite();
  const context = annotationContext();
  try {
    await writeAnnotations(context.key, {});
    if (!annotationContextIsCurrent(context)) return;
    applyAnnotationSnapshot({});
    syncAnnotationButton(); drawAll();
    annotationNotice("Cleared saved annotations for this series.");
  } catch (error) {
    if (!annotationContextIsCurrent(context)) return;
    console.error(error);
    annotationNotice("Could not clear saved annotations; the existing record was preserved.", true);
  }
}

function exportAnnotations(){
  const snapshot = annotationSnapshot();
  if (!Object.keys(snapshot).length) { annotationNotice("No annotations to export.", true); return; }
  const payload = {
    application:"Meridian",
    schemaVersion:ANNOTATION_SCHEMA_VERSION,
    exportedAt:new Date().toISOString(),
    seriesKey:ANNOTATIONS.key,
    dimensions:[S.nx, S.ny, S.nz],
    annotations:snapshot
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type:"application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const filename = `meridian-annotations-${(ANNOTATIONS.key || "series").replace(/[\/\\?%*:|"<>]/g, "_")}.json`;
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  annotationNotice(`Exported annotations to ${filename}`);
}

function validateAnnotationImport(data){
  if (!data || typeof data !== "object" || data.application !== "Meridian")
    throw new Error("Invalid annotation file format.");
  if (data.schemaVersion !== ANNOTATION_SCHEMA_VERSION)
    throw new Error(`Unsupported annotation schema version ${data.schemaVersion ?? "missing"}.`);
  if (data.seriesKey !== ANNOTATIONS.key)
    throw new Error("This annotation file belongs to a different DICOM series.");
  if (data.dimensions && (!Array.isArray(data.dimensions) || data.dimensions.length !== 3 ||
      data.dimensions.some((n, i) => n !== [S.nx, S.ny, S.nz][i])))
    throw new Error("This annotation file does not match the active series dimensions.");
  const checked = checkedAnnotationSet(data.annotations, true);
  if (checked.invalid) throw new Error("Annotation file contains invalid or out-of-bounds geometry.");
  if (!checked.count) throw new Error("No valid ruler or ROI annotations found in file.");
  return checked;
}

async function importAnnotationsFile(file){
  if (!file) return;
  let context = annotationContext();
  try {
    if (file.size > ANNOTATION_FILE_LIMIT) throw new Error("Annotation file is unexpectedly large (limit: 1 MB).");
    await flushPendingAnnotationWrite();
    if (!annotationContextIsCurrent(context)) return;
    const text = await file.text();
    if (!annotationContextIsCurrent(context)) return;
    const checked = validateAnnotationImport(JSON.parse(text));
    const merged = annotationSnapshot();
    for (const k of ANNOTATION_PLANES) if (checked.annotations[k])
      merged[k] = { ...(merged[k] || {}), ...checked.annotations[k] };
    cancelPendingAnnotationWrite();
    context = annotationContext();
    await writeAnnotations(context.key, merged);
    if (!annotationContextIsCurrent(context)) return;
    applyAnnotationSnapshot(merged);
    syncAnnotationButton(); drawAll();
    annotationNotice(`Imported ${checked.count} annotation${checked.count === 1 ? "" : "s"} from ${file.name}`);
  } catch (error) {
    if (!annotationContextIsCurrent(context)) return;
    console.error(error);
    annotationNotice(`Import annotations failed: ${error.message || error}`, true);
  }
}

addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") flushPendingAnnotationWrite();
});
