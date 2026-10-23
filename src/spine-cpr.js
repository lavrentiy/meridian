"use strict";
/* ============================================================
   Spine centerline (semi-auto) + straightened spine (CPR).
   Two clicks on the spinal canal (any MPR view; sagittal T2 is
   the intended target) → a corridor dynamic program follows the
   bright CSF/cord column between the seeds → the volume is
   resampled along that curve into a straight column, shown in
   its own CPR cell (SAG / COR / AXL tabs, fully crosshair-linked).
   All math runs in volume-mm space (voxel index × spacing);
   patient axes are used only to orient and label the result.
   ============================================================ */
const SPINE = { mode:0, seeds:[], line:null, cpr:null, cell:null };
const SPINE_COLOR = "#ff87d7";
const spineHint = m => { const h = $("spineHint"); h.hidden = !m; h.textContent = m || ""; };

const v3add = (a,b) => [a[0]+b[0], a[1]+b[1], a[2]+b[2]];
const v3scale = (a,s) => [a[0]*s, a[1]*s, a[2]*s];
const v3len = a => Math.hypot(a[0], a[1], a[2]);
const v3unit = a => { const l = v3len(a) || 1; return [a[0]/l, a[1]/l, a[2]/l]; };
/* volume-mm direction → patient LPS direction */
const patDir = d => [0,1,2].map(i => S.rowD[i]*d[0] + S.colD[i]*d[1] + S.nrm[i]*d[2]);

function volAtMM(x, y, z){ // trilinear sample of S.vol at volume-mm coords
  const { vol, nx, ny, nz, sx, sy, sz } = S;
  const vx = x/sx, vy = y/sy, vz = z/sz;
  const X = nx-1, Y = ny-1, Z = nz-1;
  if (vx < 0 || vy < 0 || vz < 0 || vx > X || vy > Y || vz > Z) return S.minV;
  const pl = nx*ny;
  const x0 = vx|0, y0 = vy|0, z0 = vz|0;
  const x1 = x0 < X ? x0+1 : x0, fx = vx-x0, fy = vy-y0, fz = vz-z0;
  const r00 = z0*pl + y0*nx, r10 = r00 + (y0 < Y ? nx : 0);
  const r01 = r00 + (z0 < Z ? pl : 0), r11 = r01 + (y0 < Y ? nx : 0);
  const a = vol[r00+x0] + (vol[r00+x1]-vol[r00+x0])*fx;
  const b = vol[r10+x0] + (vol[r10+x1]-vol[r10+x0])*fx;
  const c = vol[r01+x0] + (vol[r01+x1]-vol[r01+x0])*fx;
  const e = vol[r11+x0] + (vol[r11+x1]-vol[r11+x0])*fx;
  const g0 = a + (b-a)*fy, g1 = c + (e-c)*fy;
  return g0 + (g1-g0)*fz;
}

// The CPR resamples on the volume's single average geometry (volAtMM/patDir), which is
// only valid for a rigid single-stack volume. A multi-slab series (S.sliceOrigin set —
// e.g. the fused disc-angled axial) would shear silently, so the feature is disabled there.
const spineAvailable = () => !!S.vol && !S.sliceOrigin;
function spineStart(){
  if (!S.vol || STUDY.active) return;
  if (S.sliceOrigin){
    spineHint("SPINE · unavailable on a multi-angle / multi-slab series — its geometry is non-rigid, so a straightened reformat would shear. Load a single-stack series (e.g. a sagittal T2).");
    setTimeout(() => spineHint(""), 5000);
    return;
  }
  spineClear(true);
  SPINE.mode = 1;
  press($("spineBtn"), true);
  spineHint("SPINE · click the spinal canal at its TOP — sagittal view works best (1/2) · Esc cancels");
}
function spineClear(quiet){
  SPINE.mode = 0; SPINE.seeds = []; SPINE.line = null; SPINE.cpr = null;
  press($("spineBtn"), false);
  spineHint("");
  if (SPINE.cell){ SPINE.cell.remove(); SPINE.cell = null; }
  if (!quiet && S.vol){ layoutCells(); drawAll(); }
}
$("spineBtn").onclick = () => (SPINE.mode || SPINE.line) ? spineClear() : spineStart();

