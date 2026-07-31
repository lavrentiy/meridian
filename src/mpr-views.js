"use strict";
/* ============================================================
   2D MPR views
   ============================================================ */
const views = {
  XY: { c:$("cXY"), s:$("sXY"), t:$("tXY"), i:$("iXY") },
  XZ: { c:$("cXZ"), s:$("sXZ"), t:$("tXZ"), i:$("iXZ") },
  YZ: { c:$("cYZ"), s:$("sYZ"), t:$("tYZ"), i:$("iYZ") }
};

function initViews(){
  spineClear(true); // the centerline lives in the previous volume's space
  $("spineBtn").disabled = STUDY.active || !spineAvailable();
  syncToolTitles();
  const { nx, ny, nz, sx, sy, sz } = S;
  setup("XY", nx, ny, nx*sx, ny*sy, nz-1, S.iz);
  setup("XZ", nx, nz, nx*sx, nz*sz, ny-1, S.iy);
  setup("YZ", ny, nz, ny*sy, nz*sz, nx-1, S.ix);
  const c3 = $("v3d").parentElement;
  c3.dataset.aspect = 1.3; // volume render — used only to bias the auto-grid split
  c3.style.setProperty("--pc", COLOR_3D);
  layoutCells();
  drawAll();
  init3D();
}
/* Center-slice detent for a slice scrollbar: a tick at the geometric middle
   (mid-sagittal / mid-coronal / mid-axial slice) plus a drag-snap to it. Wheel
   scrolling is intentionally left un-snapped so single-slice stepping stays free. */
function midTick(cell, slider){
  const old = cell.querySelector(".midtick"); if (old) old.remove();
  if (+slider.max < 2 || slider.style.display === "none") return; // no stack / hidden
  const t = document.createElement("i");
  t.className = "midtick " + (slider.classList.contains("h") ? "h" : "v");
  if (slider.style.accentColor) t.style.background = slider.style.accentColor;
  cell.appendChild(t);
}
function snapMid(slider){
  const max = +slider.max, v = +slider.value, mid = max/2;
  const snap = Math.max(1, Math.round((max+1)*0.05)); // ~5% of the stack, ≥1 slice
  if (Math.abs(v - mid) <= snap){ const c = Math.round(mid); slider.value = c; return c; }
  return v;
}
function setup(k, w, h, pw, ph, max, val){
  const v = views[k], cell = v.c.parentElement;
  v.c.width = w; v.c.height = h;
  v.pw = pw; v.ph = ph;
  v.c.style.aspectRatio = `${pw} / ${ph}`;
  v.c.dataset.mmw = pw; v.c.dataset.mmh = ph; // physical extent (mm) for common-scale mode
  cell.dataset.aspect = pw/ph;
  v.s.max = max; v.s.value = val;
  // XY planes are the pixel arrays as acquired; XZ/YZ are reformatted from the stack
  const raw = k === "XY";
  const color = PLANE_COLOR[S.labels[k]] || "#f0954e";
  cell.style.setProperty("--pc", color);
  const multi = raw && S.slabSegs && S.slabSegs.length > 1;
  const tmax = S.sliceTilt ? Math.max(...S.sliceTilt) : (S.rowD ? tiltOf(S) : 0);
  // acquired view of a multi-angle series gets a live badge (updates per slice)
  const badge = multi ? `<em class="obl liveang">∠—</em>` : oblBadge(tmax);
  v.t.innerHTML = `${tiltChip(tmax)}<span class="lbl">${S.labels[k]}</span>${badge}<em class="${raw ? "raw" : "syn"}">${raw ? "ACQUIRED" : "REFORMAT"}</em>`;
  v.liveang = multi ? v.t.querySelector(".liveang") : null;
  const oldBar = cell.querySelector(".slabbar"); if (oldBar) oldBar.remove();
  v.slabCur = null;
  if (multi){ const bar = buildSlabBar(S.slabSegs, S.nz); cell.appendChild(bar.el); v.slabCur = bar.cur; }
  // patient directions of the screen axes, and slice-traversal direction
  const hv = k === "YZ" ? S.colD : S.rowD;
  const vv = k === "XY" ? S.colD : S.nrm;
  v.mirror = convFlip(hv); // L/R convention flip for this plane
  setMarks(cell, v.mirror ? hv.map(x => -x) : hv, vv);
  vpApply(v.c, v);
  const trav = k === "XY" ? S.nrm : k === "XZ" ? S.colD : S.rowD;
  v.s.className = "slice-slider " + ("LR".includes(dirLetter(trav)) ? "h" : "v");
  v.s.style.accentColor = color;
  v.ctx = v.c.getContext("2d");
  v.img = v.ctx.createImageData(w, h);
  v.s.oninput = () => { setIndex(k, snapMid(v.s)); };
  midTick(cell, v.s);
  bindPointer(k);
  bindRotate(k);
}
/* Rotate handle → single-axis oblique. Drag around the view centre to tilt;
   the pivot is the crosshair — each plane re-anchors so P keeps its screen
   position, and the orientation letters follow the tilted basis.
   Double-click resets to orthogonal. */
