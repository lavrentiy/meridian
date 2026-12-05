"use strict";
/* ============================================================
   Advanced volume — WebGL2 MIP / composite / surface raycast
   ============================================================ */
let R3 = null;
const volumeStatus = (message, state="ready") => {
  const el = $("volumeStatus");
  el.dataset.state = state; el.querySelector("span").textContent = message;
};
function sync3DToolDisclosure(){
  const cell = $("v3d").parentElement, compact = cell.classList.contains("tools-compact");
  if (!compact) cell.classList.remove("tools-open");
  const open = compact && cell.classList.contains("tools-open");
  $("tools3dToggle").setAttribute("aria-expanded", String(open));
  $("tools3dToggle").title = open ? "Close 3D controls" : "Open 3D controls";
  if (compact && !open){ $("tfPanel").hidden = true; $("cropPanel").hidden = true; }
  else if ($("tf3d").value === "custom") $("tfPanel").hidden = false;
}
function set3DToolsOpen(on){
  const cell = $("v3d").parentElement;
  cell.classList.toggle("tools-open", !!on && cell.classList.contains("tools-compact"));
  sync3DToolDisclosure();
}
$("tools3dToggle").onclick = () => set3DToolsOpen(!$("v3d").parentElement.classList.contains("tools-open"));
addEventListener("pointerdown", e => {
  const cell = $("v3d").parentElement;
  if (cell.classList.contains("tools-open") && !e.target.closest?.("#tools3dToggle,#tools3dControls,#tfPanel,#cropPanel")) set3DToolsOpen(false);
});
function toggleVolumeMax(force){
  const cell = $("v3d").parentElement;
  const on = force === undefined ? !cell.classList.contains("volume-max") : !!force;
  cell.classList.toggle("volume-max", on);
  press($("expand3d"), on); $("expand3d").textContent = on ? "Restore" : "Expand";
  $("expand3d").title = on ? "Restore MPR + 3D layout (Esc)" : "Maximize advanced volume";
  requestAnimationFrame(() => { layoutCells(); R3?.resize(); if (on) $("v3d").focus(); });
}
$("expand3d").onclick = () => toggleVolumeMax();
function toggleCropPanel(force){
  const panel = $("cropPanel"), on = force === undefined ? panel.hidden : !!force;
  panel.hidden = !on; $("crop3d").setAttribute("aria-expanded", String(on));
  if (on) $("tfPanel").hidden = true;
}
$("crop3d").onclick = () => toggleCropPanel();
const isCTVolume = () => !!S.seriesList[S.curIdx]?.hu; // Hounsfield-calibrated CT only
function normDensity(value){
  const a=S.minV*S.slope+S.intercept, b=S.maxV*S.slope+S.intercept;
  return Math.max(0,Math.min(1,(value-a)/((b-a)||1)));
}
function densityValue(q){ return (S.minV+(S.maxV-S.minV)*q)*S.slope+S.intercept; }
function transferPreset(name){
  if (name === "full") return [0,1];
  if (!isCTVolume()) return name === "bone" ? [.55,1] : name === "lung" ? [0,.3] : name === "vascular" ? [.42,.76] : name === "mixed" ? [.16,1] : [.18,.58];
  const hu = name === "bone" ? [100,3000] : name === "lung" ? [-1000,-250] : name === "vascular" ? [80,700] : name === "mixed" ? [-180,3000] : [-150,350];
  return [normDensity(hu[0]),normDensity(hu[1])].sort((a,b)=>a-b);
}
function densityLabel(q){
  const v=fmtValue(densityValue(q)); return isCTVolume() ? `${v} HU` : String(v);
}
function transferStops(name, lo, hi){
  const q = v => normDensity(v), stop = (x,r,g,b,a) => [Math.max(0,Math.min(1,x)),r,g,b,a];
  if (!isCTVolume()){
    const c = name === "bone" ? [1,.87,.68] : name === "lung" ? [.42,.72,1] : name === "vascular" ? [1,.3,.2] : [.92,.72,.62];
    const w = Math.max(.025,(hi-lo)*.08);
    return [stop(0,...c,0),stop(Math.max(0,lo-w),...c,0),stop(lo,...c,.035),stop((lo+hi)/2,...c,.13),stop(hi,...c,.04),stop(Math.min(1,hi+w),...c,0),stop(1,...c,0)];
  }
  if (name === "bone") return [stop(0,1,.84,.65,0),stop(q(100),1,.84,.65,0),stop(q(220),1,.78,.58,.04),stop(q(600),1,.9,.76,.22),stop(q(1600),1,1,.96,.48),stop(1,1,1,1,.55)];
  if (name === "lung") return [stop(0,.3,.62,1,0),stop(q(-1000),.3,.62,1,.015),stop(q(-850),.36,.7,1,.09),stop(q(-500),.68,.82,1,.15),stop(q(-250),.9,.94,1,.02),stop(q(-150),1,1,1,0),stop(1,1,1,1,0)];
  if (name === "vascular") return [stop(0,1,.2,.12,0),stop(q(80),1,.2,.12,0),stop(q(140),1,.24,.15,.04),stop(q(320),1,.42,.25,.24),stop(q(700),1,.78,.55,.06),stop(q(850),1,.9,.7,0),stop(1,1,1,1,0)];
  if (name === "mixed") return [stop(0,.7,.45,.4,0),stop(q(-180),.7,.45,.4,0),stop(q(-80),.78,.47,.42,.025),stop(q(80),.92,.62,.5,.075),stop(q(180),1,.74,.55,.025),stop(q(250),1,.82,.62,.055),stop(q(700),1,.91,.75,.22),stop(q(1800),1,1,.96,.48),stop(1,1,1,1,.5)];
  if (name === "soft") return [stop(0,.7,.42,.38,0),stop(q(-180),.7,.42,.38,0),stop(q(-100),.72,.42,.38,.025),stop(q(20),.9,.58,.48,.11),stop(q(90),1,.72,.6,.15),stop(q(250),1,.86,.74,.025),stop(q(380),1,1,1,0),stop(1,1,1,1,0)];
  if (name === "full") return [stop(0,.08,.08,.1,.005),stop(.2,.24,.27,.32,.012),stop(.48,.58,.61,.64,.035),stop(.75,.86,.83,.78,.07),stop(1,1,1,1,.12)];
  const w = Math.max(.01,(hi-lo)*.06);
  return [stop(0,.9,.45,.7,0),stop(Math.max(0,lo-w),.9,.45,.7,0),stop(lo,.95,.5,.72,.04),stop((lo+hi)/2,1,.72,.82,.14),stop(hi,1,.9,.94,.045),stop(Math.min(1,hi+w),1,.9,.94,0),stop(1,1,1,1,0)];
}
function transferLUT(name, lo, hi){
  const stops = transferStops(name,lo,hi).sort((a,b)=>a[0]-b[0]), data = new Uint8Array(256*4);
  for (let i=0;i<256;i++){
    const q=i/255; let a=stops[0], b=stops[stops.length-1];
    for (let j=1;j<stops.length;j++) if (q <= stops[j][0]){ a=stops[j-1]; b=stops[j]; break; }
    const t=Math.max(0,Math.min(1,(q-a[0])/Math.max(1e-6,b[0]-a[0]))), o=i*4;
    for (let k=0;k<4;k++) data[o+k]=Math.round((a[k+1]+(b[k+1]-a[k+1])*t)*255);
  }
  return data;
}
function draw3DHistogram(lut, lo, hi){
  const cv=$("tfHistogram"), ctx=cv.getContext("2d"), bins=new Uint32Array(128), vol=S.vol;
  if (!vol) return;
  const step=Math.max(1,Math.floor(vol.length/160000)); let peak=1;
  for (let i=0;i<vol.length;i+=step){ const b=Math.max(0,Math.min(127,Math.floor((vol[i]-S.minV)/Math.max(1,S.maxV-S.minV)*127))); peak=Math.max(peak,++bins[b]); }
  ctx.clearRect(0,0,cv.width,cv.height);
  for (let x=0;x<cv.width;x++){
    const q=x/(cv.width-1), o=Math.round(q*255)*4;
    ctx.fillStyle=`rgba(${lut[o]},${lut[o+1]},${lut[o+2]},${.18+.72*lut[o+3]/255})`; ctx.fillRect(x,0,1,cv.height);
  }
  ctx.fillStyle="rgba(231,238,242,.58)";
  for (let i=0;i<128;i++){ const h=Math.log1p(bins[i])/Math.log1p(peak)*(cv.height-6); ctx.fillRect(i/128*cv.width,cv.height-h,Math.ceil(cv.width/128),h); }
  ctx.strokeStyle="rgba(255,255,255,.86)"; ctx.beginPath(); ctx.moveTo(lo*cv.width,0); ctx.lineTo(lo*cv.width,cv.height); ctx.moveTo(hi*cv.width,0); ctx.lineTo(hi*cv.width,cv.height); ctx.stroke();
}
function applyTransfer(name=$("tf3d").value){
  let lo=+$('tfLow').value, hi=+$('tfHigh').value;
  if (name !== "custom"){
    [lo,hi]=transferPreset(name); $("tfLow").value=lo; $("tfHigh").value=hi;
  }
  if (hi < lo+.01){ hi=Math.min(1,lo+.01); lo=Math.max(0,hi-.01); }
  $("tfLow").value=lo; $("tfHigh").value=hi;
  $("tfLowVal").textContent=densityLabel(lo); $("tfHighVal").textContent=densityLabel(hi);
  const cell = $("v3d").parentElement;
  if (name === "custom" && !$("cropPanel").hidden){ $("cropPanel").hidden=true; $("crop3d").setAttribute("aria-expanded","false"); }
  $("tfPanel").hidden = name !== "custom" || (cell.classList.contains("tools-compact") && !cell.classList.contains("tools-open"));
  const lut=transferLUT(name,lo,hi); draw3DHistogram(lut,lo,hi);
  if (R3) R3.setTransfer(lut,lo,hi);
  return [lo,hi];
}
$("tf3d").onchange = e => applyTransfer(e.target.value);
$("tfLow").oninput = e => { if (+e.target.value > +$("tfHigh").value-.01) e.target.value=+$("tfHigh").value-.01; applyTransfer("custom"); };
$("tfHigh").oninput = e => { if (+e.target.value < +$("tfLow").value+.01) e.target.value=+$("tfLow").value+.01; applyTransfer("custom"); };
$("tfOpacity").oninput = e => { $("tfOpacityVal").textContent=(+e.target.value).toFixed(2)+"×"; R3?.setOpacity(+e.target.value); };
const cropIds = [["cropX0","cropX1"],["cropY0","cropY1"],["cropZ0","cropZ1"]];
function cropRange(){ return cropIds.map(([a,b]) => [+$(a).value,+$(b).value]); }
function applyCrop(changed){
  if (changed){
    const pair=cropIds.find(ids => ids.includes(changed.id));
    if (pair){
      const a=$(pair[0]), b=$(pair[1]), gap=.02;
      if (changed===a && +a.value > +b.value-gap) a.value=Math.max(0,+b.value-gap);
      if (changed===b && +b.value < +a.value+gap) b.value=Math.min(1,+a.value+gap);
    }
  }
  const r=cropRange(); R3?.setCrop(r.map(x=>x[0]),r.map(x=>x[1]));
}
cropIds.flat().forEach(id => $(id).oninput = e => applyCrop(e.target));
$("cropReset").onclick = () => { cropIds.forEach(([a,b]) => { $(a).value=0; $(b).value=1; }); applyCrop(); };
function volumeProxyFactor(nx,ny,nz,max3D,budgetBytes,bytesPerVoxel=2){
  const byLimit=Math.max(1,Math.ceil(Math.max(nx,ny,nz)/Math.max(1,max3D)));
  const byMemory=Math.max(1,Math.ceil(Math.cbrt(nx*ny*nz*bytesPerVoxel/Math.max(1,budgetBytes))));
  return Math.max(byLimit,byMemory);
}
/* Mean of the ds×ds×ds source box for proxy voxel (x,y,z), clamped at the volume
   edges (partial boxes divide by their actual voxel count). */
