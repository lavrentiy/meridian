"use strict";
/* ============================================================
   Viewport pan/zoom — the bitmap fills a physically-aspected canvas
   contained inside its cell. One content-rectangle contract maps
   source pixels, pointer input, zoom anchors, mirroring, and SVG overlays.
   `t` carries {zoom, panX, panY[, mirror]}; pan is a fraction of
   the canvas box so it survives relayout/resize.
   ============================================================ */
const MAXZOOM = 16;
const SVG_NS = "http://www.w3.org/2000/svg";
const CROSS_STYLE = Object.freeze({
  gap:7,
  underlay:"#000000c7", underlayWidth:3.5,
  lineWidth:1.35, lineOpacity:.96,
  markerOuterRadius:4.6, markerOuterFill:"#050a0dd1", markerOuterStroke:"#000000b8", markerOuterWidth:2.5,
  markerRadius:3.25, markerFill:"#0c151af0", markerStroke:"#edf5f7", markerWidth:1.25,
  markerDotRadius:.9, markerDotFill:"#edf5f7"
});
function containRect(box, aspect){
  const out = { left:box.left, top:box.top, width:Math.max(0,box.width), height:Math.max(0,box.height) };
  if (!(out.width && out.height && aspect > 0)) return out;
  if (out.width/out.height > aspect){
    const width = out.height*aspect;
    out.left += (out.width-width)/2; out.width = width;
  } else {
    const height = out.width/aspect;
    out.top += (out.height-height)/2; out.height = height;
  }
  return out;
}
function imageContentRect(cv, box = cv.getBoundingClientRect()){
  const mmw = +(cv.dataset.mmw || 0), mmh = +(cv.dataset.mmh || 0);
  return containRect(box, mmw > 0 && mmh > 0 ? mmw/mmh : (cv.width || 1)/(cv.height || 1));
}
function sourcePointInRect(point, sourceWidth, sourceHeight, rect, mirror = false){
  let qx = point[0]/(sourceWidth || 1);
  if (mirror) qx = 1-qx;
  return [rect.left+qx*rect.width, rect.top+point[1]/(sourceHeight || 1)*rect.height];
}
function rectPointToSource(clientX, clientY, sourceWidth, sourceHeight, rect, mirror = false, clampPoint = true){
  let qx = rect.width ? (clientX-rect.left)/rect.width : .5;
  let qy = rect.height ? (clientY-rect.top)/rect.height : .5;
  if (clampPoint){ qx = Math.min(1,Math.max(0,qx)); qy = Math.min(1,Math.max(0,qy)); }
  if (mirror) qx = 1-qx;
  return [qx*sourceWidth, qy*sourceHeight];
}
function clientToSourcePoint(t, clientX, clientY, clampPoint = true){
  const cv = t.canvas || t.c;
  return rectPointToSource(clientX,clientY,cv.width,cv.height,imageContentRect(cv),!!t.mirror,clampPoint);
}
function clientToViewportQ(t, clientX, clientY){
  const cv = t.canvas || t.c, outer = cv.getBoundingClientRect(), content = imageContentRect(cv,outer);
  const source = rectPointToSource(clientX,clientY,cv.width,cv.height,content,!!t.mirror,false);
  const displayed = sourcePointInRect(source,cv.width,cv.height,content,!!t.mirror);
  return [
    outer.width ? (displayed[0]-outer.left)/outer.width : .5,
    outer.height ? (displayed[1]-outer.top)/outer.height : .5
  ];
}
function svgNode(tag, attrs){
  const el = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}
