"use strict";
/* ============================================================
   Single-axis oblique MPR — plane-state architecture.
   While tilted (S.rotK set), the three views are true planes in
   millimetre space: a shared world crosshair OB.P plus a per-view
   plane origin OB.O[k], spanned by a basis rotated S.rotAng about
   the tilted view's normal. Every interaction maps through this
   state — clicks re-seat the other planes along their normals
   (a pure slice change, so nothing jumps in-plane), scrolling
   walks P along the view's true normal, rotation pivots each
   plane about the crosshair, and the probe/crosshair project
   through the basis. The fast integer orthogonal path in
   drawAll() runs unchanged whenever S.rotK is null.
   ============================================================ */
const NORMAL_AXIS = { XY:"z", XZ:"y", YZ:"x" };
const NORMAL_STEP = { XY:"sz", XZ:"sy", YZ:"sx" };  // through-plane spacing per view
const OB = { P:null, O:null }; // world crosshair + plane origins (mm), live while tilted
function rotMatrix(){
  if (!S.rotK) return [1,0,0, 0,1,0, 0,0,1];
  const c = Math.cos(S.rotAng), s = Math.sin(S.rotAng);
  const ax = NORMAL_AXIS[S.rotK];
  if (ax === "z") return [c,-s,0,  s,c,0,  0,0,1];
  if (ax === "y") return [c,0,s,   0,1,0,  -s,0,c];
  return               [1,0,0,  0,c,-s,  0,s,c];   // x
}
const dot3 = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
function obBasis(k, R){          // unit mm vectors: in-plane u,v + normal n
  const col = i => [R[i], R[3+i], R[6+i]];
  return k==="XY" ? { u:col(0), v:col(1), n:col(2) }
       : k==="XZ" ? { u:col(0), v:col(2), n:col(1) }
                  : { u:col(1), v:col(2), n:col(0) };
}
function obInit(){               // enter oblique from the integer ortho crosshair
  OB.P = [S.ix*S.sx, S.iy*S.sy, S.iz*S.sz];
  obSeat();
}
function obSeat(){               // canonical plane origins for the current basis
  const R = rotMatrix();
  const C = [(S.nx-1)/2*S.sx, (S.ny-1)/2*S.sy, (S.nz-1)/2*S.sz];
  OB.O = {};
  for (const k of ["XY","XZ","YZ"]){
    const { u, v, n } = obBasis(k, R);
    const [pw, ph] = planeSpacing(k), cv = views[k].c;
    const t = dot3([OB.P[0]-C[0], OB.P[1]-C[1], OB.P[2]-C[2]], n);
    OB.O[k] = [0,1,2].map(i => C[i] + t*n[i] - (cv.width-1)/2*pw*u[i] - (cv.height-1)/2*ph*v[i]);
  }
}
function obReseat(){             // slide each plane along its own normal through P
  const R = rotMatrix();
  for (const k of ["XY","XZ","YZ"]){
    const { n } = obBasis(k, R), O = OB.O[k];
    const t = dot3([OB.P[0]-O[0], OB.P[1]-O[1], OB.P[2]-O[2]], n);
    O[0] += t*n[0]; O[1] += t*n[1]; O[2] += t*n[2];
  }
}
function obMarker(k){            // crosshair screen position in view k
  const { u, v } = obBasis(k, rotMatrix()), O = OB.O[k];
  const d = [OB.P[0]-O[0], OB.P[1]-O[1], OB.P[2]-O[2]], [pw, ph] = planeSpacing(k);
  return [dot3(d,u)/pw, dot3(d,v)/ph];
}
function obWorld(k, p, q){       // screen pixel of view k → world mm
  const { u, v } = obBasis(k, rotMatrix()), O = OB.O[k], [pw, ph] = planeSpacing(k);
  return [ O[0]+p*pw*u[0]+q*ph*v[0], O[1]+p*pw*u[1]+q*ph*v[1], O[2]+p*pw*u[2]+q*ph*v[2] ];
}
function obClampP(){
  OB.P[0] = Math.min((S.nx-1)*S.sx, Math.max(0, OB.P[0]));
  OB.P[1] = Math.min((S.ny-1)*S.sy, Math.max(0, OB.P[1]));
  OB.P[2] = Math.min((S.nz-1)*S.sz, Math.max(0, OB.P[2]));
}
function obSyncIdx(){            // mirror P into the integer crosshair (3D, study, info)
  S.ix = clamp(Math.round(OB.P[0]/S.sx), S.nx-1);
  S.iy = clamp(Math.round(OB.P[1]/S.sy), S.ny-1);
  S.iz = clamp(Math.round(OB.P[2]/S.sz), S.nz-1);
}
function obMoveP(dm){            // move the world crosshair, keep planes coherent
  OB.P[0] += dm[0]; OB.P[1] += dm[1]; OB.P[2] += dm[2];
  obClampP(); obReseat(); obSyncIdx();
}
function obNormIdx(k){           // P's through-plane position of view k, in slice steps
  return Math.round(dot3(OB.P, obBasis(k, rotMatrix()).n) / S[NORMAL_STEP[k]]);
}
function obExit(){
  if (OB.P) obSyncIdx();
  S.rotK = null; S.rotAng = 0; OB.P = OB.O = null;
  obMarks();
}
function obMarks(){              // orientation letters follow the rotated basis
  if (!S.rowD) return;
  const R = rotMatrix();
  const pat = w => [0,1,2].map(i => w[0]*S.rowD[i] + w[1]*S.colD[i] + w[2]*S.nrm[i]);
  for (const k of ["XY","XZ","YZ"]){
    const { u, v } = obBasis(k, R);
    const hv = pat(u);
    setMarks(views[k].c.parentElement, views[k].mirror ? hv.map(x => -x) : hv, pat(v));
  }
}
/* Slice traversal along the view's true normal — oblique-aware everywhere */
function stepNormal(k, d){
  if (!d) return;
  if (S.rotK && OB.P){
    const { n } = obBasis(k, rotMatrix()), st = S[NORMAL_STEP[k]]*d;
    obMoveP([st*n[0], st*n[1], st*n[2]]);
  }
  else if (k==="XY") S.iz = clamp(S.iz+d, S.nz-1);
  else if (k==="XZ") S.iy = clamp(S.iy+d, S.ny-1);
  else S.ix = clamp(S.ix+d, S.nx-1);
  drawAll();
}
function fillOblique(k){
  const V = views[k], d = V.img.data, W = V.c.width, H = V.c.height;
  const { sx, sy, sz, nx, ny, nz, vol, volC } = S;
  const { u, v } = obBasis(k, rotMatrix()), [pw, ph] = planeSpacing(k), O = OB.O[k];
  // plane start + per-pixel steps in voxel units — the hot loop is pure adds
  const bx = O[0]/sx, by = O[1]/sy, bz = O[2]/sz;
  const dux = pw*u[0]/sx, duy = pw*u[1]/sy, duz = pw*u[2]/sz;
  const dvx = ph*v[0]/sx, dvy = ph*v[1]/sy, dvz = ph*v[2]/sz;
  const f = lut(), put = pixelWriter(d), pl = nx*ny;
  const X = nx-1, Y = ny-1, Z = nz-1;
  let o = 0;
  for (let q = 0; q < H; q++){
    let vx = bx + q*dvx, vy = by + q*dvy, vz = bz + q*dvz;
    for (let p = 0; p < W; p++, o += 4, vx += dux, vy += duy, vz += duz){
      if (vx < 0 || vy < 0 || vz < 0 || vx > X || vy > Y || vz > Z){
        d[o] = d[o+1] = d[o+2] = 0; d[o+3] = 255; continue;
      }
      if (volC){ // color: nearest voxel — sub-voxel blending of RGB adds nothing here
        const si = (Math.round(vz)*pl + Math.round(vy)*nx + Math.round(vx))*4;
        d[o] = volC[si]; d[o+1] = volC[si+1]; d[o+2] = volC[si+2]; d[o+3] = 255; continue;
      }
      const x0 = vx|0, y0 = vy|0, z0 = vz|0;
      const x1 = x0 < X ? x0+1 : x0, fx = vx-x0, fy = vy-y0, fz = vz-z0;
      const r00 = z0*pl + y0*nx, r10 = r00 + (y0 < Y ? nx : 0);
      const r01 = r00 + (z0 < Z ? pl : 0), r11 = r01 + (y0 < Y ? nx : 0);
      const a = vol[r00+x0] + (vol[r00+x1]-vol[r00+x0])*fx;
      const b = vol[r10+x0] + (vol[r10+x1]-vol[r10+x0])*fx;
      const c2 = vol[r01+x0] + (vol[r01+x1]-vol[r01+x0])*fx;
      const e2 = vol[r11+x0] + (vol[r11+x1]-vol[r11+x0])*fx;
      const g0 = a + (b-a)*fy, g1 = c2 + (e2-c2)*fy;
      put(o, f(g0 + (g1-g0)*fz));
    }
  }
}
function drawColorbar(){
  const c = $("cbar"), ctx = c.getContext("2d"), table = COLOR_TABLES[cmapIndex()];
  for (let x=0;x<c.width;x++){
    let g = Math.round(x/(c.width-1)*255);
    if (S.invert) g = 255-g;
    ctx.fillStyle = table ? `rgb(${table[g*3]},${table[g*3+1]},${table[g*3+2]})` : `rgb(${g},${g},${g})`;
    ctx.fillRect(x, 0, 1, c.height);
  }
  $("cbRange").textContent = `${Math.round(S.wc-S.ww/2)} … ${Math.round(S.wc+S.ww/2)}`;
}