function bindRotate(k){
  const v = views[k], h = v.c.parentElement.querySelector(".rot");
  if (!h || h._bound) return;
  h._bound = true;
  const centre = () => { const r = v.c.getBoundingClientRect(); return [r.left+r.width/2, r.top+r.height/2]; };
  h.addEventListener("pointerdown", e => {
    if (S.nz < 2) return;                       // no through-dimension to tilt into
    e.preventDefault(); e.stopPropagation();
    for (const kk in views) views[kk].roi = null; // an ROI belongs to the plane basis on which it was drawn
    persistAnnotations();
    h.setPointerCapture(e.pointerId); h.style.cursor = "grabbing";
    if (!S.rotK || !OB.P){ S.rotK = k; S.rotAng = 0; obInit(); }
    else if (S.rotK !== k){ S.rotK = k; S.rotAng = 0; obSeat(); } // one active axis at a time
    const [cx, cy] = centre();
    const a0 = Math.atan2(e.clientY-cy, e.clientX-cx), base = S.rotAng;
    const marks = { XY:obMarker("XY"), XZ:obMarker("XZ"), YZ:obMarker("YZ") };
    const mv = ev => {
      S.rotAng = base + Math.atan2(ev.clientY-cy, ev.clientX-cx) - a0;
      const R = rotMatrix();
      for (const kk of ["XY","XZ","YZ"]){       // pivot each plane about the crosshair
        const { u, v:vv } = obBasis(kk, R), [pw, ph] = planeSpacing(kk), m = marks[kk];
        OB.O[kk] = [0,1,2].map(i => OB.P[i] - m[0]*pw*u[i] - m[1]*ph*vv[i]);
      }
      obMarks(); drawAll();
    };
    const up = () => { h.style.cursor = "grab"; h.removeEventListener("pointermove", mv); h.removeEventListener("pointerup", up); };
    h.addEventListener("pointermove", mv);
    h.addEventListener("pointerup", up);
  });
  h.addEventListener("dblclick", e => { e.preventDefault(); e.stopPropagation(); obExit(); drawAll(); });
}
function setIndex(k, val){
  if (S.rotK && OB.P) return stepNormal(k, val - obNormIdx(k));
  if (k==="XY") S.iz = val; else if (k==="XZ") S.iy = val; else S.ix = val;
  drawAll();
}

/* Cine playback follows the view the reader last hovered. In acquired-series
   mode it advances that cell in patient space; in MPR it loops the selected
   orthogonal stack. requestAnimationFrame keeps playback throttled offscreen. */
