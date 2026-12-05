"use strict";
/* ============================================================
   Study layout — every series in its acquired plane, no reformats
   ============================================================ */
const STUDY = { active:false, cells:[], P:null, gridMode:"auto", primaryKey:null, hover:null, crossOnly:true, linkZoom:true, splitWeights:{}, heroShare:{wide:null,tall:null} }; // P = shared crosshair point, patient LPS mm

/* Linked zoom: with STUDY.linkZoom on, zooming/resetting one acquired view drives
   every other cell to the same zoom level, each anchored on the SHARED crosshair
   point so the same anatomy stays centered across views (pairs with true-scale —
   all cells stay at one mm/px even when magnified). Pan stays per-view. */
function crosshairQ(st){ // normalized [0..1] position of STUDY.P within this cell's image
  if (!STUDY.P) return [0.5, 0.5];
  const [i, j] = patToVox(st.V, STUDY.P);
  let qx = (i+.5)/st.V.nx; if (st.mirror) qx = 1-qx;
  return [clamp(qx, 1), clamp((j+.5)/st.V.ny, 1)];
}
function syncZoom(z, exceptSt){
  if (!STUDY.linkZoom) return;
  for (const st of STUDY.cells){
    if (st === exceptSt || !st.canvas) continue;
    const [qx, qy] = crosshairQ(st);
    vpZoomTo(st.canvas, st, qx, qy, z);
  }
}

/* Focus point's VERTICAL screen level in a cell, normalized to half the cell
   height (0 = centre, ±1 = top/bottom edge). Lets every view be pinned to one
   shared level so the same height reads across all cells. */
function focusLevel(st){
  if (!st.canvas) return 0;
  const [, qy] = crosshairQ(st);
  return (((qy-0.5)*(st.zoom||1) + (st.panY||0)) * st.canvas.offsetHeight) / (st.cell.clientHeight/2 || 1);
}
/* Bring a cell's focus point into line with the rest: pin it VERTICALLY to the
   shared level `vLevel` (so everything falls the same height, always), while
   keeping it HORIZONTALLY in view with a margin (managed near the edge, not
   hard-recentered). No-op at 1× — nothing is hidden to pan. */
function syncFocusTo(st, vLevel, margin = 0.14){
  const z = st.zoom || 1;
  if (z <= 1 || !STUDY.P || !st.canvas) return;
  const cv = st.canvas, bw = cv.offsetWidth, bh = cv.offsetHeight;
  const cw = st.cell.clientWidth, ch = st.cell.clientHeight;
  if (!bw || !bh || !cw || !ch) return;
  const [qx, qy] = crosshairQ(st);
  const limX = cw/2 - margin*cw, offX = ((qx-0.5)*z + (st.panX||0))*bw; // horizontal: keep in view
  if (offX >  limX) st.panX -= (offX - limX)/bw;
  else if (offX < -limX) st.panX += (-limX - offX)/bw;
  st.panY = (vLevel*ch/2)/bh - (qy-0.5)*z;                              // vertical: pin to shared level
  vpApply(cv, st);
}
/* The view being interacted with sets the shared vertical level; every other
   zoomed view falls in line so all cells stay level, always. */
function broadcastFocus(activeSt){
  const vLevel = focusLevel(activeSt);
  for (const st of STUDY.cells) if (st !== activeSt) syncFocusTo(st, vLevel);
}

/* ── MPR analogs of the sync helpers ── the three planes share ONE volume, so the
   crosshair is the voxel S.ix/iy/iz projected into each plane (mirror-aware).
   Skipped in oblique mode, where the crosshair comes from the rotated OB.P. */
const MPR_PLANES = ["XY","XZ","YZ"];
function mprQ(k){ // normalized [0..1] crosshair position within plane k's image
  let qx, qy;
  if (k === "XY"){ qx = (S.ix+.5)/S.nx; qy = (S.iy+.5)/S.ny; }
  else if (k === "XZ"){ qx = (S.ix+.5)/S.nx; qy = (S.iz+.5)/S.nz; }
  else { qx = (S.iy+.5)/S.ny; qy = (S.iz+.5)/S.nz; }
  if (views[k].mirror) qx = 1 - qx; // undo the L/R display flip
  return [clamp(qx, 1), clamp(qy, 1)];
}
function mprLevel(k){
  const cv = views[k].c;
  if (!cv.offsetHeight) return 0;
  const [, qy] = mprQ(k);
  return (((qy-0.5)*(views[k].zoom||1) + (views[k].panY||0)) * cv.offsetHeight) / (cv.parentElement.clientHeight/2 || 1);
}
function mprSyncFocusTo(k, vLevel, margin = 0.14){
  const v = views[k], z = v.zoom || 1;
  if (z <= 1 || !S.vol) return;
  const cv = v.c, bw = cv.offsetWidth, bh = cv.offsetHeight, cell = cv.parentElement;
  const cw = cell.clientWidth, ch = cell.clientHeight;
  if (!bw || !bh || !cw || !ch) return;
  const [qx, qy] = mprQ(k);
  const limX = cw/2 - margin*cw, offX = ((qx-0.5)*z + (v.panX||0))*bw; // horizontal: keep in view
  if (offX >  limX) v.panX -= (offX - limX)/bw;
  else if (offX < -limX) v.panX += (-limX - offX)/bw;
  v.panY = (vLevel*ch/2)/bh - (qy-0.5)*z;                              // vertical: pin to shared level
  vpApply(cv, v);
}
function mprBroadcast(activeK){
  if (S.rotK) return; // oblique: crosshair is OB.P, not the orthogonal voxel
  const vLevel = mprLevel(activeK);
  for (const k of MPR_PLANES) if (k !== activeK) mprSyncFocusTo(k, vLevel);
}
function mprSyncZoom(z, exceptK){
  if (!STUDY.linkZoom || S.rotK) return;
  for (const k of MPR_PLANES){
    if (k === exceptK) continue;
    const [qx, qy] = mprQ(k);
    vpZoomTo(views[k].c, views[k], qx, qy, z);
  }
}