/* In-plane voxel spacing (mm) per view: [horizontal, vertical] */
const planeSpacing = k =>
  k === "XY" ? [S.sx, S.sy] : k === "XZ" ? [S.sx, S.sz] : [S.sy, S.sz];

function ruler(k){
  const v = views[k], r = v.ruler;
  if (!r) return;
  const { ctx, c } = v, [spx, spy] = planeSpacing(k);
  const mm = Math.hypot((r.x1-r.x0)*spx, (r.y1-r.y0)*spy);
  ctx.save();
  ctx.strokeStyle = "#ffaf5f"; ctx.fillStyle = "#ffaf5f";
  ctx.lineWidth = Math.max(1, c.width/400);
  ctx.beginPath(); ctx.moveTo(r.x0+.5, r.y0+.5); ctx.lineTo(r.x1+.5, r.y1+.5); ctx.stroke();
  const cap = Math.max(2, c.width/160);
  for (const [px,py] of [[r.x0,r.y0],[r.x1,r.y1]]){
    ctx.beginPath(); ctx.arc(px+.5, py+.5, cap/2, 0, 7); ctx.fill();
  }
  const fs = Math.max(11, c.width/38);
  ctx.font = `${fs}px monospace`;
  ctx.shadowColor = "#000"; ctx.shadowBlur = 4;
  const tx = Math.min(c.width - fs*6, Math.max(4, (r.x0+r.x1)/2 + fs*0.6));
  const ty = Math.min(c.height - 6, Math.max(fs, (r.y0+r.y1)/2 - fs*0.4));
  ctx.fillText(`${mm.toFixed(1)} mm`, tx, ty);
  ctx.restore();
}