function spineSeed(k, px, py){
  let vx, vy, vz;
  if (S.rotK && OB.P){ const w = obWorld(k, px, py); vx = w[0]/S.sx; vy = w[1]/S.sy; vz = w[2]/S.sz; }
  else [vx, vy, vz] = k === "XY" ? [px, py, S.iz] : k === "XZ" ? [px, S.iy, py] : [S.ix, px, py];
  SPINE.seeds.push([vx*S.sx, vy*S.sy, vz*S.sz]);
  if (SPINE.seeds.length < 2){
    spineHint("SPINE · now click the canal at its BOTTOM (2/2) · Esc cancels");
    drawAll();
    return;
  }
  SPINE.mode = 0;
  spineHint("SPINE · tracing…");
  drawAll();
  setTimeout(() => { // let the hint paint before the synchronous trace
    try {
      spineTrace();
      buildCPR();
      addCprCell();
      spineHint("");
      layoutCells(); drawAll();
    } catch(err){
      console.error(err);
      spineClear(true);
      spineHint("SPINE · " + (err.message || err));
      setTimeout(() => spineHint(""), 4000);
      if (S.vol){ layoutCells(); drawAll(); }
    }
  }, 30);
}

/* Corridor dynamic program between the seeds: every 2 mm along the chord, a
   grid of candidate offsets in the perpendicular plane; node cost = darkness
   (the canal is the bright column) + a lateral-move penalty; both endpoints
   pinned to the clicks. The cheapest path through the corridor is the canal. */
function spineTrace(){
  const [A, B] = SPINE.seeds;
  const D = v3sub(B, A), L = v3len(D);
  if (L < 40) throw new Error("seeds too close — click top and bottom of the canal (≥40 mm apart)");
  const T = v3unit(D);
  const axes = [[1,0,0],[0,1,0],[0,0,1]], al = axes.map(a => Math.abs(v3dot(a, T)));
  const ref = axes[al.indexOf(Math.min(...al))];          // least-aligned volume axis
  const U = v3unit(v3sub(ref, v3scale(T, v3dot(ref, T))));
  const W = v3cross(T, U);
  const STEP = 2, R = 30, G = 1.5;                        // mm: advance, corridor half-width, node pitch
  const H = Math.round(R/G), M = 2*H + 1, nn = M*M;
  const NT = Math.max(2, Math.round(L/STEP));
  // corridor intensities, 3×3-smoothed per step
  const I = new Float32Array((NT+1)*nn), raw = new Float32Array(nn);
  let hi = -Infinity, lo = Infinity;
  for (let t = 0; t <= NT; t++){
    const C = v3add(A, v3scale(D, t/NT));
    for (let a = -H; a <= H; a++) for (let b = -H; b <= H; b++)
      raw[(a+H)*M + (b+H)] = volAtMM(
        C[0] + a*G*U[0] + b*G*W[0],
        C[1] + a*G*U[1] + b*G*W[1],
        C[2] + a*G*U[2] + b*G*W[2]);
    const base = t*nn;
    for (let i = 0; i < M; i++) for (let j = 0; j < M; j++){
      let s = 0, c = 0;
      for (let di = -1; di <= 1; di++){
        const ii = i+di; if (ii < 0 || ii >= M) continue;
        for (let dj = -1; dj <= 1; dj++){
          const jj = j+dj; if (jj < 0 || jj >= M) continue;
          s += raw[ii*M+jj]; c++;
        }
      }
      const v = s/c;
      I[base + i*M + j] = v;
      if (v > hi) hi = v; if (v < lo) lo = v;
    }
  }
  const span = (hi - lo) || 1;
  // DP: transitions ±2 nodes per axis per step, endpoints pinned to the centre
  const MOVE = 0.018;                                     // lateral-move penalty per node-step²
  const INF = 1e18;
  let cur = new Float64Array(nn).fill(INF), nxt = new Float64Array(nn);
  const par = new Int16Array((NT+1)*nn);
  cur[H*M + H] = 0;
  for (let t = 1; t <= NT; t++){
    nxt.fill(INF);
    const base = t*nn;
    for (let i = 0; i < M; i++) for (let j = 0; j < M; j++){
      const ni = i*M + j;
      let best = INF, bp = -1;
      for (let di = -2; di <= 2; di++){
        const pi = i+di; if (pi < 0 || pi >= M) continue;
        for (let dj = -2; dj <= 2; dj++){
          const pj = j+dj; if (pj < 0 || pj >= M) continue;
          const c = cur[pi*M + pj] + MOVE*(di*di + dj*dj);
          if (c < best){ best = c; bp = pi*M + pj; }
        }
      }
      nxt[ni] = best + 1 - (I[base + ni] - lo)/span;
      par[base + ni] = bp;
    }
    [cur, nxt] = [nxt, cur];
  }
  // backtrack from the pinned end node
  let node = H*M + H;
  const pts = new Array(NT+1);
  for (let t = NT; t >= 0; t--){
    const a = (node/M|0) - H, b = node%M - H;
    const C = v3add(A, v3scale(D, t/NT));
    pts[t] = [
      C[0] + a*G*U[0] + b*G*W[0],
      C[1] + a*G*U[1] + b*G*W[1],
      C[2] + a*G*U[2] + b*G*W[2]];
    if (t) node = par[t*nn + node];
  }
  // light smoothing, endpoints kept
  SPINE.line = pts.map((p, i) => {
    if (i === 0 || i === pts.length-1) return p;
    const from = Math.max(0, i-2), to = Math.min(pts.length-1, i+2), q = [0,0,0];
    for (let j = from; j <= to; j++){ q[0] += pts[j][0]; q[1] += pts[j][1]; q[2] += pts[j][2]; }
    return v3scale(q, 1/(to-from+1));
  });
}

