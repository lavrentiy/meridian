"use strict";
/* ============================================================
   Tools: measure, invert, snapshot, keyboard
   ============================================================ */
function setMeasure(on){
  if (on && S.roi) setROI(false);
  S.measure = on;
  press($("measure"), on);
}
function setROI(on){
  if (on && (STUDY.active || S.volC)) return;
  if (on && S.measure) setMeasure(false);
  S.roi = on;
  press($("roiBtn"), on);
}
/* disabled tools keep a tooltip that says WHY (disabled buttons still show title) */
const TITLE_MEASURE = $("measure").title, TITLE_ROI = $("roiBtn").title, TITLE_SPINE = $("spineBtn").title;
function syncToolTitles(){
  $("measure").title = $("measure").disabled ? "Measure — available in the MPR + 3D layout" : TITLE_MEASURE;
  $("roiBtn").title = !$("roiBtn").disabled ? TITLE_ROI
    : STUDY.active ? "ROI — available in the MPR + 3D layout"
    : "ROI statistics — available for grayscale series";
  $("spineBtn").title = !$("spineBtn").disabled ? TITLE_SPINE
    : STUDY.active ? "Spine — available in the MPR + 3D layout"
    : "Spine — needs a single-stack series (a multi-angle series can't be straightened without shear)";
}
$("measure").onclick = () => setMeasure(!S.measure);
$("roiBtn").onclick = () => setROI(!S.roi);
$("clearAnnotations").onclick = clearAnnotations;
$("exportAnnotations").onclick = exportAnnotations;
$("importAnnotations").onclick = () => $("fAnnotations").click();
$("fAnnotations").onchange = e => { if (e.target.files?.[0]) importAnnotationsFile(e.target.files[0]); e.target.value = ""; };

function toggleInvert(){
  S.invert = !S.invert;
  press($("invert"), S.invert);
  drawAll(); drawStudyAll();
  if (R3) R3.setInvert(S.invert);
}
$("invert").onclick = toggleInvert;

$("scaleBtn").onclick = () => {
  S.trueScale = !S.trueScale;
  press($("scaleBtn"), S.trueScale);
  layoutCells(); // re-applies the (shared or per-cell) canvas scale
};

$("linkZoom").onclick = () => {
  STUDY.linkZoom = !STUDY.linkZoom;
  press($("linkZoom"), STUDY.linkZoom);
  // adopt the active view's zoom across the rest so they immediately match
  if (STUDY.linkZoom){
    if (STUDY.active && STUDY.cells.length) syncZoom(STUDY.cells[0].zoom || 1, null);
    else if (!STUDY.active && S.vol) mprSyncZoom(views.XY.zoom || 1, null);
  }
};

/* two-value control, not an on/off toggle: the letter IS the state (N = neuro, R = radiological) */
$("convBtn").onclick = () => {
  S.neuro = !S.neuro;
  const b = $("convBtn");
  b.textContent = S.neuro ? "N" : "R";
  b.setAttribute("aria-label", `Display convention: ${S.neuro ? "neurological" : "radiological"}`);
  b.title = S.neuro
    ? "L/R display convention — currently Neuro: patient-left on the viewer's left (mirror-like). Click for Radiological. Sagittal views are unaffected."
    : "L/R display convention — currently Radiological: patient-left on the viewer's right (native scan geometry). Click for Neuro. Sagittal views are unaffected.";
  applyConvention();
  if (R3) R3.setHome(S.neuro); // 3D reset view follows the convention (posterior for neuro, anterior for radiological)
};

$("cmapSel").onchange = () => {
  drawAll(); drawStudyAll();
  if (R3) R3.setCmap(cmapIndex());
};