const CINE = { playing:false, fps:12, target:null, last:0, raf:0 };
function cineCell(){
  if (!CINE.target) return null;
  return CINE.target.type === "study" ? CINE.target.st?.cell || null : views[CINE.target.k]?.c.parentElement;
}
function updateCineUI(){
  const b=$("cineBtn");
  press(b,CINE.playing);
  b.innerHTML = CINE.playing
    ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 3.2h2.3v9.6H4.5zM9.2 3.2h2.3v9.6H9.2z" fill="currentColor" stroke="none"/></svg>'
    : '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m5 3 7 5-7 5z"/></svg>';
  const label = CINE.target?.type === "study" ? CINE.target.st.variants[CINE.target.st.cur].entry.desc
    : CINE.target ? S.labels[CINE.target.k] : "hovered stack";
  b.title = CINE.playing ? `Pause ${label} cine (${CINE.fps} fps) · Space` : `Play the ${label} as a cine loop (Space)`;
}
function stopCine(){
  CINE.playing=false;
  if (CINE.raf) cancelAnimationFrame(CINE.raf);
  CINE.raf=0;
  document.querySelectorAll(".cine-target").forEach(c=>c.classList.remove("cine-target"));
  updateCineUI();
}
function cineFrame(now){
  if (!CINE.playing) return;
  const interval=1000/CINE.fps;
  if (now-CINE.last >= interval){
    CINE.last=now-(now-CINE.last)%interval;
    if (CINE.target.type === "study"){
      const st=CINE.target.st;
      if (!STUDY.cells.includes(st) || !st.setSlice) return stopCine();
      st.setSlice(wrap(st.iz+1,st.V.nz));
    } else {
      const k=CINE.target.k, n=k==="XY"?S.nz:k==="XZ"?S.ny:S.nx;
      const cur=k==="XY"?S.iz:k==="XZ"?S.iy:S.ix;
      setIndex(k,wrap(cur+1,n));
    }
  }
  CINE.raf=requestAnimationFrame(cineFrame);
}
function toggleCine(){
  if (!S.vol) return;
  if (CINE.playing) return stopCine();
  if (!STUDY.active && S.rotK){
    spineHint("CINE · reset the oblique plane first (double-click its ⟳ handle)");
    setTimeout(()=>spineHint(""),3000); return;
  }
  const st=STUDY.hover && STUDY.cells.includes(STUDY.hover) ? STUDY.hover
    : STUDY.cells.find(x=>x.key===STUDY.primaryKey) || STUDY.cells[0];
  if (STUDY.active && (!st || st.V.nz < 2)) return;
  CINE.target=STUDY.active ? {type:"study",st} : {type:"mpr",k:S.hover||"XY"};
  if (!cineCell()) return;
  CINE.playing=true; CINE.last=performance.now(); cineCell().classList.add("cine-target"); updateCineUI();
  CINE.raf=requestAnimationFrame(cineFrame);
}
$("cineBtn").onclick=toggleCine;
$("cineRate").onchange=e=>{ CINE.fps=+e.target.value; updateCineUI(); };
/* Re-apply the L/R convention to every view after S.neuro flips: recompute each
   cell's effective mirror, re-flip the canvas, and refresh the orientation letters.
   The image/crosshair are painted in canvas pixels, so a CSS flip is enough — no
   redraw needed. */