/* Resample the volume along the centerline into a straight column:
   s = arc length (1 mm, superior → inferior regardless of click order),
   u/v = perpendicular offsets (±45 mm, 1 mm). Cross frames are
   parallel-transported (no twist), then oriented u → patient-left and
   v → patient-posterior so the straightened views read like normal ones. */
function buildCPR(){
  const src = SPINE.line.slice();
  if (patDir(v3sub(src[src.length-1], src[0]))[2] > 0) src.reverse();
  const cum = [0];
  for (let i = 1; i < src.length; i++) cum.push(cum[i-1] + v3len(v3sub(src[i], src[i-1])));
  const len = cum[cum.length-1];
  const ns = Math.max(3, Math.round(len) + 1);
  const C = [];
  for (let s = 0, i = 0; s < ns; s++){
    const d = Math.min(s*len/(ns-1), len);
    while (i < src.length-2 && cum[i+1] < d) i++;
    const f = (d - cum[i]) / ((cum[i+1] - cum[i]) || 1);
    C.push([0,1,2].map(q => src[i][q] + (src[i+1][q]-src[i][q])*f));
  }
  const T = [];
  for (let s = 0; s < ns; s++) T.push(v3unit(v3sub(C[Math.min(ns-1, s+4)], C[Math.max(0, s-4)])));
  const axes = [[1,0,0],[0,1,0],[0,0,1]];
  const lr = axes.map(a => Math.abs(patDir(a)[0]));
  let ref = axes[lr.indexOf(Math.max(...lr))];            // the most left/right volume axis
  if (Math.abs(v3dot(ref, T[0])) > 0.9) ref = axes[lr.indexOf(Math.min(...lr))];
  const U = [], V = [];
  let u = v3unit(v3sub(ref, v3scale(T[0], v3dot(ref, T[0]))));
  if (patDir(u)[0] < 0) u = v3scale(u, -1);
  let vSign = null; // decided once at s=0 (patient-posterior positive) and held for the whole curve —
                     // u is parallel-transported continuously, so cross(T,u) can't change sense mid-column.
  for (let s = 0; s < ns; s++){
    u = v3unit(v3sub(u, v3scale(T[s], v3dot(u, T[s]))));
    let v = v3cross(T[s], u);
    if (vSign === null) vSign = patDir(v)[1] < 0 ? -1 : 1;
    v = v3scale(v, vSign);
    U.push(u); V.push(v);
  }
  const R = 45, nu = 2*R + 1, nv = 2*R + 1;
  // The straightened volume must retain the source's signed/unsigned range.
  const vol = new S.vol.constructor(nu*nv*ns);
  let o = 0;
  for (let s = 0; s < ns; s++){
    const c = C[s], uu = U[s], vv = V[s];
    for (let j = -R; j <= R; j++){
      const px = c[0] + j*vv[0], py = c[1] + j*vv[1], pz = c[2] + j*vv[2];
      for (let i = -R; i <= R; i++, o++)
        vol[o] = volAtMM(px + i*uu[0], py + i*uu[1], pz + i*uu[2]);
    }
  }
  SPINE.cpr = { vol, nu, nv, ns, len, C, U, V, T, tab:"SAG", idx:{ SAG:R, COR:R, AXL:ns>>1 }, mirror:false,
                labelShift:0, showLevels:true, levels:null };
  try { detectLevels(); } catch(err){ console.warn("level detection failed:", err); }
}