/* Non-tomographic modalities — captures (US, endoscopy, photos, secondary
   capture). These carry no cross-sectional geometry, so an MPR study grid
   can only show them as-acquired, never reformatted. Hidden by default. */
const SECONDARY_MOD = new Set(["US","XC","GM","ES","OP","OT","SC","OPT","OPV","IVUS"]);
/* True when a series belongs in the cross-sectional study grid. Color pixel
   data (RGB/YBR) is likewise never CT/MR volume data. */
const isTomographic = e => !e.color && !SECONDARY_MOD.has(e.modality);

$("layoutSel").onchange = e => setLayout(e.target.value);
function updateSplitUI(){
  const m = /^(\d+)x(\d+)$/.exec(STUDY.gridMode);
  $("panelSizeRow").hidden = !(STUDY.active && m && (+m[1] === 1 || +m[2] === 1));
}
$("gridSel").onchange = e => { STUDY.gridMode = e.target.value; updateSplitUI(); layoutCells(); };
$("resetPanels").onclick = () => { delete STUDY.splitWeights[STUDY.gridMode]; layoutCells(); };
$("crossOnly").querySelector("input").onchange = e => {
  STUDY.crossOnly = e.target.checked;
  if (STUDY.active){ destroyStudyCells(); buildStudyCells(); }
};
function setLayout(mode){
  stopCine();
  if (mode === "study" && $("v3d").parentElement.classList.contains("volume-max")) toggleVolumeMax(false);
  if (S.rotK) obExit(); // the study grid has no oblique state — leave clean
  STUDY.active = mode === "study";
  $("gridSel").hidden = !STUDY.active;
  $("crossOnly").hidden = !STUDY.active;
  updateSplitUI();
  document.querySelectorAll("#grid > .cell.mpr").forEach(c => c.style.display = STUDY.active ? "none" : "");
  destroyStudyCells();
  if (STUDY.active) buildStudyCells(); else layoutCells();
  $("measure").disabled = STUDY.active;
  $("roiBtn").disabled = STUDY.active || !!S.volC;
  $("spineBtn").disabled = STUDY.active || !spineAvailable();
  syncToolTitles();
  if (STUDY.active && SPINE.mode) spineClear(true); // abandon a half-done seed pick; a traced line survives the round trip
  if (STUDY.active) setMeasure(false);
  if (STUDY.active) setROI(false);
  else if (S.vol){
    // carry the shared point back into the MPR crosshair
    if (STUDY.P && S.origin){
      const [i, j, k] = patToVox(S, STUDY.P);
      S.ix = clamp(Math.round(i), S.nx-1);
      S.iy = clamp(Math.round(j), S.ny-1);
      S.iz = clamp(Math.round(k), S.nz-1);
    }
    drawAll();
  }
}
function destroyStudyCells(){
  if (CINE.playing && CINE.target?.type === "study") stopCine();
  studyBuildId++; // invalidate any in-flight async build — it must not re-append cells after this
  document.querySelectorAll("#grid .study-cell").forEach(n => n.remove());
  STUDY.cells = [];
  STUDY.hover = null;
}
function drawStudyAll(){ for (const st of STUDY.cells) st.draw && st.draw(); }
function acquiredSlicePlane(V, index){
  const k=Math.max(0,Math.min(V.nz-1,Math.round(index)));
  return {
    origin:V.sliceOrigin ? V.sliceOrigin[k]
      : [V.origin[0]+V.nrm[0]*V.sz*k,V.origin[1]+V.nrm[1]*V.sz*k,V.origin[2]+V.nrm[2]*V.sz*k],
    row:V.sliceRowD ? V.sliceRowD[k] : V.rowD,
    column:V.sliceColD ? V.sliceColD[k] : V.colD,
    normal:V.sliceNrm ? V.sliceNrm[k] : V.nrm,
    rowSpacing:V.sx,columnSpacing:V.sy
  };
}

/* Promote a study cell to the primary (hero) view — rendered at max height */
function setPrimary(st){
  if (!st) return;
  STUDY.primaryKey = st.key;
  STUDY.gridMode = "auto";
  $("gridSel").value = "auto";
  updateSplitUI();
  document.querySelectorAll(".study-cell").forEach(c => {
    c.classList.toggle("primary", c === st.cell);
    const pin = c.querySelector(".pin");
    if (pin) press(pin, c === st.cell);
  });
  layoutCells();
}