function applyConvention(){
  for (const k of ["XY","XZ","YZ"]){
    const v = views[k];
    if (!v || !v.c || !S.rowD) continue;
    const hv = k === "YZ" ? S.colD : S.rowD;
    v.mirror = convFlip(hv);
    setMarks(v.c.parentElement, v.mirror ? hv.map(x => -x) : hv, k === "XY" ? S.colD : S.nrm);
    vpApply(v.c, v);
  }
  if (S.rotK) obMarks(); // oblique: rotated basis drives the letters
  if (SPINE.cpr && SPINE.cell) cprSetTab(SPINE.cpr.tab); // re-derive the CPR mirror/letters
  for (const st of STUDY.cells){
    if (!st.canvas) continue;
    st.mirror = convFlip(st.V.rowD) !== st.userMirror;
    setMarks(st.cell, st.mirror ? st.V.rowD.map(x => -x) : st.V.rowD, st.V.colD);
    const mirrorBtn = st.cell.querySelector(".mirror");
    if (mirrorBtn) press(mirrorBtn, st.userMirror);
    vpApply(st.canvas, st);
  }
}
function setMarks(cell, hv, vv){
  // orientation letters, colored like the plane each axis pierces (matches 3D gizmo)
  const neg = u => u.map(x => -x), q = c => cell.querySelector(c);
  const set = (sel, u) => { const el = q(sel); el.textContent = dirLetter(u); el.style.color = PLANE_COLOR[planeOf(u)] || ""; };
  set(".om.r", hv); set(".om.l", neg(hv));
  set(".om.b", vv); set(".om.t", neg(vv));
}
/* Wheel → slice steps: one per notch on click-wheels, accumulated for smooth trackpads */
function wheelSteps(st, e){
  const d = e.deltaMode === 1 ? e.deltaY*16 : e.deltaMode === 2 ? e.deltaY*100 : e.deltaY;
  if (Math.abs(d) >= 80){ st.acc = 0; return Math.sign(d); }
  st.acc = (st.acc || 0) + d;
  if (Math.abs(st.acc) < 40) return 0;
  const s = Math.sign(st.acc); st.acc -= s*40; return s;
}
/* inferno colormap table (matplotlib polynomial fit), 256×RGB */
const INFERNO = (() => {
  const C = [
    [0.00021894037,0.0016510046,-0.019480898],[0.10651342,0.56395644,3.9327124],
    [11.602493,-3.9728540,-15.942394],[-41.703996,17.436399,44.354145],
    [77.162936,-33.402359,-81.807309],[-71.319428,32.626064,73.209520],
    [25.131126,-12.242669,-23.070325]
  ];
  const t3 = new Uint8Array(768);
  for (let i=0;i<256;i++){
    const t = i/255;
    for (let ch=0;ch<3;ch++){
      let a = C[6][ch];
      for (let p=5;p>=0;p--) a = a*t + C[p][ch];
      t3[i*3+ch] = Math.max(0, Math.min(255, Math.round(a*255)));
    }
  }
  return t3;
})();
const rampTable = colors => {
  const out = new Uint8Array(768), rgb = colors.map(h => [1,3,5].map(i => parseInt(h.slice(i,i+2),16)));
  for (let i=0;i<256;i++){
    const p=i/255*(rgb.length-1), a=Math.min(rgb.length-2,p|0), f=p-a;
    for (let c=0;c<3;c++) out[i*3+c]=Math.round(rgb[a][c]+(rgb[a+1][c]-rgb[a][c])*f);
  }
  return out;
};
const VIRIDIS = rampTable(["#440154","#3b528b","#21918c","#5ec962","#fde725"]);
const TURBO = rampTable(["#30123b","#466be3","#28bceb","#32f298","#a4fc3c","#f9ba38","#e85b1b","#7a0403"]);
const COLOR_TABLES = [null,INFERNO,VIRIDIS,TURBO];
function lut(){
  const lo = S.wc - S.ww/2, inv = 255/S.ww;
  return raw => {
    let g = ((raw*S.slope + S.intercept) - lo) * inv;
    g = g < 0 ? 0 : g > 255 ? 255 : g;
    return S.invert ? 255-g : g;
  };
}
const cmapIndex = () => +$("cmapSel").value;
const useCmap = () => cmapIndex() > 0;
function pixelWriter(d){
  if (!useCmap()) return (o,g) => { d[o]=d[o+1]=d[o+2]=g; d[o+3]=255; };
  const table = COLOR_TABLES[cmapIndex()];
  return (o,g) => { const q=(g|0)*3; d[o]=table[q]; d[o+1]=table[q+1]; d[o+2]=table[q+2]; d[o+3]=255; };
}
function drawAll(){
  const { vol, nx, ny, nz, ix, iy, iz } = S;
  if (!vol) return;
  const f = lut(), plane = nx*ny;
  const ob = !!(S.rotK && nz > 1 && OB.P); // oblique plane state active (null = fast orthogonal)
  // crosshair screen positions: projections of P while tilted, the integer indices otherwise
  const M = ob ? { XY:obMarker("XY"), XZ:obMarker("XZ"), YZ:obMarker("YZ") }
               : { XY:[ix,iy], XZ:[ix,iz], YZ:[iy,iz] };

  const C = S.volC; // color volume (RGBA) — shown as-is, W/L applies to mono only
  // XY (fix z)
  { const { img, ctx, c } = views.XY, base = iz*plane;
    if (ob) fillOblique("XY");
    else if (C) img.data.set(C.subarray(base*4, (base+plane)*4));
    else { const put = pixelWriter(img.data); for (let i=0;i<plane;i++) put(i*4, f(vol[base+i])); }
    ctx.putImageData(img,0,0); cross(views.XY, M.XY[0], M.XY[1], "XY"); ruler("XY"); drawROI("XY"); }
  // XZ (fix y)
  { const { img, ctx, c } = views.XZ;
    if (ob) fillOblique("XZ");
    else if (C){ const d = img.data;
      for (let z=0;z<nz;z++){ const row=(z*plane+iy*nx)*4;
        for (let x=0;x<nx;x++){ const di=(z*nx+x)*4, si=row+x*4; d[di]=C[si]; d[di+1]=C[si+1]; d[di+2]=C[si+2]; d[di+3]=255; } } }
    else { const put = pixelWriter(img.data);
      for (let z=0;z<nz;z++){ const row=z*plane+iy*nx;
        for (let x=0;x<nx;x++) put((z*nx+x)*4, f(vol[row+x])); } }
    ctx.putImageData(img,0,0); cross(views.XZ, M.XZ[0], M.XZ[1], "XZ"); ruler("XZ"); drawROI("XZ"); }
  // YZ (fix x)
  { const { img, ctx, c } = views.YZ;
    if (ob) fillOblique("YZ");
    else if (C){ const d = img.data;
      for (let z=0;z<nz;z++){ const base4=(z*plane+ix)*4;
        for (let y=0;y<ny;y++){ const di=(z*ny+y)*4, si=base4+y*nx*4; d[di]=C[si]; d[di+1]=C[si+1]; d[di+2]=C[si+2]; d[di+3]=255; } } }
    else { const put = pixelWriter(img.data);
      for (let z=0;z<nz;z++){ const base=z*plane+ix;
        for (let y=0;y<ny;y++) put((z*ny+y)*4, f(vol[base+y*nx])); } }
    ctx.putImageData(img,0,0); cross(views.YZ, M.YZ[0], M.YZ[1], "YZ"); ruler("YZ"); drawROI("YZ"); }

  if (SPINE.line || SPINE.seeds.length) for (const kk of ["XY","XZ","YZ"]) spineOverlay(kk);

  // through-plane positions: along the tilted normals while oblique
  const zi = ob ? clamp(obNormIdx("XY"), nz-1) : iz,
        yi = ob ? clamp(obNormIdx("XZ"), ny-1) : iy,
        xi = ob ? clamp(obNormIdx("YZ"), nx-1) : ix;
  views.XY.s.value = zi; views.XZ.s.value = yi; views.YZ.s.value = xi;
  const px = (a,b) => `px ${a.toFixed(2)}×${b.toFixed(2)} mm`;
  const multi = S.slabSegs && S.slabSegs.length > 1;
  views.XY.i.textContent = `z ${zi+1}/${nz} · ${px(S.sx,S.sy)}` + (multi ? ` · ∠${fmtDeg(S.sliceTilt[iz]||0)}` : "");
  views.XZ.i.textContent = `y ${yi+1}/${ny} · ${px(S.sx,S.sz)}`;
  views.YZ.i.textContent = `x ${xi+1}/${nx} · ${px(S.sy,S.sz)}`;
  if (views.XY.liveang){
    const t = S.sliceTilt[iz] || 0;
    views.XY.liveang.textContent = `∠${fmtDeg(t)}`;
    views.XY.liveang.style.color = views.XY.liveang.style.borderColor = tiltColor(t);
  }
  if (views.XY.slabCur && nz > 1) views.XY.slabCur.style.left = (iz/(nz-1)*100) + "%";
  if (ob){ const deg = fmtDeg(S.rotAng*180/Math.PI); // oblique badge on the rotated view
    views[S.rotK].i.textContent += ` · ⟳${deg} oblique`; }
  for (const kk of ["XY","XZ","YZ"]) views[kk].c.parentElement.classList.toggle("rolled", ob && S.rotK===kk);
  $("wlv").textContent = `${Math.round(S.wc)} / ${Math.round(S.ww)}`;
  drawColorbar();
  updateInfoLive();
  if (SPINE.cpr) cprDraw();
  if (R3) R3.syncCrosshair();
}
/* Crosshair lines carry the color of the view they position (Slicer-style linkage).
   They render in a separate screen-space SVG so zooming the image never scales
   their stroke, centre gap, or marker. */