function addCprCell(){
  const cp = SPINE.cpr;
  const cell = document.createElement("div");
  cell.className = "cell mpr cpr";
  cell.style.setProperty("--pc", SPINE_COLOR);
  cell.innerHTML =
    `<canvas class="slice"></canvas>
     <div class="tag"><i></i><span class="lbl">SPINE · STRAIGHTENED</span><em class="syn">CPR</em><em class="est" hidden title="Vertebral levels are an automatic estimate from image periodicity — verify against anatomy. Not a diagnosis.">≈ EST · VERIFY</em></div>
     <div class="info"></div>
     <div class="tabs"></div>
     <div class="levelctl">
       <button data-lv="toggle" class="on" aria-label="Detected vertebral levels" aria-pressed="true" title="Show/hide detected vertebral levels (SAG/COR)">Levels</button>
       <button data-lv="up" aria-label="Shift vertebral labels up" title="Shift level labels up one (e.g. if the bottom disc isn't L5–S1)">▲</button>
       <button data-lv="dn" aria-label="Shift vertebral labels down" title="Shift level labels down one">▼</button>
     </div>
     <span class="om t"></span><span class="om b"></span><span class="om l"></span><span class="om r"></span>
     <input type="range" class="slice-slider v" min="0" value="0" step="1" aria-label="CPR slice">`;
  $("grid").appendChild(cell);
  SPINE.cell = cell;
  cp.c = cell.querySelector("canvas");
  cp.ctx = cp.c.getContext("2d");
  cp.slider = cell.querySelector("input");
  cp.slider.style.accentColor = SPINE_COLOR;
  cp.info = cell.querySelector(".info");
  cp.estBadge = cell.querySelector(".est");
  const tabs = cell.querySelector(".tabs");
  for (const t of ["SAG","COR","AXL"]){
    const b = document.createElement("button");
    b.textContent = t; b.dataset.tab = t; b.setAttribute("aria-pressed", "false");
    b.onclick = () => cprSetTab(t);
    tabs.appendChild(b);
  }
  cp.slider.oninput = () => { cp.idx[cp.tab] = +cp.slider.value; cprDraw(); };
  cell.querySelector('[data-lv="toggle"]').onclick = e => {
    cp.showLevels = !cp.showLevels;
    e.currentTarget.classList.toggle("on", cp.showLevels);
    e.currentTarget.setAttribute("aria-pressed", String(cp.showLevels));
    cprDraw();
  };
  cell.querySelector('[data-lv="up"]').onclick = () => shiftLevels(1);
  cell.querySelector('[data-lv="dn"]').onclick = () => shiftLevels(-1);
  const toPix = e => {
    const r = cp.c.getBoundingClientRect();
    let px = Math.min(cp.c.width-1, Math.max(0, ((e.clientX-r.left)/r.width*cp.c.width)|0));
    if (cp.mirror) px = cp.c.width-1-px;
    return [px, Math.min(cp.c.height-1, Math.max(0, ((e.clientY-r.top)/r.height*cp.c.height)|0))];
  };
  const placeCpr = e => { // CPR pixel → curve frame → volume voxel: moves the shared crosshair
    const [px, py] = toPix(e), ru = (cp.nu-1)/2, rv = (cp.nv-1)/2, t = cp.tab;
    const s = clamp(t === "AXL" ? cp.idx.AXL : py, cp.ns-1);
    const u = t === "SAG" ? cp.idx.SAG - ru : px - ru;
    const v = t === "SAG" ? px - rv : t === "COR" ? cp.idx.COR - rv : py - rv;
    const P = v3add(cp.C[s], v3add(v3scale(cp.U[s], u), v3scale(cp.V[s], v)));
    S.ix = clamp(Math.round(P[0]/S.sx), S.nx-1);
    S.iy = clamp(Math.round(P[1]/S.sy), S.ny-1);
    S.iz = clamp(Math.round(P[2]/S.sz), S.nz-1);
    drawAll();
  };
  cp.c.addEventListener("pointerdown", e => { cp.c.setPointerCapture(e.pointerId); placeCpr(e); });
  cp.c.addEventListener("pointermove", e => { if (e.buttons) placeCpr(e); });
  const wst = {};
  cp.c.addEventListener("wheel", e => {
    e.preventDefault();
    const d = wheelSteps(wst, e); if (!d) return;
    cp.idx[cp.tab] = clamp(cp.idx[cp.tab] + d, +cp.slider.max);
    cp.slider.value = cp.idx[cp.tab];
    cprDraw();
  }, { passive:false });
  cp.c.addEventListener("dblclick", () => {
    cp.idx[cp.tab] = Math.round(+cp.slider.max/2);
    cp.slider.value = cp.idx[cp.tab];
    cprDraw();
  });
  cprSetTab("SAG");
}

