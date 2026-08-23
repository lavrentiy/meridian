"use strict";
/* ============================================================
   Windowing
   ============================================================ */
function autoWindowOf(V){
  // percentile window from a coarse subsample
  const { vol } = V, step = Math.max(1, (vol.length/200000)|0);
  const sample = [];
  for (let i=0;i<vol.length;i+=step) sample.push(vol[i]);
  sample.sort((a,b)=>a-b);
  const lo = sample[(sample.length*0.02)|0], hi = sample[(sample.length*0.99)|0];
  const v = x => x*V.slope + V.intercept;
  return { wc: (v(lo)+v(hi))/2, ww: Math.max(1, v(hi)-v(lo)) };
}
const autoWindow = () => Object.assign(S, autoWindowOf(S));
// DICOM PS3.3 C.11.2.1.2 linear VOI LUT: y = ((x-(wc-0.5))/(ww-1)+0.5)*255, clamped.
// Equivalent ramp form: y = (x-lo)*inv with lo the ramp's zero point and inv the slope.
// ww=1 degenerates to a step at wc-0.5; the 1e-6 floor keeps inv finite (clamp handles the rest).
function voiRamp(wc, ww){
  return { lo: wc - 0.5 - (ww-1)/2, inv: 255/Math.max(ww-1, 1e-6) };
}
const CT_WINDOWS = [
  ["ct:brain", "CT · Brain", 40, 80],
  ["ct:stroke", "CT · Stroke", 32, 8],
  ["ct:subdural", "CT · Subdural", 75, 215],
  ["ct:abdomen", "CT · Abdomen", 50, 400],
  ["ct:lung", "CT · Lung", -600, 1500],
  ["ct:bone", "CT · Bone", 300, 2000]
];
function configureWindowPresets(modality){
  const sel = $("preset"), opts = [{ value:"auto", label:"Auto window" }];
  S.storedWindows.forEach((w, i) => opts.push({
    value:`dicom:${i}`,
    label:`DICOM · ${w.name || (S.storedWindows.length > 1 ? `VOI ${i+1}` : "Stored")}`
  }));
  if (modality === "CT") for (const [value,label] of CT_WINDOWS) opts.push({ value,label });
  opts.push({ value:"narrow", label:"Narrow (soft detail)" }, { value:"wide", label:"Wide (full range)" }, { value:"custom", label:"Custom" });
  sel.innerHTML = opts.map(o => `<option value="${o.value}">${appEsc(o.label)}</option>`).join("");
  sel.value = "auto";
}
function markWindowCustom(){ if ($("preset").value !== "custom") $("preset").value = "custom"; }
$("preset").onchange = e => {
  const v = x => x*S.slope + S.intercept;
  const key = e.target.value;
  if (key === "auto") autoWindow();
  else if (key.startsWith("dicom:")){
    const w = S.storedWindows[+key.split(":")[1]];
    if (w){ S.wc = w.wc; S.ww = w.ww; } else autoWindow();
  } else if (key.startsWith("ct:")){
    const w = CT_WINDOWS.find(x => x[0] === key);
    if (w){ S.wc = w[2]; S.ww = w[3]; }
  } else switch(key){
    case "narrow": S.ww = Math.max(1,(v(S.maxV)-v(S.minV))*0.25); S.wc = (v(S.minV)+v(S.maxV))/2; break;
    case "wide": S.ww = Math.max(1, v(S.maxV)-v(S.minV)); S.wc = (v(S.minV)+v(S.maxV))/2; break;
    case "custom": return;
  }
  drawAll(); sync3DWindow();
};