function drawSnapshotCross(ctx, cell, left, top, width, height){
  const d = cell.crossState?.crossOverlay;
  if (!d) return;
  const rect={left,top,width,height};
  const point = p => sourcePointInRect(p,cell.el.width,cell.el.height,rect,cell.mir);
  const center = point(d.center);
  const segment = (a,b,color) => {
    if (Math.hypot(b[0]-a[0],b[1]-a[1]) < .5) return;
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b);
    ctx.strokeStyle=CROSS_STYLE.underlay; ctx.lineWidth=CROSS_STYLE.underlayWidth; ctx.lineCap="round"; ctx.stroke();
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b);
    ctx.globalAlpha=CROSS_STYLE.lineOpacity; ctx.strokeStyle=color; ctx.lineWidth=CROSS_STYLE.lineWidth; ctx.stroke();
    ctx.globalAlpha=1;
  };
  ctx.save();
  for (const line of d.lines){
    const a=point(line.from), b=point(line.to);
    for (const part of lineSegmentsAroundCenter(a,b,center)) segment(part[0],part[1],line.color);
  }
  if (d.marker){
    ctx.fillStyle=CROSS_STYLE.markerOuterFill; ctx.strokeStyle=CROSS_STYLE.markerOuterStroke; ctx.lineWidth=CROSS_STYLE.markerOuterWidth;
    ctx.beginPath(); ctx.arc(...center,CROSS_STYLE.markerOuterRadius,0,Math.PI*2); ctx.fill(); ctx.stroke();
    ctx.fillStyle=CROSS_STYLE.markerFill; ctx.strokeStyle=CROSS_STYLE.markerStroke; ctx.lineWidth=CROSS_STYLE.markerWidth;
    ctx.beginPath(); ctx.arc(...center,CROSS_STYLE.markerRadius,0,Math.PI*2); ctx.fill(); ctx.stroke();
    ctx.fillStyle=CROSS_STYLE.markerDotFill; ctx.beginPath(); ctx.arc(...center,CROSS_STYLE.markerDotRadius,0,Math.PI*2); ctx.fill();
  }
  ctx.restore();
}
function transformedContentRect(content, viewport, state){
  const z=state?.zoom || 1, px=state?.panX || 0, py=state?.panY || 0;
  const cx=viewport.left+viewport.width/2,cy=viewport.top+viewport.height/2;
  return {
    left:cx+px*viewport.width+z*(content.left-cx),
    top:cy+py*viewport.height+z*(content.top-cy),
    width:content.width*z,height:content.height*z
  };
}

$("snap").onclick = () => {
  if (!S.vol) return;
  R3?.prepareSnapshot(); // preserveDrawingBuffer stays off; render immediately before the synchronous canvas copy
  let cells;
  if (STUDY.active) cells = STUDY.cells.filter(c => c.canvas).map(c => ({ el:c.canvas, pw:c.pw, ph:c.ph, mir:c.mirror, crossState:c }));
  else {
    cells = [views.XY, views.XZ, views.YZ].map(v => ({ el:v.c, pw:v.pw, ph:v.ph, mir:v.mirror, crossState:v }));
    if (SPINE.cpr?.c) cells.push({ el:SPINE.cpr.c, pw:SPINE.cpr.c.width, ph:SPINE.cpr.c.height, mir:SPINE.cpr.mirror });
    const v3 = $("v3d");
    if (v3.width > 1) cells.push({ el:v3, pw:v3.width, ph:v3.height });
  }
  if (!cells.length) return;
  const CW = 560, pad = 2;
  const cols = Math.ceil(Math.sqrt(cells.length)), rows = Math.ceil(cells.length/cols);
  const out = document.createElement("canvas");
  out.width = CW*cols + pad*(cols-1); out.height = CW*rows + pad*(rows-1);
  const ctx = out.getContext("2d");
  ctx.fillStyle = "#000"; ctx.fillRect(0, 0, out.width, out.height);
  const physicalCells=cells.filter(c => c.el.matches?.("canvas.slice") && c.el.dataset.mmw);
  const physicalScale=S.trueScale && physicalCells.length
    ? Math.min(...physicalCells.map(c => Math.min(CW/c.pw,CW/c.ph)))
    : null;
  cells.forEach((c, i) => {
    const ox = (i%cols)*(CW+pad), oy = (i/cols|0)*(CW+pad);
    const scaled=physicalScale && c.el.matches?.("canvas.slice") && c.el.dataset.mmw;
    const s = scaled ? physicalScale : Math.min(CW/c.pw, CW/c.ph), w = c.pw*s, h = c.ph*s;
    const content={left:ox+(CW-w)/2,top:oy+(CW-h)/2,width:w,height:h};
    const viewport=content;
    const shown=transformedContentRect(content,viewport,c.crossState);
    ctx.save();
    ctx.beginPath();ctx.rect(ox,oy,CW,CW);ctx.clip();
    if (c.mir){ ctx.translate(shown.left+shown.width,0);ctx.scale(-1,1);ctx.translate(-shown.left,0); }
    ctx.drawImage(c.el,shown.left,shown.top,shown.width,shown.height);
    ctx.restore();
    ctx.save();ctx.beginPath();ctx.rect(ox,oy,CW,CW);ctx.clip();
    drawSnapshotCross(ctx,c,shown.left,shown.top,shown.width,shown.height);
    ctx.restore();
  });
  const a = document.createElement("a");
  a.download = `mpr-${(S.meta.split("·")[0] || "series").trim().replace(/\s+/g,"_")}.png`;
  a.href = out.toDataURL("image/png");
  a.click();
};