function cprSetTab(tab){
  const cp = SPINE.cpr, cell = SPINE.cell;
  cp.tab = tab;
  const [w, h] = tab === "SAG" ? [cp.nv, cp.ns] : tab === "COR" ? [cp.nu, cp.ns] : [cp.nu, cp.nv];
  cp.c.width = w; cp.c.height = h;
  cp.c.style.aspectRatio = `${w} / ${h}`;
  cp.c.dataset.mmw = w; cp.c.dataset.mmh = h;             // 1 mm grid — pixels are mm
  cell.dataset.aspect = w/h;
  cp.img = cp.ctx.createImageData(w, h);
  cp.slider.max = (tab === "SAG" ? cp.nu : tab === "COR" ? cp.nv : cp.ns) - 1;
  cp.slider.value = cp.idx[tab];
  cell.querySelectorAll(".tabs button").forEach(b => press(b, b.dataset.tab === tab));
  // screen axes in patient terms; L/R-horizontal tabs honor the display convention
  const mid = cp.ns >> 1;
  const hvPat = tab === "SAG" ? patDir(cp.V[mid]) : patDir(cp.U[mid]);
  const vvPat = tab === "AXL" ? patDir(cp.V[mid]) : patDir(cp.T[mid]);
  const travPat = tab === "SAG" ? patDir(cp.U[mid]) : tab === "COR" ? patDir(cp.V[mid]) : patDir(cp.T[mid]);
  cp.mirror = convFlip(hvPat);
  vpApply(cp.c, { mirror: cp.mirror });
  setMarks(cell, cp.mirror ? hvPat.map(x => -x) : hvPat, vvPat);
  cp.slider.className = "slice-slider " + ("LR".includes(dirLetter(travPat)) ? "h" : "v");
  midTick(cell, cp.slider);
  layoutCells();
  cprDraw();
}

function cprLocate(){ // MPR crosshair → nearest curve point + in-plane offsets (mm)
  const cp = SPINE.cpr;
  const p = [S.ix*S.sx, S.iy*S.sy, S.iz*S.sz];
  let bs = 0, bd = Infinity;
  for (let s = 0; s < cp.ns; s++){
    const a = p[0]-cp.C[s][0], b = p[1]-cp.C[s][1], c = p[2]-cp.C[s][2];
    const dd = a*a + b*b + c*c;
    if (dd < bd){ bd = dd; bs = s; }
  }
  const d = v3sub(p, cp.C[bs]);
  return { s: bs, u: Math.round(v3dot(d, cp.U[bs])), v: Math.round(v3dot(d, cp.V[bs])), dist: Math.sqrt(bd) };
}