function ensureCrossOverlay(t){
  const cv = t.canvas || t.c, cell = t.cell || cv?.parentElement;
  if (!cell || !cv) return null;
  if (t.crossSvg?.isConnected) return t.crossSvg;
  const svg = svgNode("svg", { class:"crosshair-overlay", "aria-hidden":"true" });
  cell.appendChild(svg);
  t.crossSvg = svg;
  return svg;
}
function crossScreenPoint(t, point){
  const cv = t.canvas || t.c, cell = t.cell || cv.parentElement;
  const rr = t.crossSvg?.getBoundingClientRect() || cell.getBoundingClientRect();
  const p = sourcePointInRect(point,cv.width,cv.height,imageContentRect(cv),!!t.mirror);
  return [p[0]-rr.left,p[1]-rr.top];
}
function ensureCrossNodes(t, count){
  const svg = ensureCrossOverlay(t);
  if (!svg) return null;
  if (!t.crossNodes){
    const marker = [
      svgNode("circle",{ "vector-effect":"non-scaling-stroke" }),
      svgNode("circle",{ "vector-effect":"non-scaling-stroke" }),
      svgNode("circle",{})
    ];
    marker.forEach(n => svg.appendChild(n));
    t.crossNodes = { groups:[], marker };
  }
  while (t.crossNodes.groups.length < count){
    const group = svgNode("g",{});
    const segments = Array.from({length:4},() => svgNode("line",{
      "stroke-linecap":"round","vector-effect":"non-scaling-stroke"
    }));
    segments.forEach(n => group.appendChild(n)); svg.insertBefore(group,t.crossNodes.marker[0]);
    t.crossNodes.groups.push({ group, segments });
  }
  return t.crossNodes;
}
function setSvgSegment(nodes, index, a, b, color){
  const under = nodes[index*2], line = nodes[index*2+1];
  if (!a || !b || Math.hypot(b[0]-a[0],b[1]-a[1]) < .5){
    under.style.display = line.style.display = "none"; return;
  }
  const attrs = { x1:a[0],y1:a[1],x2:b[0],y2:b[1] };
  for (const [key,value] of Object.entries(attrs)){ under.setAttribute(key,value); line.setAttribute(key,value); }
  under.style.display = line.style.display = "";
  under.setAttribute("stroke",CROSS_STYLE.underlay); under.setAttribute("stroke-width",CROSS_STYLE.underlayWidth);
  line.setAttribute("stroke",color); line.setAttribute("stroke-width",CROSS_STYLE.lineWidth);
  line.setAttribute("opacity",CROSS_STYLE.lineOpacity);
}
function lineSegmentsAroundCenter(a,b,center,gap = CROSS_STYLE.gap){
  const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy);
  if (!len) return [];
  const ux=dx/len,uy=dy/len;
  const along=(center[0]-a[0])*ux+(center[1]-a[1])*uy;
  const nearest=[a[0]+along*ux,a[1]+along*uy];
  if (along <= 0 || along >= len || Math.hypot(center[0]-nearest[0],center[1]-nearest[1]) > 1)
    return [[a,b]];
  const out=[];
  if (along > gap) out.push([a,[nearest[0]-ux*gap,nearest[1]-uy*gap]]);
  if (len-along > gap) out.push([[nearest[0]+ux*gap,nearest[1]+uy*gap],b]);
  return out;
}
function renderCrossOverlay(t){
  const svg = ensureCrossOverlay(t);
  if (!svg) return;
  const d = t.crossOverlay;
  const nodes = ensureCrossNodes(t,d?.lines?.length || 0);
  if (!d) {
    nodes.groups.forEach(n => n.group.style.display="none");
    nodes.marker.forEach(n => n.style.display="none");
    svg.dataset.lines = "0"; delete svg.dataset.marker; return;
  }
  const cell = t.cell || (t.canvas || t.c).parentElement;
  const w = cell.clientWidth, h = cell.clientHeight;
  if (!w || !h) return;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
  const center = crossScreenPoint(t, d.center);
  d.lines.forEach((line,index) => {
    const group = nodes.groups[index]; group.group.style.display="";
    const a = crossScreenPoint(t, line.from), b = crossScreenPoint(t, line.to);
    const parts = lineSegmentsAroundCenter(a,b,center);
    setSvgSegment(group.segments,0,parts[0]?.[0],parts[0]?.[1],line.color);
    setSvgSegment(group.segments,1,parts[1]?.[0],parts[1]?.[1],line.color);
  });
  nodes.groups.slice(d.lines.length).forEach(n => n.group.style.display="none");
  svg.dataset.lines = String(d.lines.length);
  if (d.marker){
    const attrs=[
      {cx:center[0],cy:center[1],r:CROSS_STYLE.markerOuterRadius,fill:CROSS_STYLE.markerOuterFill,stroke:CROSS_STYLE.markerOuterStroke,"stroke-width":CROSS_STYLE.markerOuterWidth},
      {cx:center[0],cy:center[1],r:CROSS_STYLE.markerRadius,fill:CROSS_STYLE.markerFill,stroke:CROSS_STYLE.markerStroke,"stroke-width":CROSS_STYLE.markerWidth},
      {cx:center[0],cy:center[1],r:CROSS_STYLE.markerDotRadius,fill:CROSS_STYLE.markerDotFill}
    ];
    nodes.marker.forEach((n,i) => { n.style.display=""; for (const [key,value] of Object.entries(attrs[i])) n.setAttribute(key,value); });
    svg.dataset.marker = "true";
  } else { nodes.marker.forEach(n => n.style.display="none"); delete svg.dataset.marker; }
  svg.dataset.renderCount=String(+(svg.dataset.renderCount||0)+1);
}
function scheduleCrossOverlay(t){
  if (t.crossFrame) return;
  t.crossFrame = requestAnimationFrame(() => { t.crossFrame=0; renderCrossOverlay(t); });
}
function refreshCrossOverlays(){
  for (const k of MPR_PLANES) if (views[k]?.crossOverlay) scheduleCrossOverlay(views[k]);
  for (const st of STUDY.cells) if (st.crossOverlay) scheduleCrossOverlay(st);
}
function vpApply(cv, t){
  const z = t.zoom || 1, px = t.panX || 0, py = t.panY || 0;
  cv.style.transformOrigin = "50% 50%";
  // mirror innermost so pan/zoom stay in screen space regardless of the flip
  cv.style.transform = `translate(${px*100}%, ${py*100}%) scale(${z})` + (t.mirror ? " scaleX(-1)" : "");
  if (t.crossOverlay) scheduleCrossOverlay(t);
}
function vpClamp(t){                       // keep the image covering the frame
  const m = Math.max(0, ((t.zoom||1)-1)/2);
  t.panX = Math.min(m, Math.max(-m, t.panX || 0));
  t.panY = Math.min(m, Math.max(-m, t.panY || 0));
  if ((t.zoom||1) <= 1){ t.panX = 0; t.panY = 0; }
}
function vpZoomTo(cv, t, qx, qy, z1){   // set zoom to z1, anchored at normalized point (qx,qy)
  const z0 = t.zoom || 1;
  t.panX = (t.panX || 0) + (qx-0.5)*(z0-z1);
  t.panY = (t.panY || 0) + (qy-0.5)*(z0-z1);
  t.zoom = z1; vpClamp(t); vpApply(cv, t);
}
function vpZoomAt(cv, t, clientX, clientY, factor){   // zoom toward the cursor; returns new level
  const z1 = Math.min(MAXZOOM, Math.max(1, (t.zoom || 1)*factor));
  const [qx,qy] = clientToViewportQ(t,clientX,clientY);
  vpZoomTo(cv, t, qx,qy,z1);
  return z1;
}
function vpPan(cv, t, dx, dy){
  t.panX = (t.panX || 0) + dx/(cv.offsetWidth || 1);
  t.panY = (t.panY || 0) + dy/(cv.offsetHeight || 1);
  vpClamp(t); vpApply(cv, t);
}
function vpReset(cv, t){ t.zoom = 1; t.panX = 0; t.panY = 0; vpApply(cv, t); }
const wheelZoomFactor = e => Math.exp(-e.deltaY * 0.0015);
const isPanBtn = e => e.button === 1 || (e.button === 0 && e.altKey); // middle, or ⌥+left