function volumeProxyBoxAvg(vol, nx, ny, nz, ds, x, y, z){
  const x0=x*ds, x1=Math.min(nx,x0+ds);
  const y0=y*ds, y1=Math.min(ny,y0+ds);
  const z0=z*ds, z1=Math.min(nz,z0+ds);
  let sum=0, count=0;
  for (let sz=z0;sz<z1;sz++){
    const zBase=nx*ny*sz;
    for (let sy=y0;sy<y1;sy++){
      const rowBase=zBase+nx*sy;
      for (let sx=x0;sx<x1;sx++){ sum+=vol[rowBase+sx]; count++; }
    }
  }
  return sum/count;
}

function init3D(){
  const canvas = $("v3d");
  if (R3){ R3.dispose(); R3 = null; }
  let renderer, lost=false, restoring=false;
  const onContextLoss = (e) => {
    e.preventDefault();
    lost=true; volumeStatus("graphics context lost · waiting to restore", "error");
  };
  const onContextRestored = () => {
    if (restoring) return;
    restoring=true; volumeStatus("restoring volume renderer…", "interactive");
    requestAnimationFrame(() => init3D());
  };
  canvas.addEventListener("webglcontextlost", onContextLoss, false);
  canvas.addEventListener("webglcontextrestored", onContextRestored, false);
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias:true, powerPreference:"high-performance" }); }
  catch { canvas.removeEventListener("webglcontextlost",onContextLoss); canvas.removeEventListener("webglcontextrestored",onContextRestored); return no3D(canvas); }
  if (!renderer.capabilities.isWebGL2){ renderer.dispose(); canvas.removeEventListener("webglcontextlost",onContextLoss); canvas.removeEventListener("webglcontextrestored",onContextRestored); return no3D(canvas); }
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

  // Preserve 16-bit scalar fidelity on the GPU. If the volume exceeds a device's
  // 3D-texture limit or a conservative device-scaled texture budget, build a uniformly
  // downsampled rendering proxy; MPR/probes continue to use the source voxels.
  const { vol, nx, ny, nz, minV, maxV } = S;
  const gl=renderer.getContext(), max3D=gl.getParameter(gl.MAX_3D_TEXTURE_SIZE) || 256;
  const budgetMB=(navigator.deviceMemory||4)<=4?64:128,budget=budgetMB*1048576,ds=volumeProxyFactor(nx,ny,nz,max3D,budget);
  const tx=Math.ceil(nx/ds), ty=Math.ceil(ny/ds), tz=Math.ceil(nz/ds), norm=new Uint16Array(tx*ty*tz);
  const scale=65535/((maxV-minV)||1),halfLUT=new Uint16Array(65536);
  for(let i=1;i<65536;i++){
    const q=i/65535;
    if(q<Math.pow(2,-14)) halfLUT[i]=Math.round(q/Math.pow(2,-24));
    else{let e=Math.floor(Math.log2(q)),mant=Math.round((q/Math.pow(2,e)-1)*1024);if(mant===1024){e++;mant=0;}halfLUT[i]=((e+15)<<10)|mant;}
  }
  let o=0;
  if (ds === 1){
    for (let z=0;z<tz;z++) for (let y=0;y<ty;y++) for (let x=0;x<tx;x++){
      const si=x+nx*(y+ny*z);
      norm[o++]=halfLUT[Math.max(0,Math.min(65535,Math.round((vol[si]-minV)*scale)))];
    }
  } else {
    // Box-average the ds×ds×ds source region per proxy voxel (clamped at the volume
    // edges) instead of nearest-voxel decimation — nearest sampling could skip thin
    // bright structures entirely when ds>1. Boxes tile the source volume exactly once,
    // so this remains a single pass over every source voxel.
    for (let z=0;z<tz;z++) for (let y=0;y<ty;y++) for (let x=0;x<tx;x++){
      const avg=volumeProxyBoxAvg(vol, nx, ny, nz, ds, x, y, z);
      norm[o++]=halfLUT[Math.max(0,Math.min(65535,Math.round((avg-minV)*scale)))];
    }
  }
  const tex = new THREE.DataTexture3D(norm, tx, ty, tz);
  tex.format = THREE.RedFormat; tex.type = THREE.HalfFloatType; tex.internalFormat = "R16F";
  tex.minFilter = tex.magFilter = gl.getExtension("OES_texture_float_linear") ? THREE.LinearFilter : THREE.NearestFilter;
  tex.unpackAlignment = 1; tex.needsUpdate = true;

  const [tfLo,tfHi]=transferPreset($("tf3d").value), tfData=transferLUT($("tf3d").value,tfLo,tfHi);
  const tfTex=new THREE.DataTexture(tfData,256,1,THREE.RGBAFormat,THREE.UnsignedByteType);
  tfTex.minFilter=tfTex.magFilter=THREE.LinearFilter; tfTex.generateMipmaps=false; tfTex.needsUpdate=true;

  // 2D/3D colormap parity (math review A7): read the exact same 256-entry CPU tables
  // mpr-views.js uses (COLOR_TABLES — INFERNO/VIRIDIS/TURBO), instead of a duplicated
  // in-shader fit. One 256×4 texture, row per colormap index (row 0 unused/grayscale;
  // u_cmap==0 stays a plain vec3(t) in the shader and never samples it).
  const cmapData = new Uint8Array(256*4*4);
  for (let c=1;c<COLOR_TABLES.length;c++){
    const table = COLOR_TABLES[c];
    for (let i=0;i<256;i++){
      const o=(c*256+i)*4, q=i*3;
      cmapData[o]=table[q]; cmapData[o+1]=table[q+1]; cmapData[o+2]=table[q+2]; cmapData[o+3]=255;
    }
  }
  const cmapTex=new THREE.DataTexture(cmapData,256,4,THREE.RGBAFormat,THREE.UnsignedByteType);
  cmapTex.minFilter=cmapTex.magFilter=THREE.LinearFilter; cmapTex.generateMipmaps=false; cmapTex.flipY=false; cmapTex.needsUpdate=true;

  const px = nx*S.sx, py = ny*S.sy, pz = nz*S.sz, m = Math.max(px,py,pz);
  const size = new THREE.Vector3(px/m, py/m, pz/m);
  const voxel = new THREE.Vector3(size.x/tx,size.y/ty,size.z/tz);
  const highSteps=Math.min(900,Math.max(240,Math.ceil(Math.hypot(tx,ty,tz)*.82)));
  const interactiveSteps=Math.max(96,Math.min(220,Math.ceil(highSteps*.34)));

  const scene = new THREE.Scene();
  const cam = new THREE.PerspectiveCamera(38, 1, 0.01, 20);
  const mat = new THREE.ShaderMaterial({
    glslVersion: THREE.GLSL3,
    uniforms: {
      u_data:{ value:tex }, u_transfer:{ value:tfTex }, u_cmapTex:{ value:cmapTex }, u_size:{ value:size },
      u_cam:{ value:new THREE.Vector3() },
      u_bmin:{ value:size.clone().multiplyScalar(-0.5) },
      u_bmax:{ value:size.clone().multiplyScalar(0.5) },
      u_crop0:{ value:new THREE.Vector3(0,0,0) }, u_crop1:{ value:new THREE.Vector3(1,1,1) },
      u_clipPos:{ value:new THREE.Vector3() }, u_clipN:{ value:new THREE.Vector3(1,0,0) },
      u_voxel:{ value:voxel }, u_refStep:{ value:Math.min(voxel.x,voxel.y,voxel.z) },
      u_lo:{ value:0 }, u_hi:{ value:1 },
      u_density:{ value:Math.pow(4, $("density3d").value*2-1) },
      u_opacity:{ value:+$("tfOpacity").value },
      u_steps:{ value:highSteps }, u_mode:{ value:+$("mode3d").value }, u_clipOn:{value:0},
      u_clipSign:{value:1},
      u_cmap:{ value:cmapIndex() }, u_invert:{ value:S.invert?1:0 },
    },
    vertexShader: `
      out vec3 vPos;
      void main(){ vPos = position; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`,
    fragmentShader: `
      precision highp float; precision highp sampler3D;
      in vec3 vPos; out vec4 outColor;
      uniform sampler3D u_data; uniform sampler2D u_transfer; uniform sampler2D u_cmapTex;
      uniform vec3 u_size, u_cam, u_bmin, u_bmax, u_voxel, u_crop0, u_crop1, u_clipPos, u_clipN;
      uniform float u_lo, u_hi, u_density, u_opacity, u_refStep, u_clipSign;
      uniform int u_steps, u_mode, u_cmap, u_invert, u_clipOn;
      vec2 hitBox(vec3 ro, vec3 rd){
        vec3 s = sign(rd); s += (1.0-abs(s)); // sign(0.0)==0.0 in GLSL: force zero components to +1 before flooring
        vec3 rdSafe = s*max(abs(rd),1e-6), inv = 1.0/rdSafe; // avoids 0*inf==NaN when a ray lies on a slab plane
        vec3 t0 = (u_bmin-ro)*inv, t1 = (u_bmax-ro)*inv;
        vec3 tmin = min(t0,t1), tmax = max(t0,t1);
        return vec2(max(max(tmin.x,tmin.y),tmin.z), min(min(tmax.x,tmax.y),tmax.z));
      }
      float win(float s){ return clamp((s-u_lo)/max(u_hi-u_lo,1e-4),0.0,1.0); }
      float rawAt(vec3 p){ return texture(u_data, p/u_size + 0.5).r; }
      float scalar(float raw){ float g=win(raw); return u_invert==1 ? 1.0-g : g; }
      vec4 classify(float raw){ return texture(u_transfer,vec2(raw,.5)); }
      bool clipped(vec3 p){
        vec3 uv=p/u_size+.5;
        if(any(lessThan(uv,u_crop0)) || any(greaterThan(uv,u_crop1))) return true;
        return u_clipOn==1 && dot(p-u_clipPos,u_clipN)*u_clipSign>0.0;
      }
      vec3 grad(vec3 p){
        return vec3(
          rawAt(p+vec3(u_voxel.x,0.,0.)) - rawAt(p-vec3(u_voxel.x,0.,0.)),
          rawAt(p+vec3(0.,u_voxel.y,0.)) - rawAt(p-vec3(0.,u_voxel.y,0.)),
          rawAt(p+vec3(0.,0.,u_voxel.z)) - rawAt(p-vec3(0.,0.,u_voxel.z)));
      }
      // Sample the exact CPU colormap tables (mpr-views.js COLOR_TABLES) uploaded to
      // u_cmapTex — one row per colormap index — so 2D MPR and 3D agree on color for
      // the same scalar (math review A7). Row 0 is unused; u_cmap==0 stays grayscale.
      vec3 shade(float t){
        if (u_cmap == 0) return vec3(t);
        float x = (t*255.0+0.5)/256.0, y = (float(u_cmap)+0.5)/4.0;
        return texture(u_cmapTex, vec2(x,y)).rgb;
      }
      void main(){
        vec3 rd = normalize(vPos - u_cam);
        vec2 t = hitBox(u_cam, rd);
        t.x = max(t.x, 0.0);
        if (t.x >= t.y) discard;
        float dt = (t.y-t.x)/float(u_steps);
        float jitter=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453);
        vec3 p = u_cam + rd*(t.x+dt*jitter);
        float best = 0.0, bestT = t.x;
        vec4 acc = vec4(0.0);
        vec3 surfaceCol=vec3(0.0); bool surfaceHit=false;
        for (int i=0;i<1000;i++){
          if (i>=u_steps) break;
          if(!clipped(p)){
            float raw=rawAt(p), g=scalar(raw); vec4 tf=classify(raw);
            if (u_mode==1 && tf.a>.001){
              vec3 col = tf.rgb*(.42+.58*g);
              float ratio=dt/max(u_refStep,1e-5);
              float a = 1.0-exp(-tf.a*u_density*u_opacity*ratio);
              vec3 gr = grad(p);
              float gm = length(gr);
              if (gm > 1e-4){
                float ndl = abs(dot(gr/gm, rd));
                col = col*(0.32 + 0.68*ndl) + vec3(.18)*pow(ndl,28.0);
              }
              acc.rgb += (1.0-acc.a)*a*col;
              acc.a   += (1.0-acc.a)*a;
              if (acc.a > 0.98) break;
            } else if(u_mode==3 && tf.a>.025){
              vec3 gr=grad(p), n=normalize(gr); float ndl=abs(dot(n,rd));
              surfaceCol=tf.rgb*(.25+.75*ndl)+vec3(.22)*pow(ndl,32.0); surfaceHit=true; break;
            } else if(u_mode!=1 && u_mode!=3 && tf.a>.001 && g > best){ best = g; bestT = t.x + (float(i)+jitter)*dt; }
          }
          p += rd*dt;
        }
        if (u_mode==1){
          if (acc.a < 0.01) discard;
          outColor = vec4(acc.rgb, 1.0);
        } else if(u_mode==3){
          if(!surfaceHit) discard; outColor=vec4(surfaceCol,1.0);
        } else {
          best = pow(best, u_density);
          if (best < 0.01) discard;
          if (u_mode==2){
            float d = clamp((bestT - t.x)/max(t.y-t.x,1e-5), 0.0, 1.0);
            vec3 hue = mix(vec3(1.0,0.72,0.30), vec3(0.25,0.55,1.0), d); // warm near, cool far
            outColor = vec4(hue*best, 1.0);
          } else outColor = vec4(shade(best), 1.0);
        }
      }`,
    side: THREE.BackSide, transparent: true, depthWrite:false
  });
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), mat);
  // Rebase the box from voxel axes to PATIENT axes: world X = patient-left,
  // Y = superior (head up, always), Z = anterior. The rotation's columns are the
  // voxel axes (rowD / colD / nrm) expressed in that world basis — without this
  // the render is oriented by the ACQUISITION (feet-up for coronal/sagittal
  // stacks, prone-up for axials), which is how the volume rendered upside down.
  const toW = v => new THREE.Vector3(v[0], v[2], -v[1]); // DICOM LPS → (L, S, A)
  mesh.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(toW(S.rowD), toW(S.colD), toW(S.nrm)));
  mesh.updateMatrixWorld(true); // applyCam's worldToLocal runs before the first render
  scene.add(mesh);

  // Crosshair-synced clip plane: its normal follows the true oblique MPR basis.
  const clip = { axis:+$("clip3d").value, pos:new THREE.Vector3() };
  const setCross = () => {
    const p=S.rotK&&OB.P ? [OB.P[0]/S.sx,OB.P[1]/S.sy,OB.P[2]/S.sz] : [S.ix,S.iy,S.iz];
    clip.pos.set(((p[0]+.5)/nx-.5)*size.x,((p[1]+.5)/ny-.5)*size.y,((p[2]+.5)/nz-.5)*size.z);
    mat.uniforms.u_clipPos.value.copy(clip.pos);
  };
  setCross();

  // Active slice-plane outlines and optional filled scalar planes.
  let sliceMode=+$("slices3d").value;
  const mkRect = (axis, color) => {
    const hx = size.x/2, hy = size.y/2, hz = size.z/2;
    const pts = axis === 0 ? [[0,-hy,-hz],[0,hy,-hz],[0,hy,hz],[0,-hy,hz]]
              : axis === 1 ? [[-hx,0,-hz],[hx,0,-hz],[hx,0,hz],[-hx,0,hz]]
                           : [[-hx,-hy,0],[hx,-hy,0],[hx,hy,0],[-hx,hy,0]];
    const g = new THREE.BufferGeometry().setFromPoints(pts.map(p => new THREE.Vector3(...p)));
    const l = new THREE.LineLoop(g, new THREE.LineBasicMaterial({ color, transparent:true, opacity:.8, depthTest:false }));
    l.renderOrder = 1;
    mesh.add(l); // child of the box → inherits the voxel→patient rotation
    return l;
  };
  const rects = [ // plane fixing x ↔ YZ view, y ↔ XZ, z ↔ XY
    mkRect(0, PLANE_COLOR[S.labels.YZ] || "#f0954e"),
    mkRect(1, PLANE_COLOR[S.labels.XZ] || "#f0954e"),
    mkRect(2, PLANE_COLOR[S.labels.XY] || "#f0954e")
  ];
  const planeGeometry = axis => {
    const hx=size.x/2,hy=size.y/2,hz=size.z/2;
    const p=axis===0?[[0,-hy,-hz],[0,hy,-hz],[0,hy,hz],[0,-hy,hz]]:axis===1?[[-hx,0,-hz],[hx,0,-hz],[hx,0,hz],[-hx,0,hz]]:[[-hx,-hy,0],[hx,-hy,0],[hx,hy,0],[-hx,hy,0]];
    const g=new THREE.BufferGeometry();
    g.setAttribute("position",new THREE.Float32BufferAttribute([p[0],p[1],p[2],p[0],p[2],p[3]].flat(),3)); return g;
  };
  const sliceUniforms={ u_data:{value:tex},u_size:{value:size},u_lo:mat.uniforms.u_lo,u_hi:mat.uniforms.u_hi,u_invert:mat.uniforms.u_invert,u_crop0:mat.uniforms.u_crop0,u_crop1:mat.uniforms.u_crop1,u_planeR:{value:new THREE.Matrix3()},u_cross:{value:clip.pos.clone()} };
  const sliceMat=new THREE.ShaderMaterial({glslVersion:THREE.GLSL3,uniforms:sliceUniforms,vertexShader:`out vec3 vP;uniform mat3 u_planeR;uniform vec3 u_cross;void main(){vP=u_planeR*position+u_cross;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`precision highp float;precision highp sampler3D;in vec3 vP;out vec4 outColor;uniform sampler3D u_data;uniform vec3 u_size,u_crop0,u_crop1;uniform float u_lo,u_hi;uniform int u_invert;void main(){vec3 q=vP/u_size+.5;if(any(lessThan(q,u_crop0))||any(greaterThan(q,u_crop1)))discard;float g=clamp((texture(u_data,q).r-u_lo)/max(u_hi-u_lo,1e-4),0.,1.);if(u_invert==1)g=1.-g;outColor=vec4(vec3(g),.72);}`,side:THREE.DoubleSide,transparent:true,depthTest:false,depthWrite:false});
  const filled=[0,1,2].map((axis,i)=>{const p=new THREE.Mesh(planeGeometry(axis),sliceMat);p.renderOrder=2;mesh.add(p);return p;});
  const syncRects = () => {
    const R=rotMatrix(), rm=new THREE.Matrix4().set(R[0],R[1],R[2],0,R[3],R[4],R[5],0,R[6],R[7],R[8],0,0,0,0,1), q=new THREE.Quaternion().setFromRotationMatrix(rm);
    sliceUniforms.u_planeR.value.set(R[0],R[1],R[2],R[3],R[4],R[5],R[6],R[7],R[8]);sliceUniforms.u_cross.value.copy(clip.pos);
    [...rects,...filled].forEach(p=>{p.position.copy(clip.pos);p.quaternion.copy(q);});
    rects.forEach(r => r.visible = sliceMode===1); filled.forEach(r=>r.visible=sliceMode===2);
  };
  syncRects();
  $("slices3d").onchange = e => { sliceMode=+e.target.value;syncRects();render(); };
  const short = n => ({ AXIAL:"AX", CORONAL:"COR", SAGITTAL:"SAG" })[n] || n;
  const cs = $("clip3d"); // x fixes YZ view's plane, y XZ's, z XY's
  cs.options[1].textContent = `Clip ${short(S.labels.YZ)}`;
  cs.options[2].textContent = `Clip ${short(S.labels.XZ)}`;
  cs.options[3].textContent = `Clip ${short(S.labels.XY)}`;

  const cropBase=new THREE.BoxGeometry(1,1,1),cropGeo=new THREE.EdgesGeometry(cropBase);cropBase.dispose();
  const cropBox=new THREE.LineSegments(cropGeo,new THREE.LineBasicMaterial({color:COLOR_3D,transparent:true,opacity:.55,depthTest:false}));
  cropBox.renderOrder=3;mesh.add(cropBox);
  const setCrop=(a,b)=>{
    const b0=mat.uniforms.u_bmin.value.set((a[0]-.5)*size.x,(a[1]-.5)*size.y,(a[2]-.5)*size.z);
    const b1=mat.uniforms.u_bmax.value.set((b[0]-.5)*size.x,(b[1]-.5)*size.y,(b[2]-.5)*size.z);
    mat.uniforms.u_crop0.value.set(...a);mat.uniforms.u_crop1.value.set(...b);
    cropBox.position.copy(b0).add(b1).multiplyScalar(.5);cropBox.scale.copy(b1).sub(b0);
    cropBox.visible=a.some(v=>v>.001)||b.some(v=>v<.999);render();
  };

  // Patient-axis gizmo (corner overlay): L/R · A/P · S/I letters colored like
  // the plane each axis pierces — orbits with the camera
  const gscene = new THREE.Scene();
  const gcam = new THREE.OrthographicCamera(-1.25, 1.25, 1.25, -1.25, 0.1, 10);
  const gz = [];
  for (const [dir, letter, wgt] of [
    [[1,0,0],"L",1], [[-1,0,0],"R",.5], [[0,1,0],"P",1],
    [[0,-1,0],"A",.5], [[0,0,1],"S",1], [[0,0,-1],"I",.5]
  ]){
    const v = toW(dir); // world IS patient space now — axes map directly
    const col = PLANE_COLOR[planeOf(dir)] || "#f0954e";
    const lg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), v.clone().multiplyScalar(.6)]);
    const lm = new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: .3 + .5*wgt });
    gscene.add(new THREE.Line(lg, lm));
    const lc = document.createElement("canvas"); lc.width = lc.height = 64;
    const c2 = lc.getContext("2d");
    c2.font = "bold 38px monospace"; c2.textAlign = "center"; c2.textBaseline = "middle";
    c2.globalAlpha = .45 + .55*wgt; c2.fillStyle = col; c2.fillText(letter, 32, 34);
    const gtx = new THREE.CanvasTexture(lc);
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: gtx, transparent: true, depthTest: false }));
    sp.position.copy(v.multiplyScalar(.87)); sp.scale.setScalar(.42);
    gscene.add(sp);
    gz.push(lg, lm, gtx, sp.material);
  }

  // Minimal orbit. Home azimuth follows the L/R display convention so the 3D view
  // agrees with the 2D coronal: neuro looks from POSTERIOR (patient-left appears on
  // the viewer's left, and the surgeon's approach for spine work), radiological from
  // ANTERIOR (patient-left on the viewer's right). Head-up in both.
  const HOME_PHI = Math.PI/2.6, HOME_R = 2.4;
  const homeTheta = neuro => neuro ? Math.PI*0.75 : Math.PI*0.25;
  const orbit = { theta: homeTheta(S.neuro), phi: HOME_PHI, r: HOME_R, target:new THREE.Vector3() };
  const goHome = neuro => { orbit.theta = homeTheta(neuro); orbit.phi = HOME_PHI; orbit.r = HOME_R;orbit.target.set(0,0,0);$("view3d").value="home";render(); };
  const setView=view=>{
    const views3={anterior:[0,Math.PI/2],posterior:[Math.PI,Math.PI/2],left:[Math.PI/2,Math.PI/2],right:[-Math.PI/2,Math.PI/2],superior:[0,.025],inferior:[0,Math.PI-.025]};
    if(view==="home")return goHome(S.neuro);const v=views3[view];if(!v)return;orbit.theta=v[0];orbit.phi=v[1];orbit.target.set(0,0,0);render();
  };
  const applyCam = () => {
    const { theta, phi, r } = orbit;
    cam.position.set(r*Math.sin(phi)*Math.sin(theta), r*Math.cos(phi), r*Math.sin(phi)*Math.cos(theta)).add(orbit.target);
    cam.lookAt(orbit.target); cam.updateMatrixWorld();
    const cl = mat.uniforms.u_cam.value;
    cl.copy(mesh.worldToLocal(cam.position.clone()));
    if (clip.axis >= 0){
      const key=["YZ","XZ","XY"][clip.axis], n=obBasis(key,rotMatrix()).n;
      mat.uniforms.u_clipN.value.set(...n);mat.uniforms.u_clipSign.value=Math.sign(mat.uniforms.u_clipN.value.dot(cl.clone().sub(clip.pos)))||1;
    } mat.uniforms.u_clipOn.value=clip.axis>=0?1:0;
  };
  let drag = null;
  const ptrs = new Map();            // active pointers for two-finger pinch
  let pinch = null;                  // {d, r}: finger distance + orbit radius at pinch start
  const events=new AbortController(), opts={signal:events.signal};
  let refineTimer=0;
  const quality=(interactive=false)=>{
    mat.uniforms.u_steps.value=interactive?interactiveSteps:highSteps;
    volumeStatus(interactive?`interactive · ${interactiveSteps} samples`:(ds>1?`proxy ${tx}×${ty}×${tz} · ${highSteps} samples`:`full-res half-float · ${highSteps} samples`),interactive?"interactive":"ready");
    render();clearTimeout(refineTimer);if(interactive)refineTimer=setTimeout(()=>quality(false),140);
  };
  canvas.addEventListener("contextmenu",e=>e.preventDefault(),opts);
  canvas.addEventListener("pointerdown", e => {
    canvas.setPointerCapture(e.pointerId);
    ptrs.set(e.pointerId, { x:e.clientX, y:e.clientY });
    if (ptrs.size === 2){            // second finger → pinch-zoom, suspend orbit
      const [a,b] = [...ptrs.values()];
      pinch = { d:Math.hypot(a.x-b.x, a.y-b.y), r:orbit.r }; drag = null; return;
    }
    drag = { x:e.clientX, y:e.clientY, mode:e.shiftKey||e.button===1||e.button===2?"pan":"orbit" }; quality(true);
  },opts);
  canvas.addEventListener("pointermove", e => {
    if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x:e.clientX, y:e.clientY });
    if (pinch){                      // fingers apart → smaller radius (closer)
      const [a,b] = [...ptrs.values()];
      if (!a || !b) return;
      const d = Math.hypot(a.x-b.x, a.y-b.y);
      orbit.r = Math.min(6, Math.max(0.8, pinch.r * pinch.d/(d||1))); quality(true); return;
    }
    if (!drag || !e.buttons) return;
    const dx=e.clientX-drag.x,dy=e.clientY-drag.y;
    if(drag.mode==="pan"){
      const me=cam.matrix.elements,right=new THREE.Vector3(me[0],me[1],me[2]),up=new THREE.Vector3(me[4],me[5],me[6]),s=orbit.r*.0015;
      orbit.target.addScaledVector(right,-dx*s).addScaledVector(up,dy*s);
    }else{orbit.theta-=dx*.008;orbit.phi=Math.min(Math.PI-.05,Math.max(.05,orbit.phi-dy*.008));$("view3d").value="home";}
    drag = { x:e.clientX, y:e.clientY,mode:drag.mode }; quality(true);
  },opts);
  const end3d = e => {
    ptrs.delete(e.pointerId);
    if (ptrs.size < 2) pinch = null;
    if (ptrs.size === 0){ drag = null; quality(false); }
  };
  canvas.addEventListener("pointerup", end3d,opts);canvas.addEventListener("pointercancel", end3d,opts);
  canvas.addEventListener("wheel", e => { e.preventDefault();orbit.r=Math.min(6,Math.max(.8,orbit.r*(1+Math.sign(e.deltaY)*.08)));quality(true); }, { passive:false,signal:events.signal });
  canvas.addEventListener("dblclick", () => goHome(S.neuro),opts);
  canvas.addEventListener("keydown",e=>{if(e.key==="+"||e.key==="="){orbit.r=Math.max(.8,orbit.r*.9);render();}else if(e.key==="-"){orbit.r=Math.min(6,orbit.r*1.1);render();}else if(e.key.startsWith("Arrow")){e.preventDefault();orbit.theta+=(e.key==="ArrowLeft"?-.08:e.key==="ArrowRight"?.08:0);orbit.phi=Math.min(Math.PI-.05,Math.max(.05,orbit.phi+(e.key==="ArrowUp"?-.08:e.key==="ArrowDown"?.08:0)));render();}},opts);
  $("mode3d").onchange = e => { mat.uniforms.u_mode.value = +e.target.value; quality(true); };
  $("view3d").onchange=e=>setView(e.target.value);
  $("clip3d").onchange = e => { clip.axis = +e.target.value; render(); };
  $("density3d").oninput = e => { mat.uniforms.u_density.value = Math.pow(4, e.target.value*2-1); quality(true); };

  let vw = 2, vh = 2;
  const resize = () => {
    const cell = canvas.parentElement, w = cell.clientWidth, h = cell.clientHeight;
    if (!w || !h) return;
    vw = w; vh = h;
    renderer.setSize(w, h, false);
    cam.aspect = w/h; cam.updateProjectionMatrix(); render();
  };
  renderer.autoClear = false;
  const render = () => {
    if(lost)return;
    applyCam();
    renderer.setViewport(0, 0, vw, vh);
    renderer.clear();
    renderer.render(scene, cam);
    const gs = Math.min(92, vw*.3, vh*.3);
    if (gs > 44){
      renderer.clearDepth();
      gcam.position.copy(cam.position).setLength(3);
      gcam.lookAt(0, 0, 0);
      renderer.setViewport(4, 4, gs, gs);
      renderer.render(gscene, gcam);
      renderer.setViewport(0, 0, vw, vh);
    }
  };
  const ro = new ResizeObserver(resize);
  ro.observe(canvas.parentElement);

  R3 = {
    setWindow(loN, hiN){ mat.uniforms.u_lo.value = loN; mat.uniforms.u_hi.value = hiN; render(); },
    setInvert(inv){ mat.uniforms.u_invert.value = inv ? 1 : 0; render(); },
    setCmap(v){ mat.uniforms.u_cmap.value = v; render(); },
    setTransfer(data){ tfTex.image.data.set(data);tfTex.needsUpdate=true;quality(true); },
    setOpacity(v){mat.uniforms.u_opacity.value=v;quality(true);},
    setCrop,
    setHome(neuro){ goHome(neuro); },
    syncCrosshair(){ setCross(); syncRects(); if (clip.axis >= 0 || sliceMode) render(); },
    resize,
    prepareSnapshot(){quality(false);render();},
    diagnostics(){return {texture:[tx,ty,tz],source:[nx,ny,nz],downsample:ds,max3D,budgetMB,highSteps,interactiveSteps,lost,glError:gl.getError(),programs:renderer.info.programs.map(p=>({runnable:p.diagnostics?.runnable,log:p.diagnostics?.fragmentShader?.log||p.diagnostics?.programLog||""})),cmapTexture:Array.from(cmapTex.image.data)};},
    dispose(){
      clearTimeout(refineTimer);events.abort();
      canvas.removeEventListener("webglcontextlost", onContextLoss);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      ro.disconnect(); // else every past series' observer keeps resizing/rendering a disposed renderer
      rects.forEach(r => { r.geometry.dispose(); r.material.dispose(); });
      filled.forEach(r=>r.geometry.dispose());sliceMat.dispose();cropGeo.dispose();cropBox.material.dispose();
      gz.forEach(r => r.dispose());
      tex.dispose();tfTex.dispose();cmapTex.dispose(); mat.dispose(); mesh.geometry.dispose(); renderer.dispose();
    }
  };
  const cr=cropRange();setCrop(cr.map(x=>x[0]),cr.map(x=>x[1]));
  applyTransfer($("tf3d").value); sync3DWindow(); resize();setView($("view3d").value);quality(false);
}
function no3D(canvas){
  volumeStatus("WebGL2 unavailable · 2D MPR remains active", "error");
  let ctx = canvas.getContext("2d");
  if (!ctx){ // the canvas already holds a WebGL(1) context — swap in a fresh one for 2D text
    const fresh = canvas.cloneNode(false);
    canvas.replaceWith(fresh);
    canvas = fresh;
    ctx = canvas.getContext("2d");
  }
  canvas.width = 400; canvas.height = 100;
  ctx.fillStyle = "#8f887c"; ctx.font = "12px monospace";
  ctx.fillText("WebGL2 unavailable — 3D view disabled. 2D MPR still works.", 12, 50);
}
function sync3DWindow(){
  if (!R3) return;
  const range = (S.maxV-S.minV)*S.slope || 1;
  const base = S.minV*S.slope + S.intercept;
  const { lo } = voiRamp(S.wc, S.ww), hi = lo + Math.max(S.ww-1, 1e-6); // DICOM linear VOI ramp endpoints (windowing.js)
  R3.setWindow((lo - base)/range, (hi - base)/range);
}