function cprDraw(){
  const cp = SPINE.cpr;
  if (!cp || !cp.ctx || !S.vol) return;
  const f = lut(), put = pixelWriter(cp.img.data);
  const { vol, nu, nv, ns, tab } = cp, idx = cp.idx[tab];
  if (tab === "AXL"){ const base = idx*nv*nu, n = nv*nu; for (let p = 0; p < n; p++) put(p*4, f(vol[base+p])); }
  else if (tab === "COR"){ let o = 0; for (let s = 0; s < ns; s++){ const row = (s*nv + idx)*nu; for (let i = 0; i < nu; i++, o += 4) put(o, f(vol[row+i])); } }
  else { let o = 0; for (let s = 0; s < ns; s++){ const base = s*nv*nu + idx; for (let j = 0; j < nv; j++, o += 4) put(o, f(vol[base + j*nu])); } }
  cp.ctx.putImageData(cp.img, 0, 0);
  const q = cprLocate(), ru = (nu-1)/2, rv = (nv-1)/2;
  if (q.dist <= Math.max(ru, rv)){
    const [px, py] = tab === "SAG" ? [q.v+rv, q.s] : tab === "COR" ? [q.u+ru, q.s] : [q.u+ru, q.v+rv];
    const ctx = cp.ctx;
    ctx.save();
    ctx.globalAlpha = .55; ctx.strokeStyle = SPINE_COLOR;
    ctx.lineWidth = Math.max(1, cp.c.width/500);
    ctx.beginPath(); ctx.moveTo(px+.5, 0); ctx.lineTo(px+.5, cp.c.height); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, py+.5); ctx.lineTo(cp.c.width, py+.5); ctx.stroke();
    ctx.restore();
  }
  cprDrawLevels();
  const showLv = cp.showLevels && cp.levels;
  if (cp.estBadge) cp.estBadge.hidden = !showLv;         // persistent "estimate — verify" chip while labels are shown
  const lvl = tab === "AXL" ? levelAt(idx) : null;       // AXL is a single arc position → name it
  cp.info.textContent = `${tab.toLowerCase()} ${idx+1}/${+cp.slider.max+1} · px 1.00×1.00 mm · curve ${Math.round(cp.len)} mm`
    + (showLv ? (lvl ? ` · ≈${lvl.label}?` : ` · ${cp.levels.length} discs (est)`) : "");
}

/* Centerline + seed markers on the orthogonal MPR views; segments fade with
   through-plane distance so the in-slice stretch reads bright. */
function spineOverlay(k){
  if (S.rotK && OB.P) return; // tilted planes — a straight projection would lie
  const v = views[k], ctx = v.ctx, c = v.c;
  const proj = p => k === "XY" ? [p[0]/S.sx, p[1]/S.sy, Math.abs(p[2]/S.sz - S.iz)]
             : k === "XZ" ? [p[0]/S.sx, p[2]/S.sz, Math.abs(p[1]/S.sy - S.iy)]
                          : [p[1]/S.sy, p[2]/S.sz, Math.abs(p[0]/S.sx - S.ix)];
  ctx.save();
  ctx.strokeStyle = SPINE_COLOR;
  ctx.lineWidth = Math.max(1.2, c.width/420);
  if (SPINE.line){
    const P = SPINE.line.map(proj);
    for (let i = 1; i < P.length; i++){
      ctx.globalAlpha = Math.max(.14, Math.min(.9, 1 - (P[i-1][2] + P[i][2])/16));
      ctx.beginPath(); ctx.moveTo(P[i-1][0]+.5, P[i-1][1]+.5); ctx.lineTo(P[i][0]+.5, P[i][1]+.5); ctx.stroke();
    }
  }
  for (const sd of SPINE.seeds){
    const p = proj(sd);
    ctx.globalAlpha = Math.max(.3, Math.min(1, 1 - p[2]/8));
    ctx.beginPath(); ctx.arc(p[0]+.5, p[1]+.5, Math.max(3, c.width/130), 0, 7); ctx.stroke();
  }
  ctx.restore();
}

/* ── Automatic level labeling ───────────────────────────────
   The straightened column makes the vertebra/disc stack nearly
   periodic along s (arc length). We profile the anterior
   vertebral-body marrow, find its dominant period + phase with a
   comb (robust to a dim body a plain peak-finder would miss),
   snap each tooth to the local marrow maximum, and place each
   disc at the intensity minimum between adjacent bodies. Names
   are assigned bottom-up (lowest disc = L5–S1 by default, since
   this is lumbar data) and the whole naming can be shifted a
   level at a time — the DETECTION is data-driven, the NAMING is
   an anchored guess the user verifies. Not a diagnosis. */