let studyBuildId = 0; // decode is async — a newer build (or destroy) supersedes any in-flight one
async function buildStudyCells(){
  const build = ++studyBuildId;
  const grid = $("grid");
  // seed the shared point from the MPR crosshair for layout continuity
  if (S.vol && S.origin) STUDY.P = voxToPat(S, S.ix, S.iy, S.iz);
  // decode everything, then join series sharing one stack geometry (e.g. sag T1 + T2)
  // Cross-sectional filter: drop US/color/secondary captures — but never blank
  // the grid, so fall back to all series if none are tomographic.
  const tomo = S.seriesList.filter(isTomographic);
  const seriesForGrid = (STUDY.crossOnly && tomo.length) ? tomo : S.seriesList;
  const hidden = STUDY.crossOnly ? S.seriesList.length - seriesForGrid.length : 0;
  const items = [], failed = [];
  for (const entry of seriesForGrid){
    try {
      if (!SUPPORTED_TS.has(entry.ts)) throw new Error(`${TS_NAME[entry.ts] || entry.ts} — not supported`);
      if (!entry.V) entry.V = await decodeVolume(entry.slices.slice(), entry.ts, {
        cancelled:() => build !== studyBuildId
      });
      if (!entry.win) entry.win = autoWindowOf(entry.V);
      items.push({ entry, V: entry.V, wc: entry.win.wc, ww: entry.win.ww });
    } catch(err){ failed.push({ entry, msg: err.message || String(err) }); }
    if (build !== studyBuildId) return; // superseded while decoding
  }
  const groups = new Map();
  for (const it of items){
    const g = it.V;
    const key = [g.nx, g.ny, g.nz, g.origin.map(v => v.toFixed(1)), g.nrm.map(v => v.toFixed(3))].join("|");
    (groups.get(key) || groups.set(key, []).get(key)).push(it);
  }
  const orderedGroups = [...groups.values()].sort((a,b) =>
    axisOf(a[0].V.nrm) - axisOf(b[0].V.nrm) || a[0].entry.num - b[0].entry.num);
  for (const variants of orderedGroups){
    const V = variants[0].V; // shared geometry
    const st = { variants, cur:0, V, iz: V.nz>>1, userMirror:false, mirror:convFlip(V.rowD), zoom:1, panX:0, panY:0, key: variants.map(v => v.entry.tag).join("+") };
    const cell = document.createElement("div");
    cell.className = "cell study-cell";
    cell.dataset.aspect = (V.nx*V.sx)/(V.ny*V.sy);
    cell.dataset.nz = V.nz;
    grid.appendChild(cell);
    const color = PLANE_COLOR[V.labels.XY] || "#f0954e";
    cell.style.setProperty("--pc", color);
    const tmax = Math.max(...V.sliceTilt), tmin = Math.min(...V.sliceTilt);
    const multi = V.slabSegs.length > 1;
    const angBadge = tmax < 1 ? "" : multi ? `<em class="obl">∠${fmtDeg(tmin)}–${fmtDeg(tmax)}</em>` : oblBadge(tmax);
    // A sheared single-slab series (constant IOP, IPP drifting in-plane — the
    // tilted-gantry case) carries slabSegs.length === 1 and no useful tilt
    // angle, so angBadge above misses it entirely. Give it its own indicator
    // so the per-cell view says the same thing the study-level badge does.
    const shearBadge = V.sliceShear > 0
      ? `<em class="obl" title="slice origins drift up to ${V.sliceShear.toFixed(2)} mm in-plane across this series — no single rigid grid describes it">⇗ ${V.sliceShear.toFixed(1)} mm</em>`
      : "";
    // The echoes of one dual-echo series share a series number AND a contrast
    // token, so the tag cannot separate them — the echo label is what does.
    const contrast = it => {
      const token = (it.entry.desc.match(/T1|T2|STIR|TIRM|FLAIR|PD|DWI|Myelo/i) || [it.entry.tag])[0];
      return it.entry.echoSplit ? `${token} ${it.entry.echoLabel}` : token;
    };
    // Tab labels: the coarse contrast token (T1/T2/…), but when several variants
    // share the same token (e.g. multiple T1 acquisitions) it alone is useless —
    // disambiguate those by appending the series tag so every tab is distinct.
    const tokens = variants.map(contrast);
    const tabLabel = (it, i) => esc(tokens.filter(t => t === tokens[i]).length > 1 ? `${tokens[i]} ${it.entry.tag}` : tokens[i]);
    const label = variants.length > 1
      ? `${V.labels.XY} ×${variants.length}`
      : `${variants[0].entry.tag} · ${esc(variants[0].entry.desc)} · ${V.labels.XY}`;
    cell.innerHTML = `
      <canvas class="slice"></canvas>
      <div class="tag">${tiltChip(tmax)}<span class="lbl">${label}</span>${angBadge}${shearBadge}<em class="raw">ACQUIRED</em></div>
      ${variants.length > 1 ? `<div class="tabs">${variants.map((it,i) =>
        `<button data-i="${i}"${i ? "" : ' class="active"'} aria-pressed="${String(!i)}" title="${it.entry.tag} · ${esc(it.entry.desc)}">${tabLabel(it,i)}</button>`).join("")}</div>` : ""}
      <button class="pin" aria-label="Make this the primary view" aria-pressed="false" title="Make this the primary view — max height"><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="3" y="3" width="14" height="14" rx="2"/><path d="M8 5h7v7M15 5 8 12"/></svg><span class="touch-label">Main</span></button>
      <button class="mirror" aria-label="Mirror left to right" aria-pressed="false" title="Mirror left–right (display only)"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 3v14M8 7l-3 3 3 3M12 7l3 3-3 3"/></svg><span class="touch-label">Flip</span></button>
      <div class="info"></div>
      <span class="om t"></span><span class="om b"></span><span class="om l"></span><span class="om r"></span>
      <input type="range" min="0" max="${V.nz-1}" step="1" value="${st.iz}" aria-label="Slice">`;
    const cv = cell.querySelector("canvas"), sl = cell.querySelector("input"), info = cell.querySelector(".info");
    cv.width = V.nx; cv.height = V.ny;
    cv.style.aspectRatio = `${V.nx*V.sx} / ${V.ny*V.sy}`;
    cv.dataset.mmw = V.nx*V.sx; cv.dataset.mmh = V.ny*V.sy; // physical extent (mm) for common-scale mode
    setMarks(cell, st.mirror ? V.rowD.map(x => -x) : V.rowD, V.colD);
    vpApply(cv, st); // apply the convention flip up-front (before any user zoom/pan)
    sl.className = "slice-slider " + ("LR".includes(dirLetter(V.nrm)) ? "h" : "v");
    sl.style.accentColor = color;
    if (V.nz === 1) sl.style.display = "none";
    midTick(cell, sl);
    st.slabCur = null;
    if (multi){ const bar = buildSlabBar(V.slabSegs, V.nz); cell.appendChild(bar.el); st.slabCur = bar.cur; }
    const ctx = cv.getContext("2d"), img = ctx.createImageData(V.nx, V.ny);
    st.draw = () => {
      const cu = st.variants[st.cur], cV = cu.V;
      // follow the shared patient-space point
      if (STUDY.P) st.iz = clamp(Math.round(patToVox(V, STUDY.P)[2]), V.nz-1);
      st.curNrm = V.sliceNrm ? V.sliceNrm[st.iz] : V.nrm; // this slice's actual normal
      const { lo, inv } = voiRamp(cu.wc, cu.ww);
      const base = st.iz*V.nx*V.ny, n = V.nx*V.ny;
      if (cV.volC) img.data.set(cV.volC.subarray(base*4, (base+n)*4)); // color: as-is
      else { const put = pixelWriter(img.data);
        for (let i=0;i<n;i++){
          let g = ((cV.vol[base+i]*cV.slope + cV.intercept) - lo)*inv;
          g = g<0 ? 0 : g>255 ? 255 : g;
          put(i*4, S.invert ? 255-g : g);
        } }
      ctx.putImageData(img, 0, 0);
      if (STUDY.P){
        // Project the shared point onto THIS slice's actual plane (per-slice for
        // multi-slab stacks) so the crosshair lands exactly where it should.
        const currentPlane=acquiredSlicePlane(V,st.iz);
        const cO=currentPlane.origin,cR=currentPlane.row,cC=currentPlane.column,cN=currentPlane.normal;
        const dP = [STUDY.P[0]-cO[0], STUDY.P[1]-cO[1], STUDY.P[2]-cO[2]];
        const fi = (dP[0]*cR[0]+dP[1]*cR[1]+dP[2]*cR[2])/V.sx;
        const fj = (dP[0]*cC[0]+dP[1]*cC[1]+dP[2]*cC[2])/V.sy;
        const perp = Math.abs(dP[0]*cN[0]+dP[1]*cN[1]+dP[2]*cN[2]); // mm from this slice
        let hasReference=false;
        const lines = [];
        for (const o of STUDY.cells){
          if (o === st || !o.V) continue;
          const otherPlane=acquiredSlicePlane(o.V,o.iz);
          if (Math.hypot(...v3cross(cN,otherPlane.normal)) < .017) continue;
          hasReference=true;
          const hit=planeIntersectionOnImage(currentPlane,otherPlane,V.nx,V.ny);
          if (!hit) continue;
          if (lines.some(line =>
            Math.hypot(line.from[0]-hit.from[0],line.from[1]-hit.from[1]) < 1e-4 &&
            Math.hypot(line.to[0]-hit.to[0],line.to[1]-hit.to[1]) < 1e-4)) continue;
          lines.push({...hit,color:PLANE_COLOR[planeOf(otherPlane.normal)] || "#f0954e"});
        }
        if (!hasReference){ // single-orientation study: neutral crosshair for position feedback
          const px = clamp(Math.round(fi), V.nx-1), py = clamp(Math.round(fj), V.ny-1);
          lines.push(
            { from:[px+.5, 0], to:[px+.5, V.ny], color:"#9a938c" },
            { from:[0, py+.5], to:[V.nx, py+.5], color:"#9a938c" }
          );
        }
        st.crossOverlay = { center:[fi+.5, fj+.5], lines, marker:perp <= V.sz*0.75 };
      } else st.crossOverlay = null;
      scheduleCrossOverlay(st);
      info.textContent = `z ${st.iz+1}/${V.nz} · px ${V.sx.toFixed(2)}×${V.sy.toFixed(2)} mm · W/L ${Math.round(cu.wc)}/${Math.round(cu.ww)}`
        + (multi ? ` · ∠${fmtDeg((cu.V.sliceTilt || V.sliceTilt)[st.iz] || 0)}` : "");
      if (st.slabCur && V.nz > 1) st.slabCur.style.left = (st.iz/(V.nz-1)*100) + "%";
      sl.value = st.iz;
    };
    const toVox = e => {
      const [x,y]=clientToSourcePoint(st,e.clientX,e.clientY);
      return [Math.min(V.nx-1,x|0),Math.min(V.ny-1,y|0)];
    };
    const place = e => {
      const [px, py] = toVox(e);
      STUDY.P = voxToPat(V, px, py, st.iz);
      // the clicked view sets the vertical level; the others fall in line to the
      // same height and stay horizontally in view (the clicked one is left alone)
      broadcastFocus(st);
      drawStudyAll();
    };
    const setSlice = iz => {
      st.iz = iz;
      if (STUDY.P){
        // move the shared point to this slice, keeping its in-plane position —
        // geometry-aware so multi-slab stacks track their real slice planes
        const [i, j] = patToVox(V, STUDY.P);
        STUDY.P = voxToPat(V, i, j, iz);
        drawStudyAll();
      } else st.draw();
    };
    st.setSlice = setSlice;
    sl.oninput = () => setSlice(snapMid(sl));
    const wst = {};
    cv.addEventListener("wheel", e => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey){ syncZoom(vpZoomAt(cv, st, e.clientX, e.clientY, wheelZoomFactor(e)), st); broadcastFocus(st); return; }
      const d = wheelSteps(wst, e);
      if (d) setSlice(wrap(st.iz+d, V.nz)); // wheel wraps past the ends of the stack
    }, { passive:false });
    let wl = null, pan = null;
    const ptrs = new Map();
    let pinch = null, multiTouch = false, preTouch = null; // preTouch: shared crosshair before the first finger
    cv.addEventListener("pointerdown", e => {
      cv.setPointerCapture(e.pointerId);
      if (ptrs.size === 0) preTouch = STUDY.P ? STUDY.P.slice() : null;
      ptrs.set(e.pointerId, { x:e.clientX, y:e.clientY });
      if (ptrs.size === 2){                   // second finger → pinch-zoom this compare cell
        wl = null; pan = null; multiTouch = true;
        STUDY.P = preTouch; broadcastFocus(st); drawStudyAll(); // undo the first finger's crosshair move
        const [a,b] = [...ptrs.values()];
        pinch = { d:Math.hypot(a.x-b.x, a.y-b.y), z:st.zoom||1, cx:(a.x+b.x)/2, cy:(a.y+b.y)/2 };
        return;
      }
      const cu = st.variants[st.cur];
      if (isPanBtn(e)){ e.preventDefault(); pan = { x:e.clientX, y:e.clientY }; }
      else if (e.shiftKey) wl = { x:e.clientX, y:e.clientY, wc:cu.wc, ww:cu.ww };
      else place(e);
    });
    cv.addEventListener("pointerleave", () => setProbe("—", "—"));
    cv.addEventListener("pointerenter", () => { STUDY.hover = st; });
    cv.addEventListener("dblclick", () => { vpReset(cv, st); syncZoom(1, st); });
    cv.addEventListener("pointermove", e => {
      if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x:e.clientX, y:e.clientY });
      if (pinch){                             // two-finger pinch → zoom toward the midpoint + pan with it
        const [a,b] = [...ptrs.values()];
        if (!a || !b) return;
        const d = Math.hypot(a.x-b.x, a.y-b.y), cx = (a.x+b.x)/2, cy = (a.y+b.y)/2;
        const z1 = Math.min(MAXZOOM, Math.max(1, pinch.z * d/(pinch.d||1)));
        const [qx,qy]=clientToViewportQ(st,cx,cy);
        vpZoomTo(cv,st,qx,qy,z1);
        vpPan(cv, st, cx-pinch.cx, cy-pinch.cy);
        pinch.cx = cx; pinch.cy = cy;
        syncZoom(z1, st); broadcastFocus(st);
        return;
      }
      { const [px, py] = toVox(e), cu = st.variants[st.cur];
        const off = st.iz*V.nx*V.ny + py*V.nx + px;
        setProbe(`${px},${py},${st.iz}`, cu.V.volC
          ? `${cu.V.volC[off*4]}/${cu.V.volC[off*4+1]}/${cu.V.volC[off*4+2]}`
          : (Number.isInteger(cu.V.slope) && Number.isInteger(cu.V.intercept)
              ? Math.round(cu.V.vol[off]*cu.V.slope + cu.V.intercept)
              : +(cu.V.vol[off]*cu.V.slope + cu.V.intercept).toPrecision(5))); }
      if (pan){ vpPan(cv, st, e.clientX-pan.x, e.clientY-pan.y); pan.x = e.clientX; pan.y = e.clientY; broadcastFocus(st); return; }
      if (!e.buttons) return;
      if (wl){
        const cu = st.variants[st.cur], cV = cu.V;
        const range = (cV.maxV-cV.minV)*cV.slope || 1000;
        cu.ww = Math.max(1, wl.ww + (e.clientX-wl.x)/300*range);
        cu.wc = wl.wc + (wl.y-e.clientY)/300*range;
        st.draw();
      } else if (!multiTouch) place(e);
    });
    const endPtr = e => {
      ptrs.delete(e.pointerId);
      if (ptrs.size < 2) pinch = null;
      if (ptrs.size === 0) multiTouch = false;
      wl = null; pan = null;
    };
    cv.addEventListener("pointerup", endPtr);
    cv.addEventListener("pointercancel", endPtr);
    cell.querySelectorAll(".tabs button").forEach(b => b.onclick = () => {
      st.cur = +b.dataset.i;
      cell.querySelectorAll(".tabs button").forEach(x => press(x, x === b));
      st.draw();
    });
    const mBtn = cell.querySelector(".mirror");
    press(mBtn, st.userMirror);
    mBtn.onclick = () => {
      st.userMirror = !st.userMirror;                       // ⇋ is the manual flip on top of the convention
      st.mirror = convFlip(V.rowD) !== st.userMirror;       // effective = convention XOR user
      press(mBtn, st.userMirror);
      vpApply(cv, st);
      setMarks(cell, st.mirror ? V.rowD.map(x => -x) : V.rowD, V.colD);
    };
    cell.querySelector(".pin").onclick = e => { e.stopPropagation(); setPrimary(st); };
    st.cell = cell; st.canvas = cv; st.pw = V.nx*V.sx; st.ph = V.ny*V.sy;
    STUDY.cells.push(st);
    st.draw();
  }
  for (const f of failed){
    const cell = document.createElement("div");
    cell.className = "cell study-cell";
    cell.dataset.aspect = 1;
    cell.style.setProperty("--pc", "#ff5f5f");
    cell.innerHTML = `<div class="tag"><span class="lbl">${f.entry.tag} · ${esc(f.entry.desc)}</span><em class="obl">UNSUPPORTED</em></div><div class="info">${esc(f.msg)}</div>`;
    grid.appendChild(cell);
  }
  // primary (hero) view — rendered at max height. Persist the user's pick
  // across rebuilds by key; otherwise default to the first cell in reading
  // order (groups are ordered sagittal → coronal → axial), i.e. the survey
  // plane — but never a single-slice localizer/projection if a volume exists.
  const primary = STUDY.cells.find(st => st.key === STUDY.primaryKey)
               || STUDY.cells.find(st => st.V.nz > 1) || STUDY.cells[0];
  if (primary){
    STUDY.primaryKey = primary.key;
    primary.cell.classList.add("primary");
    press(primary.cell.querySelector(".pin"), true);
  }
  drawStudyAll(); // localizer lines reference the other stacks — redraw once all cells exist
  layoutCells();
  status(hidden ? `${hidden} non-cross-sectional series hidden — uncheck “Cross-sectional only” to show` : "");
}