const CROSS_LINK = { XY:["YZ","XZ"], XZ:["YZ","XY"], YZ:["XZ","XY"] };
function mprPlaneState(k){
  const oblique = !!(S.rotK && OB.P && OB.O);
  const basis = obBasis(k, oblique ? rotMatrix() : [1,0,0, 0,1,0, 0,0,1]);
  let origin;
  if (oblique) origin = OB.O[k];
  else if (k === "XY") origin = [0,0,S.iz*S.sz];
  else if (k === "XZ") origin = [0,S.iy*S.sy,0];
  else origin = [S.ix*S.sx,0,0];
  const [rowSpacing,columnSpacing] = planeSpacing(k);
  return { origin, row:basis.u, column:basis.v, normal:basis.n, rowSpacing, columnSpacing };
}
function cross(v, px, py, k){
  const c = v.c, current = mprPlaneState(k);
  const lines = CROSS_LINK[k].flatMap(linked => {
    const hit = planeIntersectionOnImage(current, mprPlaneState(linked), c.width, c.height);
    return hit ? [{ ...hit, color:PLANE_COLOR[S.labels[linked]] || "#f0954e" }] : [];
  });
  v.crossOverlay = {
    center:[px+.5, py+.5],
    marker:true,
    lines
  };
  scheduleCrossOverlay(v);
}
