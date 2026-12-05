"use strict";
/* ============================================================
   Windowing
   ============================================================ */
// Pixel Padding Value (0028,0120) with an optional Pixel Padding Range Limit
// (0028,0121). PS3.3 C.7.5.1.1.2 lets the two tags arrive in either order, so
// normalize them into an inclusive [lo,hi] band; without a limit the padding is
// the single value. Both are already in the volume's stored (pre-rescale)
// domain, which is what the samples below are compared against.
function paddingRangeOf(V){
  const p = V.padValue;
  if (!Number.isFinite(p)) return null;
  const l = V.padLimit;
  return Number.isFinite(l) ? { lo:Math.min(p,l), hi:Math.max(p,l) } : { lo:p, hi:p };
}
// Percentile window from a coarse subsample (math review B1).
// Padding voxels are dropped first: the padding constant sits far below tissue
// and would otherwise own the low tail, dragging the window wide enough to open
// a perfectly good study washed out. Percentiles are symmetric 0.5/99.5 — the
// old 2/99 pair clipped six times more dark tissue than bright.
// The sort is kept over an O(n) histogram deliberately: the sample is capped at
// 200k, where it costs ~60 ms once per series load on the largest volume the
// 900 MB decode guard admits, and it stays exact for any numeric input without
// assuming voxels are integers within a bounded range.
function autoWindowOf(V){
  const { vol } = V, step = Math.max(1, (vol.length/200000)|0);
  const pad = paddingRangeOf(V);
  const sample = [];
  for (let i=0;i<vol.length;i+=step) sample.push(vol[i]);
  // An all-padding sample (or padding tags covering the whole value range) would
  // leave nothing to take percentiles of: fall back to the raw sample rather
  // than window on NaN.
  const kept = pad ? sample.filter(x => x < pad.lo || x > pad.hi) : sample;
  const s = kept.length ? kept : sample;
  const v = x => x*V.slope + V.intercept;
  if (!s.length) return { wc: v(0), ww: 1 };
  s.sort((a,b)=>a-b);
  // A constant-valued volume gives lo === hi: ww floors at 1 and wc stays finite.
  const lo = v(s[(s.length*0.005)|0]), hi = v(s[(s.length*0.995)|0]);
  return { wc: (lo+hi)/2, ww: Math.max(1, hi-lo) };
}
/* Rescaled value for display. Integer rescales (all medical CT/MR) keep the
   whole-number readout they always had; a fractional slope — float data from
   the TIFF/raw importer, calibrated industrial units — keeps 5 significant
   digits instead of rounding 0.0–1.0 data to 0 or 1. */
const fmtValue = v => Number.isInteger(S.slope) && Number.isInteger(S.intercept) ? Math.round(v) : +v.toPrecision(5);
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
function configureWindowPresets(hounsfield){
  const sel = $("preset"), opts = [{ value:"auto", label:"Auto window" }];
  S.storedWindows.forEach((w, i) => opts.push({
    value:`dicom:${i}`,
    label:`DICOM · ${w.name || (S.storedWindows.length > 1 ? `VOI ${i+1}` : "Stored")}`
  }));
  if (hounsfield) for (const [value,label] of CT_WINDOWS) opts.push({ value,label });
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