/* ── settings popover + controls-reference overlay ── */
function toggleSettings(force){
  const p = $("settingsPop");
  const show = force !== undefined ? !!force : !p.classList.contains("show");
  p.classList.toggle("show", show);
  press($("settingsBtn"), show);
}
$("settingsBtn").onclick = e => { e.stopPropagation(); toggleSettings(); };
addEventListener("pointerdown", e => { // click-away closes the popover
  if ($("settingsPop").classList.contains("show") && !$("settingsPop").contains(e.target) && !$("settingsBtn").contains(e.target))
    toggleSettings(false);
});
function toggleHelp(force){
  const o = $("helpOverlay");
  const show = force !== undefined ? !!force : !o.classList.contains("show");
  o.classList.toggle("show", show);
}
$("helpBtn").onclick = () => toggleHelp();
$("helpOverlay").onpointerdown = e => { if (e.target === $("helpOverlay")) toggleHelp(false); };

addEventListener("keydown", e => {
  if (e.key === "Escape" && $("helpOverlay").classList.contains("show")) return toggleHelp(false);
  if (e.key === "Escape" && $("settingsPop").classList.contains("show")) return toggleSettings(false);
  if (e.key === "Escape" && activeLoadJob && !$("drop").classList.contains("hide"))
    return cancelActiveLoad(!!S.vol);
  if (e.key === "Escape" && S.vol && !$("drop").classList.contains("hide")) return hideDrop();
  if (e.key === "Escape" && $("infoPanel").classList.contains("show")) return toggleInfo(false);
  if (APP.page !== "viewer") return;
  if (["SELECT","INPUT","TEXTAREA"].includes(e.target.tagName) || e.target.isContentEditable) return;
  if (e.key === "?") return toggleHelp();
  if (!S.vol) return;
  const key = e.key.toLowerCase();
  if (e.code === "Space"){ e.preventDefault(); toggleCine(); }
  else if (key === "m"){ if (!STUDY.active) setMeasure(!S.measure); }
  else if (key === "r"){ if (!STUDY.active && !S.volC) setROI(!S.roi); }
  else if (key === "i") toggleInvert();
  else if (key === "escape"){ setMeasure(false); if (SPINE.mode) spineClear(); }
  else if (["arrowup","arrowdown","pageup","pagedown"].includes(key)){
    if (STUDY.active) return;
    e.preventDefault();
    const d = key === "arrowup" ? -1 : key === "arrowdown" ? 1 : key === "pageup" ? -5 : 5;
    stepNormal(S.hover || "XY", d);
  }
  else if ("wsad".includes(key)){                 // W/S widen/narrow window, A/D lower/raise level
    if (STUDY.active) return;                      // grid mode is per-cell W/L, no single active target
    const step = ((S.maxV-S.minV)*S.slope || 1000)*0.025;
    if (key === "w") S.ww += step;
    else if (key === "s") S.ww = Math.max(1, S.ww-step);
    else if (key === "d") S.wc += step;
    else S.wc -= step;                             // "a"
    markWindowCustom();
    drawAll(); sync3DWindow();
  }
});