/* PACS hanging-protocol grid: the window is split into rows×cols slots and every
   CELL fills its whole slot. Auto layouts can stretch an incomplete final row,
   so the grid tiles edge-to-edge with no wasted outer gutters. The image inside each
   cell is letterboxed to its own aspect ratio by CSS (canvas max-width/height +
   the cell's flex centering) — the black bars live inside the aligned viewport,
   not between floating tiles. */
function gridRects(n, W, H, gap, rows, cols, stretchTail = false){
  rows = Math.max(rows, Math.ceil(n/cols)); // never hide a cell if the pick is too small
  const slotW = (W - gap*(cols-1))/cols, slotH = (H - gap*(rows-1))/rows;
  const rects = [];
  for (let i = 0; i < n; i++){
    const row = (i/cols)|0, col = i%cols;
    const left = n-row*cols, rowCols = stretchTail ? Math.min(cols,left) : cols;
    const rowSlotW = stretchTail ? (W-gap*(rowCols-1))/rowCols : slotW;
    rects[i] = { x: col*(rowSlotW+gap), y: row*(slotH+gap), w: rowSlotW, h: slotH };
  }
  return rects;
}

/* User-resizable one-dimensional hanging protocols. A 1×4 or 4×1 layout gets
   a draggable splitter between every viewport; weights live for this tab and
   are resettable from Display settings or by double-clicking a splitter. */