const DISC_NAMES = ["L5–S1","L4–L5","L3–L4","L2–L3","L1–L2","T12–L1","T11–T12","T10–T11","T9–T10","T8–T9","T7–T8"];
const LEVEL_COLOR = "#f0954e";
const smooth1D = (A, w) => {
  const n = A.length, O = new Float32Array(n);
  for (let i = 0; i < n; i++){ let s = 0, c = 0; for (let d = -w; d <= w; d++){ const j = i+d; if (j >= 0 && j < n){ s += A[j]; c++; } } O[i] = s/c; }
  return O;
};
/* mean-intensity profile along the arc, through the vertebral-body band
   (the brightest purely-anterior column — the canal at v≈0 is excluded) */
function cprBodyProfile(){
  const cp = SPINE.cpr, { vol, nu, nv, ns } = cp, ru = (nu-1)/2, rv = (nv-1)/2;
  let bestV = -16, bestVal = -Infinity;
  for (let vo = -34; vo <= -6; vo++){
    if (vo+rv < 0 || vo+rv >= nv) continue;
    let s = 0; for (let ss = 0; ss < ns; ss++) for (let u = -10; u <= 10; u++) s += vol[ss*nv*nu + (vo+rv)*nu + (u+ru)];
    if (s > bestVal){ bestVal = s; bestV = vo; }
  }
  const P = new Float32Array(ns);
  for (let s = 0; s < ns; s++){
    let sum = 0, c = 0;
    for (let vo = bestV-10; vo <= bestV+10; vo++){
      if (vo+rv < 0 || vo+rv >= nv) continue;
      for (let u = -12; u <= 12; u++){ sum += vol[s*nv*nu + (vo+rv)*nu + (u+ru)]; c++; }
    }
    P[s] = c ? sum/c : 0;
  }
  return P;
}
// Detection only emits labels when the marrow profile is convincingly periodic — the comb
// otherwise locks onto noise/edges and produces confident-but-meaningless level names (the
// exact failure mode we must avoid on the user's own scans). `MIN_LEVEL_STRENGTH` is the
// minimum contrast (vertebra-teeth minus disc-teeth, in units of the profile's own detrended
// RMS) required to name anything; calibrated so a real sagittal lumbar stack passes and a
// single-slice / non-spine reformat fails.
const MIN_LEVEL_STRENGTH = 0.55;
function detectLevels(){
  const cp = SPINE.cpr, ns = cp.ns;
  cp.levels = null; cp.vertPos = null; cp.levelStrength = 0;
  if (ns < 90) return;                                   // too short to hold a few vertebrae
  const P = cprBodyProfile(), Sm = smooth1D(P, 2);
  const D = new Float32Array(ns), W = 20;                // detrend against a long moving average
  for (let s = 0; s < ns; s++){ let sum = 0, c = 0; for (let d = -W; d <= W; d++){ const i = s+d; if (i >= 0 && i < ns){ sum += P[i]; c++; } } D[s] = Sm[s] - sum/c; }
  // dominant period + phase (vertebra centres are bright). A comb is only a candidate if all
  // its teeth are in-range — Math.round(x) can hit ns (x∈[ns-0.5,ns)); the original code let
  // that read D[ns]=undefined→NaN, which silently disqualified the comb. We keep that "must fit
  // the span" prior but make it explicit (score −∞), avoiding the NaN (finding #3).
  let best = null;
  for (let T = 30; T <= 42; T += 0.5) for (let ph = 0; ph < T; ph += 1){
    let sc = 0, n = 0, valid = true;
    for (let x = ph; x < ns; x += T){ const i = Math.round(x); if (i >= ns){ valid = false; break; } sc += D[i]; n++; }
    if (valid && n >= 3 && (!best || sc > best.sc)) best = { T, ph, sc, n };
  }
  if (!best) return;
  // periodicity strength: mean of the bright vertebra comb vs the anti-phase disc comb, in RMS
  // units (in-range teeth only). Gate below suppresses labels when it isn't convincingly periodic.
  const meanOver = (ph, T) => { let sc = 0, n = 0; for (let x = ph; x < ns; x += T){ const i = Math.round(x); if (i >= 0 && i < ns){ sc += D[i]; n++; } } return n ? sc/n : 0; };
  let sq = 0; for (let s = 0; s < ns; s++) sq += D[s]*D[s];
  const rmsD = Math.sqrt(sq/ns) || 1;
  const teethMean = best.sc/best.n, antiMean = meanOver((best.ph + best.T/2) % best.T, best.T);
  const strength = (teethMean - antiMean) / rmsD;
  cp.levelStrength = strength; cp.period = best.T;
  if (teethMean <= 0 || strength < MIN_LEVEL_STRENGTH) return; // not convincingly a vertebral stack → no labels
  const T = best.T, r = Math.round(T*0.28), cent = [];
  for (let x = best.ph; x < ns; x += T){                 // snap each comb tooth to the local marrow max
    let c = Math.round(x), bi = c, bv = -Infinity;
    for (let d = -r; d <= r; d++){ const i = c+d; if (i >= 0 && i < ns && Sm[i] > bv){ bv = Sm[i]; bi = i; } }
    cent.push(bi);
  }
  // drop only bodies pinned to the ABSOLUTE array boundary (a comb tooth clamped to s≈0 or
  // s≈ns-1 is an artifact, not a real vertebra); a small margin keeps genuine end vertebrae.
  const EDGE = 4;
  const vc = [...new Set(cent)].sort((a,b) => a-b).filter(s => s >= EDGE && s <= ns-1-EDGE);
  if (vc.length < 2) return;
  const discs = [];                                      // disc = intensity minimum between adjacent bodies
  for (let i = 1; i < vc.length; i++){
    let bi = Math.round((vc[i-1]+vc[i])/2), bv = Infinity;
    for (let s = vc[i-1]+3; s <= vc[i]-3; s++) if (Sm[s] < bv){ bv = Sm[s]; bi = s; }
    discs.push(bi);
  }
  if (!discs.length) return;
  cp.vertPos = vc;
  cp.levels = discs.map(s => ({ s, label:"" }));
  labelLevels();
}
function labelLevels(){
  const cp = SPINE.cpr;
  if (!cp.levels) return;
  const n = cp.levels.length;
  cp.levels.forEach((L, i) => {                          // i ascending = top→bottom; rank 0 = lowest disc
    const rank = (n-1-i) + cp.labelShift;
    L.label = rank >= 0 && rank < DISC_NAMES.length ? DISC_NAMES[rank] : "·";
  });
}
/* nearest labeled level to an arc position (for the AXL readout) */
function levelAt(s){
  const cp = SPINE.cpr;
  if (!cp.levels || !cp.levels.length) return null;
  let best = cp.levels[0];
  for (const L of cp.levels) if (Math.abs(L.s-s) < Math.abs(best.s-s)) best = L;
  return Math.abs(best.s-s) <= (cp.period||34)*0.6 ? best : null;
}
function cprDrawLevels(){
  const cp = SPINE.cpr, tab = cp.tab;
  if (!cp.showLevels || !cp.levels || !(tab === "SAG" || tab === "COR")) return;
  const ctx = cp.ctx, w = cp.c.width;
  ctx.save();
  ctx.strokeStyle = LEVEL_COLOR; ctx.fillStyle = LEVEL_COLOR;
  ctx.lineWidth = Math.max(1, w/500);
  ctx.font = `${Math.max(9, w/9)}px monospace`;
  ctx.textBaseline = "bottom";
  ctx.setLineDash([5, 4]);
  for (const L of cp.levels){
    ctx.globalAlpha = .5;
    ctx.beginPath(); ctx.moveTo(0, L.s+.5); ctx.lineTo(w, L.s+.5); ctx.stroke();
    if (tab === "SAG"){ ctx.globalAlpha = .95; ctx.fillText("≈"+L.label, 2, L.s-1); } // ≈ marks an estimate; SAG is never L/R-mirrored → text reads correctly
  }
  ctx.restore();
}
function shiftLevels(d){
  const cp = SPINE.cpr;
  if (!cp || !cp.levels) return;
  cp.labelShift += d;
  labelLevels();
  cprDraw();
}