/* Pointer: click/drag = move crosshair (links views); shift-drag = W/L; wheel = scroll slice */
function bindPointer(k){
  const v = views[k];
  if (v.bound) return; // setup() reruns on every series load — the handlers read live state, so bind once
  v.bound = true;
  v.zoom = 1; v.panX = 0; v.panY = 0;
  let wl = null, pan = null;
  const ptrs = new Map();            // active touch/pen/mouse pointers → last client pos
  let pinch = null, multiTouch = false; // two-finger pinch: {d, z, cx, cy}; multiTouch mutes crosshair placement
  let preTouch = null;                  // crosshair state before the first finger, restored if a pinch begins
  const toVox = e => {
    const [x,y] = clientToSourcePoint(v,e.clientX,e.clientY);
    return [Math.min(v.c.width-1,x|0),Math.min(v.c.height-1,y|0)];
  };
  const place = e => {
    const [px, py] = toVox(e);
    if (S.rotK && OB.P){ // tilted: clicked screen point → world, move P there
      const w = obWorld(k, px, py);
      obMoveP([w[0]-OB.P[0], w[1]-OB.P[1], w[2]-OB.P[2]]);
    }
    else if (k==="XY"){ S.ix=px; S.iy=py; } else if (k==="XZ"){ S.ix=px; S.iz=py; } else { S.iy=px; S.iz=py; }
    mprBroadcast(k); // this plane sets the shared vertical level; others fall in line
    drawAll();
  };
  v.c.addEventListener("pointerenter", () => { S.hover = k; });
  v.c.addEventListener("pointerleave", () => setProbe("—", "—"));
  v.c.addEventListener("pointerdown", e => {
    v.c.setPointerCapture(e.pointerId);
    if (ptrs.size === 0) preTouch = { ix:S.ix, iy:S.iy, iz:S.iz, P: OB.P ? OB.P.slice() : null };
    ptrs.set(e.pointerId, { x:e.clientX, y:e.clientY });
    if (ptrs.size === 2){                     // second finger → pinch: cancel any single-touch gesture
      wl = null; pan = null; v.ruler = null; multiTouch = true;
      if (preTouch){                          // undo the crosshair the first finger placed — this was a pinch
        if (S.rotK && OB.P && preTouch.P){ OB.P = preTouch.P; obClampP(); obReseat(); obSyncIdx(); }
        else { S.ix = preTouch.ix; S.iy = preTouch.iy; S.iz = preTouch.iz; }
        mprBroadcast(k);
      }
      const [a,b] = [...ptrs.values()];
      pinch = { d:Math.hypot(a.x-b.x, a.y-b.y), z:v.zoom||1, cx:(a.x+b.x)/2, cy:(a.y+b.y)/2 };
      drawAll(); return;
    }
    if (isPanBtn(e)){ e.preventDefault(); pan = { x:e.clientX, y:e.clientY }; }
    else if (SPINE.mode){ const [px,py] = toVox(e); spineSeed(k, px, py); }
    else if (S.measure){ const [px,py] = toVox(e); v.ruler = { x0:px, y0:py, x1:px, y1:py }; drawAll(); }
    else if (S.roi){ const [px,py] = toVox(e); v.roi = { x0:px, y0:py, x1:px, y1:py, at:roiSlice(k) }; drawAll(); }
    else if (e.shiftKey){ wl = { x:e.clientX, y:e.clientY, wc:S.wc, ww:S.ww }; }
    else place(e);
  });
  v.c.addEventListener("pointermove", e => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x:e.clientX, y:e.clientY });
    if (pinch){                               // two-finger pinch → zoom toward the midpoint + pan with it
      const [a,b] = [...ptrs.values()];
      if (!a || !b) return;
      const d = Math.hypot(a.x-b.x, a.y-b.y), cx = (a.x+b.x)/2, cy = (a.y+b.y)/2;
      const z1 = Math.min(MAXZOOM, Math.max(1, pinch.z * d/(pinch.d||1)));
      const [qx,qy] = clientToViewportQ(v,cx,cy);
      vpZoomTo(v.c, v, qx,qy,z1);
      vpPan(v.c, v, cx-pinch.cx, cy-pinch.cy);
      pinch.cx = cx; pinch.cy = cy;
      mprSyncZoom(z1, k); mprBroadcast(k);
      return;
    }
    if (S.vol){
      const [px, py] = toVox(e);
      let vx, vy, vz;
      if (S.rotK && OB.P){ // tilted: project the screen point through the plane basis
        const w = obWorld(k, px, py);
        vx = Math.round(w[0]/S.sx); vy = Math.round(w[1]/S.sy); vz = Math.round(w[2]/S.sz);
      } else [vx, vy, vz] = k==="XY" ? [px,py,S.iz] : k==="XZ" ? [px,S.iy,py] : [S.ix,px,py];
      if (vx<0||vy<0||vz<0||vx>=S.nx||vy>=S.ny||vz>=S.nz) setProbe("—", "—");
      else {
        const off = vz*S.nx*S.ny + vy*S.nx + vx;
        setProbe(`${vx},${vy},${vz}`, S.volC
          ? `${S.volC[off*4]}/${S.volC[off*4+1]}/${S.volC[off*4+2]}`
          : Math.round(S.vol[off]*S.slope + S.intercept));
      }
    }
    if (pan){ vpPan(v.c, v, e.clientX-pan.x, e.clientY-pan.y); pan.x = e.clientX; pan.y = e.clientY; mprBroadcast(k); return; }
    if (!e.buttons) return;
    if (S.measure && v.ruler){
      const [px,py] = toVox(e); v.ruler.x1 = px; v.ruler.y1 = py; drawAll();
    } else if (S.roi && v.roi){
      const [px,py] = toVox(e); v.roi.x1 = px; v.roi.y1 = py; drawAll();
    } else if (wl){
      const range = (S.maxV-S.minV)*S.slope || 1000;
      S.ww = Math.max(1, wl.ww + (e.clientX-wl.x)/300*range);
      S.wc = wl.wc + (wl.y-e.clientY)/300*range;
      markWindowCustom();
      drawAll(); sync3DWindow();
    } else if (!SPINE.mode && !multiTouch) place(e);
  });
  const endPtr = e => {
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;          // dropped below two fingers → leave pinch
    if (ptrs.size === 0) multiTouch = false;  // ...but don't re-place crosshair until all lifted
    wl = null; pan = null;
    if (ptrs.size === 0) persistAnnotations();
  };
  v.c.addEventListener("pointerup", endPtr);
  v.c.addEventListener("pointercancel", endPtr);
  v.c.addEventListener("dblclick", () => { vpReset(v.c, v); mprSyncZoom(1, k); v.ruler = null; v.roi = null; persistAnnotations(); drawAll(); });
  const wst = {};
  v.c.addEventListener("wheel", e => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey){ mprSyncZoom(vpZoomAt(v.c, v, e.clientX, e.clientY, wheelZoomFactor(e)), k); mprBroadcast(k); return; }
    stepNormal(k, wheelSteps(wst, e));
  }, { passive:false });
}
const clamp = (v, max) => v<0?0:v>max?max:v;
const wrap = (v, n) => ((v % n) + n) % n; // slice-index wrap-around (n = stack length)