function splitWeights(n){
  const old = STUDY.splitWeights[STUDY.gridMode];
  if (!old || old.length !== n) STUDY.splitWeights[STUDY.gridMode] = Array(n).fill(1);
  return STUDY.splitWeights[STUDY.gridMode];
}
function lineGridRects(n, W, H, gap, horizontal){
  const weights = splitWeights(n), total = weights.reduce((a,b) => a+b, 0) || n;
  const avail = (horizontal ? W : H) - gap*(n-1), rects = [];
  let pos = 0;
  for (let i=0;i<n;i++){
    const size = i === n-1 ? avail-pos : avail*weights[i]/total;
    rects.push(horizontal ? {x:pos+i*gap,y:0,w:size,h:H} : {x:0,y:pos+i*gap,w:W,h:size});
    pos += size;
  }
  return rects;
}
function installSplitHandles(rects, horizontal){
  const grid = $("grid"), n = rects.length;
  for (let i=0;i<n-1;i++){
    const h = document.createElement("div"), r = rects[i];
    h.className = `split-handle ${horizontal ? "v" : "h"}`;
    h.title = "Drag to resize panels · double-click to reset all";
    if (horizontal){ h.style.left = `${r.x+r.w-12}px`; h.style.top = "0"; h.style.height = `${grid.clientHeight}px`; }
    else { h.style.top = `${r.y+r.h-12}px`; h.style.left = "0"; h.style.width = `${grid.clientWidth}px`; }
    h.ondblclick = e => { e.stopPropagation(); delete STUDY.splitWeights[STUDY.gridMode]; layoutCells(); };
    h.onpointerdown = e => {
      e.preventDefault(); e.stopPropagation();
      const start = horizontal ? e.clientX : e.clientY;
      const initial = splitWeights(n).slice(), pair = initial[i]+initial[i+1];
      const extent = horizontal ? grid.clientWidth : grid.clientHeight;
      const avail = extent-3*(n-1), total = initial.reduce((a,b)=>a+b,0);
      const min = Math.min(pair*.42, Math.max(total*90/Math.max(1,avail), pair*.08));
      h.classList.add("dragging"); document.body.style.cursor = horizontal ? "col-resize" : "row-resize"; document.body.style.userSelect = "none";
      const move = ev => {
        const dw = ((horizontal ? ev.clientX : ev.clientY)-start)/Math.max(1,avail)*total;
        const next = initial.slice();
        next[i] = Math.max(min,Math.min(pair-min,initial[i]+dw)); next[i+1] = pair-next[i];
        STUDY.splitWeights[STUDY.gridMode] = next; layoutCells();
      };
      const up = () => {
        removeEventListener("pointermove",move); removeEventListener("pointerup",up);
        document.body.style.cursor = ""; document.body.style.userSelect = "";
      };
      addEventListener("pointermove",move); addEventListener("pointerup",up,{once:true});
    };
    grid.appendChild(h);
  }
}