/* Quantitative elliptical region of interest. The ROI is attached to the
   slice on which it was drawn and samples source voxels, never display pixels,
   so changing W/L or colormap cannot change its result. */
function roiSlice(k){
  if (S.rotK && OB.P) return obNormIdx(k);
  return k === "XY" ? S.iz : k === "XZ" ? S.iy : S.ix;
}
function roiRawAt(k, x, y){
  if (S.rotK && OB.P){ const p = obWorld(k, x, y); return volAtMM(p[0],p[1],p[2]); }
  const pl = S.nx*S.ny;
  if (k === "XY") return S.vol[S.iz*pl + y*S.nx + x];
  if (k === "XZ") return S.vol[y*pl + S.iy*S.nx + x];
  return S.vol[y*pl + x*S.nx + S.ix];
}
function roiStats(k, r){
  const xa = Math.max(0,Math.ceil(Math.min(r.x0,r.x1))), xb = Math.min(views[k].c.width-1,Math.floor(Math.max(r.x0,r.x1)));
  const ya = Math.max(0,Math.ceil(Math.min(r.y0,r.y1))), yb = Math.min(views[k].c.height-1,Math.floor(Math.max(r.y0,r.y1)));
  const cx=(r.x0+r.x1)/2, cy=(r.y0+r.y1)/2, rx=Math.abs(r.x1-r.x0)/2, ry=Math.abs(r.y1-r.y0)/2;
  if (rx < .5 || ry < .5) return null;
  let n=0, sum=0, sum2=0, min=Infinity, max=-Infinity;
  for (let y=ya;y<=yb;y++) for (let x=xa;x<=xb;x++){
    if (((x-cx)*(x-cx))/(rx*rx) + ((y-cy)*(y-cy))/(ry*ry) > 1) continue;
    const v=roiRawAt(k,x,y)*S.slope+S.intercept;
    n++; sum+=v; sum2+=v*v; if(v<min)min=v; if(v>max)max=v;
  }
  if (!n) return null;
  const mean=sum/n, sd=Math.sqrt(Math.max(0,sum2/n-mean*mean));
  const [spx,spy]=planeSpacing(k);
  return { n, mean, sd, min, max, area:Math.PI*rx*spx*ry*spy };
}
function drawROI(k){
  const v=views[k], r=v.roi;
  if (!r || Math.abs(r.at-roiSlice(k)) > .5) return;
  const {ctx,c}=v, cx=(r.x0+r.x1)/2, cy=(r.y0+r.y1)/2, rx=Math.abs(r.x1-r.x0)/2, ry=Math.abs(r.y1-r.y0)/2;
  if (rx < .5 || ry < .5) return;
  const st=roiStats(k,r), fs=Math.max(10,c.width/46), unit=isCTVolume()?" HU":"";
  ctx.save();
  ctx.strokeStyle="#5fe884"; ctx.fillStyle="rgba(95,232,132,.08)"; ctx.lineWidth=Math.max(1,c.width/500);
  ctx.beginPath(); ctx.ellipse(cx,cy,rx,ry,0,0,Math.PI*2); ctx.fill(); ctx.stroke();
  if (st){
    const f=n => Math.abs(n)>=100 ? Math.round(n) : Math.abs(n)>=1 || n===0 ? n.toFixed(1) : +n.toPrecision(3);
    const lines=[`ROI ${st.area.toFixed(1)} mm²`,`mean ${f(st.mean)}${unit} · SD ${f(st.sd)}`];
    ctx.font=`${fs}px monospace`; const tw=Math.max(...lines.map(s=>ctx.measureText(s).width));
    let tx=Math.min(c.width-tw-8,Math.max(4,Math.min(r.x0,r.x1))), ty=Math.min(c.height-fs*2.7,Math.max(fs+4,Math.max(r.y0,r.y1)+fs*1.2));
    ctx.fillStyle="rgba(0,0,0,.78)"; ctx.fillRect(tx-3,ty-fs,tw+6,fs*2.5);
    ctx.fillStyle="#5fe884"; ctx.shadowColor="#000"; ctx.shadowBlur=3;
    ctx.fillText(lines[0],tx,ty); ctx.fillText(lines[1],tx,ty+fs*1.15);
  }
  ctx.restore();
}

/* Hover probe: voxel position + rescaled value in the status bar */
const setProbe = (pos, val) => { $("pPos").textContent = pos; $("pVal").textContent = val; };