/* The automatic primary-plus-companions hanging protocol is resizable too.
   The divider is deliberately broad and visibly accented: it should be much
   easier to grab than the operating system's window edge. */
function installHeroHandle(rects){
  if (rects.length < 2) return;
  const grid = $("grid"), wide = grid.clientWidth/grid.clientHeight >= 1.05;
  const h = document.createElement("div"), hero = rects[0], key = wide ? "wide" : "tall";
  h.className = `split-handle ${wide ? "v" : "h"}`;
  h.title = "Drag to resize the primary view · double-click to reset";
  if (wide){ h.style.left = `${hero.x+hero.w-12}px`; h.style.top = "0"; h.style.height = `${grid.clientHeight}px`; }
  else { h.style.top = `${hero.y+hero.h-12}px`; h.style.left = "0"; h.style.width = `${grid.clientWidth}px`; }
  h.ondblclick = e => { e.stopPropagation(); STUDY.heroShare[key] = null; layoutCells(); };
  h.onpointerdown = e => {
    e.preventDefault(); e.stopPropagation(); h.setPointerCapture?.(e.pointerId);
    const start = wide ? e.clientX : e.clientY;
    const base = STUDY.heroShare[key] ?? (rects.length === 2 ? .7 : .66);
    const extent = (wide ? grid.clientWidth : grid.clientHeight) - 3;
    h.classList.add("dragging"); document.body.style.cursor = wide ? "col-resize" : "row-resize"; document.body.style.userSelect = "none";
    const move = ev => {
      const share = base + ((wide ? ev.clientX : ev.clientY) - start)/Math.max(1, extent);
      STUDY.heroShare[key] = Math.max(.45, Math.min(.82, share)); layoutCells();
    };
    const up = () => { removeEventListener("pointermove", move); removeEventListener("pointerup", up); document.body.style.cursor = ""; document.body.style.userSelect = ""; };
    addEventListener("pointermove", move); addEventListener("pointerup", up, {once:true});
  };
  grid.appendChild(h);
}

/* How much of the grid the images actually cover once letterboxed into their
   slots — used to pick the rows×cols that wastes the least black border. */
function gridFill(asp, rects){
  return rects.reduce((s, r, i) => {
    const a = asp[i], slotA = r.w/r.h;
    const w = slotA > a ? a*r.h : r.w, h = slotA > a ? r.h : r.w/a;
    return s + w*h;
  }, 0);
}

/* Auto grid: pick the rows×cols split whose slots best fit the images
   (most covered area, least letterboxing). Square-ish views in a square-ish
   window land on the conventional 2×2 quad; wide thin reformats stack instead. */
function autoGrid(cells, asp, W, H, gap){
  const n = cells.length;
  let best = null;
  for (let cols = 1; cols <= n; cols++){
    // An incomplete final row shares all of its width instead of reserving
    // invisible empty slots (for example, the third tile in a 2×2 choice).
    const rects = gridRects(n, W, H, gap, Math.ceil(n/cols), cols, true);
    const fill = gridFill(asp, rects);
    if (!best || fill > best.fill) best = { fill, rects };
  }
  return best.rects;
}

/* Auto hanging protocol: the chosen primary occupies the full long edge while
   every companion series stays visible in a compact, aspect-aware strip. */
function heroGridRects(cells, asp, W, H, gap){
  if (cells.length < 2) return [{x:0,y:0,w:W,h:H}];
  const wide = W/H >= 1.05, defaultShare = cells.length === 2 ? .7 : .66;
  const share = STUDY.heroShare[wide ? "wide" : "tall"] ?? defaultShare;
  if (wide){
    const heroW=Math.max(1,(W-gap)*share), sideW=W-gap-heroW;
    const rest=autoGrid(cells.slice(1),asp.slice(1),sideW,H,gap);
    return [{x:0,y:0,w:heroW,h:H},...rest.map(r=>({x:r.x+heroW+gap,y:r.y,w:r.w,h:r.h}))];
  }
  const heroH=Math.max(1,(H-gap)*share), sideH=H-gap-heroH;
  const rest=autoGrid(cells.slice(1),asp.slice(1),W,sideH,gap);
  return [{x:0,y:0,w:W,h:heroH},...rest.map(r=>({x:r.x,y:r.y+heroH+gap,w:r.w,h:r.h}))];
}

/* Projection-aligned MPR ordering: assign cells to grid slots so crosshair lines
   CONTINUE across shared edges. Two views SIDE BY SIDE connect when their vertical
   screen axes are the same patient axis — their shared horizontal line marks the
   same plane at the same height (true-scale + level-sync keep the heights equal).
   STACKED views connect when their horizontal screen axes match — the shared
   vertical line runs straight down. Which pairs align depends on the acquisition
   (reformats of a coronal stack display "lying down", etc.), so the permutation is
   scored against the actual grid shape instead of hardcoding plane names.
   The CPR cell slots after the planes; the 3D view goes last. */
function mprAssign(cells, rects, gap){
  const axesOfCell = c => {
    for (const k of ["XY","XZ","YZ"]) if (views[k].c.parentElement === c)
      return { h: axisOf(k === "YZ" ? S.colD : S.rowD), v: axisOf(k === "XY" ? S.colD : S.nrm) };
    return null; // 3D / CPR — no in-plane axes to align
  };
  if (!S.rowD) return cells;
  const planes = cells.filter(c => axesOfCell(c));
  const rest = cells.filter(c => !axesOfCell(c))
    .sort((a, b) => (a.classList.contains("cpr") ? 0 : 1) - (b.classList.contains("cpr") ? 0 : 1));
  if (planes.length < 2) return cells;
  const near = (x, y) => Math.abs(x - y) <= gap + 1;
  const score = order => {
    let sc = 0;
    for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++){
      const A = axesOfCell(order[i]), B = axesOfCell(order[j]);
      if (!A || !B) continue;
      const a = rects[i], b = rects[j];
      if (near(a.y, b.y) && (near(a.x + a.w + gap, b.x) || near(b.x + b.w + gap, a.x)) && A.v === B.v) sc++;
      if (near(a.x, b.x) && (near(a.y + a.h + gap, b.y) || near(b.y + b.h + gap, a.y)) && A.h === B.h) sc++;
    }
    return sc;
  };
  const perms = arr => arr.length <= 1 ? [arr]
    : arr.flatMap((x, i) => perms(arr.slice(0, i).concat(arr.slice(i + 1))).map(p => [x, ...p]));
  let best = cells, bestSc = -1;
  for (const p of perms(planes)){
    const order = [...p, ...rest];
    const sc = score(order);
    if (sc > bestSc){ bestSc = sc; best = order; } // ties: DOM-order permutation wins (deterministic)
  }
  return best;
}

/* One layout path for both modes: a packed grid that fills the window (auto
   rows×cols, or a fixed grid the user picked in study mode). */
function layoutCells(){
  const grid = $("grid");
  grid.querySelectorAll(".split-handle").forEach(h => h.remove());
  let cells = STUDY.active
    ? [...grid.querySelectorAll(".study-cell")]
    : [...grid.querySelectorAll(".cell.mpr")];
  if (!cells.length) return;
  const W = grid.clientWidth, H = grid.clientHeight, gap = 3;
  if (!W || !H) return;
  const hero = STUDY.active && STUDY.gridMode === "auto" ? cells.find(c=>c.classList.contains("primary")) : null;
  if (hero) cells = [hero,...cells.filter(c=>c!==hero)];
  const asp = cells.map(c => Math.max(.1, +c.dataset.aspect || 1));
  // Manual grid override (study mode) when it has room for every cell; else an
  // auto even grid sized to fill the window.
  const m = STUDY.active && /^(\d+)x(\d+)$/.exec(STUDY.gridMode);
  const line = m && (+m[1])*(+m[2]) >= cells.length && (+m[1] === 1 || +m[2] === 1);
  const horizontal = line && +m[1] === 1;
  const rects = line ? lineGridRects(cells.length,W,H,gap,horizontal)
    : (m && (+m[1])*(+m[2]) >= cells.length)
      ? gridRects(cells.length, W, H, gap, +m[1], +m[2])
      : hero ? heroGridRects(cells,asp,W,H,gap) : autoGrid(cells, asp, W, H, gap);
  if (!STUDY.active) cells = mprAssign(cells, rects, gap);
  cells.forEach((c, i) => {
    c.style.left = rects[i].x+"px"; c.style.top = rects[i].y+"px";
    c.style.width = rects[i].w+"px"; c.style.height = rects[i].h+"px";
    // size tiers — small tiles shed overlay chrome (see .cell.sm/.xs CSS)
    c.classList.toggle("sm", rects[i].w < 240 || rects[i].h < 190);
    c.classList.toggle("xs", rects[i].w < 150 || rects[i].h < 120);
    c.classList.toggle("tools-compact", !!c.querySelector(".tools3d") && (rects[i].w < 620 || rects[i].h < 260));
  });
  sync3DToolDisclosure();
  if (line && cells.length > 1) installSplitHandles(rects,horizontal);
  else if (hero) installHeroHandle(rects);
  applyScale();
  refreshCrossOverlays();
}

/* Common physical scale: with S.trueScale on, every visible slice view is drawn
   at the SAME mm-per-pixel so anatomy is directly comparable across cells (a
   wide-FOV survey no longer looks tiny next to a zoomed-in cross-section). The
   shared scale is the largest that still lets every image fit its cell; smaller-
   FOV views then sit centered with margin. Off = each image is independently
   contained at its physical display aspect. Explicit base dimensions avoid
   relying on the canvas bitmap's intrinsic pixel aspect for object-fit.
   Pan/zoom still composes on top. */
function applyScale(){
  const canvases = [...$("grid").querySelectorAll(".cell")]
    .filter(c => c.clientWidth > 0)
    .map(c => c.querySelector("canvas.slice"))
    .filter(cv => cv && cv.dataset.mmw);
  if (!canvases.length) return;
  if (!S.trueScale){
    canvases.forEach(cv => {
      const cell=cv.parentElement,aspect=+cv.dataset.mmw/+cv.dataset.mmh;
      let width=cell.clientWidth,height=width/aspect;
      if (height > cell.clientHeight){ height=cell.clientHeight;width=height*aspect; }
      cv.style.width=width+"px";cv.style.height=height+"px";
    });
    return;
  }
  let s = Infinity;
  for (const cv of canvases){
    const cell = cv.parentElement;
    s = Math.min(s, cell.clientWidth / +cv.dataset.mmw, cell.clientHeight / +cv.dataset.mmh);
  }
  for (const cv of canvases){
    cv.style.width = (+cv.dataset.mmw * s) + "px";
    cv.style.height = (+cv.dataset.mmh * s) + "px";
  }
}
new ResizeObserver(() => layoutCells()).observe($("grid"));
addEventListener("resize", () => layoutCells()); // fallback for embedded/emulated viewports
