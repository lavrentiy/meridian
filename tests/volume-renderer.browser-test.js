"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launch, delay } = require("./harness.js");

const fixture = fs.mkdtempSync(path.join(os.tmpdir(), "meridian-dicom-"));

function even(value, pad = " "){
  const bytes = Buffer.from(String(value), "ascii");
  return bytes.length % 2 ? Buffer.concat([bytes, Buffer.from(pad)]) : bytes;
}

function explicit(tag, vr, value){
  const bytes = Buffer.isBuffer(value) ? value : even(value, vr === "UI" ? "\0" : " ");
  const head = Buffer.alloc(["OB", "OD", "OF", "OL", "OW", "SQ", "UC", "UN", "UR", "UT"].includes(vr) ? 12 : 8);
  head.writeUInt16LE(tag >>> 16, 0); head.writeUInt16LE(tag & 0xffff, 2); head.write(vr, 4, 2, "ascii");
  if (head.length === 12) head.writeUInt32LE(bytes.length, 8); else head.writeUInt16LE(bytes.length, 6);
  return Buffer.concat([head, bytes]);
}

function us(tag, value){
  const bytes = Buffer.alloc(2); bytes.writeUInt16LE(value); return explicit(tag, "US", bytes);
}

function ss(tag, value){
  const bytes = Buffer.alloc(2); bytes.writeInt16LE(value); return explicit(tag, "SS", bytes);
}

function writeFixtureSeries(){
  const uid = "1.2.826.0.1.3680043.10.5432.20260723.1";
  const metaBody = Buffer.concat([
    explicit(0x00020001, "OB", Buffer.from([0, 1])),
    explicit(0x00020002, "UI", "1.2.840.10008.5.1.4.1.1.2"),
    explicit(0x00020003, "UI", `${uid}.1`),
    explicit(0x00020010, "UI", "1.2.840.10008.1.2.1"),
    explicit(0x00020012, "UI", "1.2.826.0.1.3680043.10.5432")
  ]);
  const meta = Buffer.concat([us(0x00020000, metaBody.length), metaBody]);
  const files = [];
  for (let z = 0; z < 8; z++){
    const pixels = Buffer.alloc(32 * 32 * 2);
    for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
      const r = Math.hypot(x - 15.5, y - 15.5, z - 3.5);
      pixels.writeInt16LE(r < 7 ? 700 : r < 12 ? 50 : -900, 2 * (x + 32 * y));
    }
    const dataset = Buffer.concat([
      explicit(0x00080016, "UI", "1.2.840.10008.5.1.4.1.1.2"),
      explicit(0x00080018, "UI", `${uid}.${z + 1}`),
      explicit(0x00080060, "CS", "CT"),
      explicit(0x0008103e, "LO", "Meridian synthetic CT"),
      explicit(0x00100010, "PN", "Test^Patient"),
      explicit(0x0020000d, "UI", `${uid}.study`),
      explicit(0x0020000e, "UI", uid),
      explicit(0x00200011, "IS", "1"),
      explicit(0x00200013, "IS", String(z + 1)),
      explicit(0x00200032, "DS", `0\\0\\${z * 1.5}`),
      explicit(0x00200037, "DS", "1\\0\\0\\0\\1\\0"),
      us(0x00280002, 1), explicit(0x00280004, "CS", "MONOCHROME2"),
      us(0x00280010, 32), us(0x00280011, 32), explicit(0x00280030, "DS", "0.8\\0.8"),
      us(0x00280100, 16), us(0x00280101, 16), us(0x00280102, 15), us(0x00280103, 1),
      // Pixel Padding Value, VR SS because Pixel Representation is signed. -900 is
      // the fixture's "outside the reconstruction circle" constant, so the imported
      // volume exercises the real decode-side padding read end to end.
      ss(0x00280120, -900),
      explicit(0x00281052, "DS", "0"), explicit(0x00281053, "DS", "1"),
      explicit(0x7fe00010, "OW", pixels)
    ]);
    const file = path.join(fixture, `slice-${String(z + 1).padStart(2, "0")}.dcm`);
    fs.writeFileSync(file, Buffer.concat([Buffer.alloc(128), Buffer.from("DICM"), meta, dataset]));
    files.push(file);
  }
  return files;
}

const fixtureFiles = writeFixtureSeries();
let session = null;

async function main(){
  session = await launch();
  const { evaluate, setFiles } = session;

  // The fixture is generated per run and contains no patient data.
  await setFiles("#fFiles", fixtureFiles);
  const imported = await evaluate(`new Promise(resolve => {
    const started = performance.now();
    const poll = () => {
      if (S.vol && S.nx === 32 && S.ny === 32 && S.nz === 8) return resolve({
        loaded:true, page:APP.page, grid:!$("grid").hidden, rail:!$("rail").hidden,
        series:S.seriesList.length, status:$("status").textContent, renderer:!!R3,
        padValue:S.padValue, padLimit:S.padLimit, wc:S.wc, ww:S.ww
      });
      if (performance.now() - started > 5000) return resolve({loaded:false,status:$("status").textContent});
      setTimeout(poll, 50);
    };
    poll();
  })`, true);
  assert.equal(imported.loaded, true, `generated DICOM series should import: ${imported.status}`);
  assert.equal(imported.page, "viewer");
  assert.equal(imported.grid, true);
  assert.equal(imported.rail, true);
  assert.equal(imported.series, 1);
  assert.equal(imported.renderer, true, "imported series should initialize the real 3D renderer");
  // Decode-side padding read (math review B1): the SS-encoded Pixel Padding Value
  // reaches the volume, and the auto window it produces sits entirely inside the
  // fixture's tissue values (50..700) instead of reaching down to the -900 padding.
  assert.equal(imported.padValue, -900, "signed Pixel Padding Value should be decoded into the volume");
  assert.equal(imported.padLimit, null, "a series without Pixel Padding Range Limit should report none");
  assert(imported.wc - imported.ww/2 >= 50 && imported.wc + imported.ww/2 <= 700,
    `auto window should exclude padded background on a real import (got wc=${imported.wc} ww=${imported.ww})`);

  const preflight = await evaluate(`(() => {
    const normal = studyMemoryPreflight(new Map([["fixture", S.seriesList[0].slices]]), 0, 4);
    const hugeSlice = { ds:{ uint16: tag => tag === "x00280011" || tag === "x00280010" ? 4096 : tag === "x00280002" ? 1 : 0 } };
    const huge = studyMemoryPreflight(new Map([["huge", Array.from({length:128}, () => hugeSlice)]]), 0, 4);
    return { normalSafe:normal.safe, normalDecoded:normal.decodedBytes, hugeSafe:huge.safe, hugeTotal:huge.totalBytes, limit:huge.limitBytes };
  })()`);
  assert.equal(preflight.normalSafe, true, "small imported CT should pass whole-study preflight");
  assert.equal(preflight.normalDecoded, 32 * 32 * 8 * 2);
  assert.equal(preflight.hugeSafe, false, "oversized whole-study estimate should be rejected before decode");
  assert(preflight.hugeTotal > preflight.limit, "unsafe estimate should explain a real limit breach");

  const cancellation = await evaluate(`(async () => {
    const beforeVolume = S.vol, beforeSeries = S.seriesList, beforeIndex = S.curIdx;
    const slowFile = {
      name:"delayed.dcm",
      size:1,
      arrayBuffer:() => new Promise(resolve => setTimeout(() => resolve(new ArrayBuffer(0)), 120))
    };
    const pendingImport = loadFiles([slowFile]);
    const cancelWasVisible = !$("cancelLoad").hidden;
    setTimeout(() => $("cancelLoad").click(), 20);
    await pendingImport;

    const controller = new AbortController();
    const source = S.seriesList[0].slices[0];
    const repeated = Array.from({length:32}, (_, i) => ({...source, frame:0, nframes:1, name:\`cancel-\${i}.dcm\`}));
    setTimeout(() => controller.abort(), 0);
    let decodeCancelled = false;
    try { await decodeVolume(repeated, S.seriesList[0].ts, {signal:controller.signal}); }
    catch (error) { decodeCancelled = error.name === "AbortError"; }
    return {
      cancelWasVisible,
      decodeCancelled,
      sameVolume:S.vol === beforeVolume,
      sameSeries:S.seriesList === beforeSeries,
      sameIndex:S.curIdx === beforeIndex,
      idle:activeLoadJob === null,
      overlayHidden:$("drop").classList.contains("hide")
    };
  })()`, true);
  assert.equal(cancellation.cancelWasVisible, true, "active imports should expose a cancel action");
  assert.equal(cancellation.decodeCancelled, true, "series decode should observe cancellation between frames");
  assert.equal(cancellation.sameVolume, true, "cancelled import should preserve the active volume");
  assert.equal(cancellation.sameSeries, true, "cancelled import should preserve the active study inventory");
  assert.equal(cancellation.sameIndex, true, "cancelled import should preserve the active series");
  assert.equal(cancellation.idle, true, "cancelled import should release its load job");
  assert.equal(cancellation.overlayHidden, true, "cancelling over an active study should return to it");

  const baseline = await evaluate(`(() => {
    const n = 40, vol = new Int16Array(n*n*n);
    for (let z=0; z<n; z++) for (let y=0; y<n; y++) for (let x=0; x<n; x++){
      const dx=x-(n-1)/2, dy=y-(n-1)/2, dz=z-(n-1)/2;
      const r=Math.hypot(dx,dy,dz);
      vol[x+n*(y+n*z)] = r < 8 ? 1200 : r < 14 ? 80 : -1000;
    }
    Object.assign(S, {
      vol, nx:n, ny:n, nz:n, sx:0.8, sy:0.8, sz:1.25,
      slope:1, intercept:0, minV:-1000, maxV:1200, wc:250, ww:2200,
      ix:20, iy:20, iz:20, rowD:[1,0,0], colD:[0,1,0], nrm:[0,0,1],
      labels:{XY:"AXIAL",XZ:"CORONAL",YZ:"SAGITTAL"},
      seriesList:[{modality:"CT", slices:[]}], curIdx:0
    });
    $("viewerBlank").hidden=true; $("grid").hidden=false; $("rail").hidden=false;
    navigate("viewer", false); initViews();
    return { renderer:!!R3, width:$("v3d").width, height:$("v3d").height,diagnostics:R3?.diagnostics() };
  })()`);
  assert.equal(baseline.renderer, true, "synthetic volume should create the real 3D renderer");
  assert(baseline.width > 1 && baseline.height > 1, "3D canvas should be laid out and rendered");
  assert.equal(baseline.diagnostics.glError,0,JSON.stringify(baseline.diagnostics));
  const crosshair = await evaluate(`new Promise(resolve => {
    setLayout("mpr");
    drawAll();
    requestAnimationFrame(() => {
      const svg = views.XY.crossSvg;
      const radiusBefore = svg.querySelectorAll("circle")[1]?.getAttribute("r");
      const colors = [...svg.querySelectorAll("line")]
        .map(line => line.getAttribute("stroke"))
        .filter(color => color && !color.startsWith("rgba"));
      vpZoomTo(views.XY.c, views.XY, .5, .5, 4);
      views.XY.panX=.08;views.XY.panY=-.06;vpApply(views.XY.c,views.XY);
      requestAnimationFrame(() => {
        const local=crossScreenPoint(views.XY,views.XY.crossOverlay.center);
        const sr=svg.getBoundingClientRect();
        const source=clientToSourcePoint(views.XY,sr.left+local[0],sr.top+local[1],false);
        const cr=imageContentRect(views.XY.c);
        resolve({
          logicalLines:+svg.dataset.lines,
          marker:svg.dataset.marker,
          radiusBefore,
          radiusAfter:svg.querySelectorAll("circle")[1]?.getAttribute("r"),
          colors:[...new Set(colors)],
          pointerError:Math.hypot(source[0]-views.XY.crossOverlay.center[0],source[1]-views.XY.crossOverlay.center[1]),
          physicalAspectError:Math.abs(cr.width-cr.height*(+views.XY.c.dataset.mmw/+views.XY.c.dataset.mmh))
        });
      });
    });
  })`, true);
  assert.equal(crosshair.logicalLines, 2, "each MPR view should show both linked planes");
  assert.equal(crosshair.marker, "true", "MPR crosshair should expose a screen-space centre marker");
  assert.equal(crosshair.radiusBefore, crosshair.radiusAfter, "crosshair marker should not scale with image zoom");
  assert(crosshair.pointerError < 1e-6,"pointer and overlay mappings should agree after zoom, pan, and display mirroring");
  assert(crosshair.physicalAspectError < 1,
    "the rendered content rectangle should preserve physical display aspect");
  assert(crosshair.colors.includes("#ffd75f"), "axial view should show the sagittal reference line");
  assert(crosshair.colors.includes("#5fe884"), "axial view should show the coronal reference line");

  const geometryMatrix = await evaluate(`(() => {
    const wide=containRect({left:0,top:0,width:100,height:100},2);
    const tall=containRect({left:0,top:0,width:200,height:100},.5);
    const source=[73.25,21.5], rect={left:11,top:23,width:160,height:80};
    const screen=sourcePointInRect(source,100,50,rect,true);
    const roundTrip=rectPointToSource(screen[0],screen[1],100,50,rect,true);

    const current={origin:[0,0,0],row:[1,0,0],column:[0,1,0],normal:[0,0,1],rowSpacing:1,columnSpacing:1};
    const offset=planeIntersectionOnImage(current,{
      origin:[0,20,7],row:[1,0,0],column:[0,0,1],normal:[0,1,0],rowSpacing:1,columnSpacing:1
    },100,80);
    const angle=25*Math.PI/180, obliqueNormal=[Math.sin(angle),Math.cos(angle),0];
    const obliqueOrigin=[25,15,4];
    const oblique=planeIntersectionOnImage(current,{
      origin:obliqueOrigin,row:[Math.cos(angle),-Math.sin(angle),0],column:[0,0,1],
      normal:obliqueNormal,rowSpacing:1,columnSpacing:1
    },100,80);
    const residual=p => {
      const world=[p[0]-.5,p[1]-.5,0];
      return Math.abs(v3dot(obliqueNormal,v3sub(world,obliqueOrigin)));
    };
    const nearParallel=planeIntersectionOnImage(current,{
      origin:[0,0,2],row:[1,0,0],column:[0,1,0],normal:[0,Math.sin(Math.PI/360),Math.cos(Math.PI/360)],
      rowSpacing:1,columnSpacing:1
    },100,80);
    const multi={
      nx:64,ny:64,nz:2,sx:1,sy:1,sz:10,origin:[0,0,0],rowD:[1,0,0],colD:[0,0,1],nrm:[0,1,0],
      sliceOrigin:[[0,10,0],[0,30,0]],sliceRowD:[[1,0,0],[1,0,0]],sliceColD:[[0,0,1],[0,0,1]],
      sliceNrm:[[0,1,0],[0,1,0]]
    };
    const perSlice0=planeIntersectionOnImage(current,acquiredSlicePlane(multi,0),64,64);
    const perSlice1=planeIntersectionOnImage(current,acquiredSlicePlane(multi,1),64,64);
    const snapshotRect=transformedContentRect(
      {left:0,top:25,width:100,height:50},
      {left:0,top:25,width:100,height:50},
      {zoom:4,panX:.1,panY:-.05}
    );
    return {
      wide,tall,roundTrip,
      wideBounds:[
        sourcePointInRect([0,0],200,100,wide,false),
        sourcePointInRect([200,100],200,100,wide,false)
      ],
      offset,obliqueResiduals:[residual(oblique.from),residual(oblique.to)],
      nearParallel,
      perSliceY:[perSlice0.from[1],perSlice1.from[1]],
      snapshotRect
    };
  })()`);
  assert.deepEqual(geometryMatrix.wide, {left:0,top:25,width:100,height:50}, "wide images should letterbox vertically in square cells");
  assert.deepEqual(geometryMatrix.tall, {left:75,top:0,width:50,height:100}, "tall images should letterbox horizontally in wide cells");
  assert(Math.abs(geometryMatrix.roundTrip[0]-73.25)<1e-9 && Math.abs(geometryMatrix.roundTrip[1]-21.5)<1e-9,
    "mirrored source/screen mappings should round-trip exactly once");
  assert.deepEqual(geometryMatrix.wideBounds, [[0,25],[100,75]], "reference endpoints should stop at contained image bounds");
  assert(Math.abs(geometryMatrix.offset.from[1]-20.5)<1e-9 && Math.abs(geometryMatrix.offset.to[1]-20.5)<1e-9,
    "offset acquired localizer should use the selected plane origin");
  assert(geometryMatrix.obliqueResiduals.every(value => value < 1e-8),
    "oblique localizer endpoints should satisfy the analytical plane equation");
  assert.equal(geometryMatrix.nearParallel,null,"near-parallel planes should be intentionally suppressed");
  assert.deepEqual(geometryMatrix.perSliceY,[10.5,30.5],"multi-slab localizers should use each slice's actual origin");
  assert.deepEqual(geometryMatrix.snapshotRect,{left:-140,top:-52.5,width:400,height:200},
    "snapshot image and reference geometry should reproduce live zoom and pan");

  const scaleModes = await evaluate(`(() => {
    const canvases=[views.XY.c,views.XZ.c,views.YZ.c];
    S.trueScale=false;applyScale();
    const contained=canvases.map(cv => {
      const r=cv.getBoundingClientRect();
      return Math.abs(r.width-r.height*(+cv.dataset.mmw/+cv.dataset.mmh));
    });
    S.trueScale=true;applyScale();
    const scales=canvases.map(cv => parseFloat(getComputedStyle(cv).width)/+cv.dataset.mmw);
    const trueScaleAspects=canvases.map(cv => {
      const r=cv.getBoundingClientRect();
      return Math.abs(r.width-r.height*(+cv.dataset.mmw/+cv.dataset.mmh));
    });
    S.trueScale=false;applyScale();
    return {contained,trueScaleAspects,scaleSpread:Math.max(...scales)-Math.min(...scales)};
  })()`);
  assert(scaleModes.contained.every(error => error <= 1),
    `auto-scale images should retain their physical display aspect: ${JSON.stringify(scaleModes)}`);
  assert(scaleModes.trueScaleAspects.every(error => error <= 1),
    `physical-scale images should retain their physical display aspect: ${JSON.stringify(scaleModes)}`);
  assert(scaleModes.scaleSpread < .02,
    `physical-scale mode should use one common CSS-pixel-per-mm scale: ${JSON.stringify(scaleModes)}`);

  const retainedOverlay = await evaluate(`new Promise(resolve => requestAnimationFrame(() => {
    const v=views.XY, node=v.crossNodes.groups[0].segments[0], before=+v.crossSvg.dataset.renderCount;
    for(let i=0;i<12;i++) scheduleCrossOverlay(v);
    requestAnimationFrame(() => resolve({
      sameNode:node===v.crossNodes.groups[0].segments[0],
      renders:+v.crossSvg.dataset.renderCount-before,
      lineWidth:v.crossNodes.groups[0].segments[1].getAttribute("stroke-width"),
      markerRadius:v.crossNodes.marker[1].getAttribute("r")
    }));
  }))`, true);
  assert.equal(retainedOverlay.sameNode,true,"crosshair redraw should retain SVG node identities");
  assert.equal(retainedOverlay.renders,1,"repeated overlay invalidations should coalesce to one animation-frame render");
  assert.equal(+retainedOverlay.lineWidth,1.35,"live overlay should use the centralized visible line weight");
  assert.equal(+retainedOverlay.markerRadius,3.25,"live overlay should use the centralized marker radius");

  const snapshotStyle = await evaluate(`(() => {
    const arcs=[],widths=[];
    const ctx={
      save(){},restore(){},beginPath(){},moveTo(){},lineTo(){},fill(){},
      stroke(){widths.push(this.lineWidth)},arc(x,y,r){arcs.push(r)}
    };
    drawSnapshotCross(ctx,{
      el:{width:100,height:50},mir:false,
      crossState:{crossOverlay:{center:[50,25],marker:true,lines:[{from:[0,25],to:[100,25],color:"#fff"}]}}
    },0,0,200,100);
    return {arcs,widths,style:CROSS_STYLE};
  })()`);
  assert.deepEqual(snapshotStyle.arcs,[4.6,3.25,.9],"snapshot marker dimensions should match the live style contract");
  assert(snapshotStyle.widths.includes(3.5) && snapshotStyle.widths.includes(1.35),
    "snapshot line weights should match the live style contract");

  const proxyFactor=await evaluate("volumeProxyFactor(512,512,1000,2048,64*1048576)");
  assert.equal(proxyFactor,2,"large CT should receive a bounded rendering proxy");

  const imageLength = await evaluate('$("v3d").toDataURL("image/png").length');
  assert(imageLength > 1000, "rendered 3D canvas should contain image data");

  const controls = await evaluate(`(() => {
    $("tf3d").value="mixed";applyTransfer("mixed");
    $("slices3d").value="2";$("slices3d").dispatchEvent(new Event("change"));
    $("mode3d").value="1";$("mode3d").dispatchEvent(new Event("change"));
    $("view3d").value="anterior";$("view3d").dispatchEvent(new Event("change"));
    $("cropX0").value=.1;applyCrop($("cropX0"));
    S.rotK="XY";S.rotAng=.28;obInit();R3.syncCrosshair();
    toggleVolumeMax(true);const maximized=$("v3d").parentElement.classList.contains("volume-max");toggleVolumeMax(false);
    return {diagnostics:R3.diagnostics(),sliceMode:$("slices3d").value,transfer:$("tf3d").value,maximized,oblique:S.rotK};
  })()`);
  assert.equal(controls.diagnostics.downsample, 1, "small synthetic volume should retain full resolution");
  assert.deepEqual(controls.diagnostics.texture, [40,40,40]);
  assert.equal(controls.diagnostics.glError, 0, JSON.stringify(controls.diagnostics.programs));
  assert.equal(controls.sliceMode, "2");
  assert.equal(controls.transfer, "mixed");
  assert.equal(controls.maximized, true);
  assert.equal(controls.oblique, "XY");

  const reinitialized = await evaluate(`(() => { const before=R3;try{init3D();return {ok:!!R3&&R3!==before};}catch(error){return {ok:false,error:error.stack||String(error)}} })()`);
  assert.equal(reinitialized.ok, true, reinitialized.error || "renderer should reinitialize cleanly");

  const recovered = await evaluate(`new Promise(resolve => {
    const before=R3, gl=$("v3d").getContext("webgl2"), ext=gl&&gl.getExtension("WEBGL_lose_context");
    if(!ext)return resolve({supported:false,recovered:false});
    $("v3d").addEventListener("webglcontextlost",()=>setTimeout(()=>ext.restoreContext(),120),{once:true});
    ext.loseContext();
    const started=performance.now(), poll=()=>{
      if(R3&&R3!==before)return resolve({supported:true,recovered:true,status:$("volumeStatus").dataset.state});
      if(performance.now()-started>5000)return resolve({supported:true,recovered:false,status:$("volumeStatus").dataset.state});
      setTimeout(poll,50);
    };poll();
  })`, true);
  if (!recovered.recovered) console.error("Context recovery diagnostics:", recovered);
  assert.equal(recovered.recovered, true, "WebGL context restoration should rebuild the renderer");
  const annotationFlow = await evaluate(`(async () => {
    await resetAnnotationDB();
    await openAnnotationDB();
    views.XY.ruler = { x0:5, y0:5, x1:15, y1:15 };
    views.XY.roi = { x0:8, y0:8, x1:18, y1:18, at:4 };
    persistAnnotations();
    await flushPendingAnnotationWrite();
    const snap1 = annotationSnapshot();
    const payload = {
      application: "Meridian",
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      seriesKey: ANNOTATIONS.key,
      dimensions: [S.nx, S.ny, S.nz],
      annotations: snap1
    };
    await clearAnnotations();
    const emptySnap = annotationSnapshot();
    const file = new File([JSON.stringify(payload)], "test-annotations.json", { type:"application/json" });
    await importAnnotationsFile(file);
    const restoredSnap = annotationSnapshot();

    const stableSnapshot = JSON.stringify(restoredSnap);
    const rejected = {};
    const tryImport = async (name, override) => {
      const bad = structuredClone(payload);
      override(bad);
      await importAnnotationsFile(new File([JSON.stringify(bad)], name, { type:"application/json" }));
      return {
        status:$("annotationNotice").textContent,
        visible:$("annotationNotice").classList.contains("show") && $("annotationNotice").getAttribute("role") === "status",
        unchanged:JSON.stringify(annotationSnapshot()) === stableSnapshot
      };
    };
    rejected.schema = await tryImport("wrong-schema.json", p => { p.schemaVersion = 99; });
    rejected.series = await tryImport("wrong-series.json", p => { p.seriesKey = "another-study/another-series"; });
    rejected.bounds = await tryImport("bad-bounds.json", p => { p.annotations.XY.ruler.x1 = views.XY.c.width; });
    rejected.field = await tryImport("unknown-field.json", p => { p.annotations.XY.note = "not in schema"; });

    views.XY.ruler = { x0:1, y0:1, x1:2, y1:2 };
    persistAnnotations();
    const replacement = structuredClone(payload);
    replacement.annotations.XY.ruler = { x0:20, y0:20, x1:24, y1:24 };
    await importAnnotationsFile(new File([JSON.stringify(replacement)], "replacement.json", { type:"application/json" }));
    await new Promise(resolve => setTimeout(resolve, 180));
    const committed = await annotationRecord(ANNOTATIONS.key);

    await resetAnnotationDB();
    const newer = await new Promise((resolve, reject) => {
      const req = indexedDB.open(ANNOTATION_DB_NAME, 2);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("series")) req.result.createObjectStore("series", { keyPath:"key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise((resolve, reject) => {
      const tx = newer.transaction("series", "readwrite");
      tx.objectStore("series").put({ key:"sentinel", version:2, annotations:{} });
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error);
    });
    newer.close();
    let newerVersionRejected = false;
    try { await openAnnotationDB(); } catch (error) { newerVersionRejected = error?.name === "VersionError"; }
    const preserved = await new Promise((resolve, reject) => {
      const req = indexedDB.open(ANNOTATION_DB_NAME, 2);
      req.onsuccess = () => {
        const db = req.result, tx = db.transaction("series", "readonly"), get = tx.objectStore("series").get("sentinel");
        get.onsuccess = () => { const found = !!get.result; db.close(); resolve(found); };
        get.onerror = () => { db.close(); reject(get.error); };
      };
      req.onerror = () => reject(req.error);
    });
    // A reset blocked by another connection must not report failure while the
    // delete still lands. Hold a second connection open, confirm the reset is
    // still pending, then release it and confirm the reset resolves.
    await resetAnnotationDB();
    const blocker = await new Promise((resolve, reject) => {
      const req = indexedDB.open(ANNOTATION_DB_NAME, ANNOTATION_SCHEMA_VERSION);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains("series")) req.result.createObjectStore("series", { keyPath:"key" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    let blockedOutcome = "pending";
    const blockedReset = resetAnnotationDB().then(() => { blockedOutcome = "resolved"; }, () => { blockedOutcome = "rejected"; });
    await new Promise(resolve => setTimeout(resolve, 250));
    const blockedStayedPending = blockedOutcome === "pending";
    blocker.close();
    await blockedReset;
    const blockedResolvedAfterRelease = blockedOutcome === "resolved";

    await resetAnnotationDB();
    const dbOk = await openAnnotationDB().then(() => true).catch(() => false);
    return {
      snap1HasRuler:!!snap1.XY?.ruler,
      emptyIsCleared:!emptySnap.XY?.ruler,
      restoredHasRuler:!!restoredSnap.XY?.ruler,
      rejectsInvalid:Object.values(rejected).every(r => r.status.startsWith("Import annotations failed:") && r.visible && r.unchanged),
      staleWriteDidNotWin:committed?.annotations?.XY?.ruler?.x0 === 20,
      newerVersionRejected,
      newerDataPreserved:preserved,
      blockedStayedPending,
      blockedResolvedAfterRelease,
      dbOk
    };
  })()`, true);
  assert.equal(annotationFlow.snap1HasRuler, true, "annotation snapshot should capture active ruler");
  assert.equal(annotationFlow.emptyIsCleared, true, "clearAnnotations should clear views");
  assert.equal(annotationFlow.restoredHasRuler, true, "importAnnotationsFile should restore rulers");
  assert.equal(annotationFlow.rejectsInvalid, true, "annotation import should reject incompatible or malformed geometry without changing the view");
  assert.equal(annotationFlow.staleWriteDidNotWin, true, "a pending debounced write must not overwrite an imported annotation");
  assert.equal(annotationFlow.newerVersionRejected, true, "an older app should fail closed on a newer annotation database");
  assert.equal(annotationFlow.newerDataPreserved, true, "a database-open error must not delete existing annotations");
  assert.equal(annotationFlow.blockedStayedPending, true,
    "a reset blocked by another connection must keep waiting, not report a failure the delete then contradicts");
  assert.equal(annotationFlow.blockedResolvedAfterRelease, true,
    "a blocked reset should resolve once the other connection closes");
  assert.equal(annotationFlow.dbOk, true, "resetAnnotationDB should recreate clean IndexedDB store");

  // VOI conformance (DICOM PS3.3 C.11.2.1.2 linear VOI LUT) — math review finding A4.
  // Exercises the real lut() against the spec formula directly, incl. the shipped
  // CT stroke preset (ww=8) where the pre-fix ramp was off by ~27 gray levels.
  const voiConformance = await evaluate(`(() => {
    const cases = [
      {x:34, wc:32, ww:8},       // shipped CT stroke preset, mid-ramp (math review A4: 191 vs 219)
      {x:24, wc:32, ww:8},       // same narrow ramp, low tail
      {x:40, wc:32, ww:8},       // same narrow ramp, high tail
      {x:-1000, wc:50, ww:4000}, // wide window, low tail
      {x:1200, wc:50, ww:4000}   // wide window, high tail
    ];
    const prior = { slope:S.slope, intercept:S.intercept, wc:S.wc, ww:S.ww, invert:S.invert };
    S.slope = 1; S.intercept = 0; S.invert = false;
    const out = cases.map(({x, wc, ww}) => {
      S.wc = wc; S.ww = ww;
      const g = lut()(x);
      const expected = Math.max(0, Math.min(255, ((x - (wc - 0.5)) / (ww - 1) + 0.5) * 255));
      return { x, wc, ww, g, expected, diff:Math.abs(g - expected) };
    });
    Object.assign(S, prior);
    return out;
  })()`);
  for (const c of voiConformance) assert(c.diff <= 1,
    `lut() should match the DICOM linear VOI ramp within 1 gray level at x=${c.x} wc=${c.wc} ww=${c.ww} (got ${c.g}, expected ${c.expected})`);

  // 2D/3D colormap parity (math review A7): the shader must sample the exact same
  // 256-entry CPU tables mpr-views.js uses for 2D MPR (COLOR_TABLES), not a duplicated
  // in-shader fit, so INFERNO/VIRIDIS/TURBO agree pixel-for-pixel between the two views.
  const cmapParity = await evaluate(`(() => {
    const bytes = R3.diagnostics().cmapTexture; // actual bytes uploaded to u_cmapTex
    const tSamples = [0, 1, 17, 64, 128, 191, 254, 255];
    const out = [];
    for (let c = 1; c < COLOR_TABLES.length; c++){
      const table = COLOR_TABLES[c];
      for (const t of tSamples){
        const texOff = (c*256+t)*4, tabOff = t*3;
        out.push({
          cmap: c, t,
          tex: [bytes[texOff], bytes[texOff+1], bytes[texOff+2]],
          table: [table[tabOff], table[tabOff+1], table[tabOff+2]]
        });
      }
    }
    return out;
  })()`);
  for (const s of cmapParity) assert.deepEqual(s.tex, s.table,
    `3D colormap texture should be byte-identical to 2D COLOR_TABLES[${s.cmap}] at t=${s.t} (got ${JSON.stringify(s.tex)}, expected ${JSON.stringify(s.table)})`);

  // Proxy box filter (math review A6): the ds>1 downsampling path is never taken by
  // this small fixture (diagnostics.downsample === 1 is asserted above), so exercise
  // the extracted volumeProxyBoxAvg directly — interior box, edge-clamped partial
  // boxes, and the ds=1 identity — on a 3×3×3 ramp volume where every mean is exact.
  const boxAvg = await evaluate(`(() => {
    const nx = 3, ny = 3, nz = 3, vol = new Int16Array(27);
    for (let i = 0; i < 27; i++) vol[i] = i;            // vol[x + 3y + 9z] = x + 3y + 9z
    const mean = ids => ids.reduce((a, b) => a + b, 0) / ids.length;
    return [
      { got: volumeProxyBoxAvg(vol, nx, ny, nz, 2, 0, 0, 0),   // full 2×2×2 interior box
        expected: mean([0,1,3,4,9,10,12,13]) },
      { got: volumeProxyBoxAvg(vol, nx, ny, nz, 2, 1, 0, 0),   // clamped in x: 1×2×2
        expected: mean([2,5,11,14]) },
      { got: volumeProxyBoxAvg(vol, nx, ny, nz, 2, 1, 1, 1),   // corner: single voxel 26
        expected: 26 },
      { got: volumeProxyBoxAvg(vol, nx, ny, nz, 1, 2, 1, 0),   // ds=1 identity
        expected: vol[2 + 3*1 + 9*0] }
    ];
  })()`);
  for (const c of boxAvg) assert.equal(c.got, c.expected,
    `volumeProxyBoxAvg should box-average with edge clamping (got ${c.got}, expected ${c.expected})`);

  // Auto-window robustness (math review B1): Pixel Padding Value must not own the
  // low tail, and the percentiles are symmetric 0.5/99.5. Exercises the real
  // autoWindowOf on synthetic volumes; the pre-fix 2/99-over-everything window is
  // recomputed inline so "padding no longer widens the window" is load-bearing
  // rather than a restatement of whatever the current code happens to return.
  const autoWindowing = await evaluate(`(() => {
    const percentiles = (vol, plo, phi) => {         // reference: no padding exclusion, slope 1 / intercept 0
      const step = Math.max(1, (vol.length/200000)|0), s = [];
      for (let i = 0; i < vol.length; i += step) s.push(vol[i]);
      s.sort((a,b) => a-b);
      const lo = s[(s.length*plo)|0], hi = s[(s.length*phi)|0];
      return { wc:(lo+hi)/2, ww:Math.max(1, hi-lo) };
    };
    const naive = vol => percentiles(vol, 0.02, 0.99); // exactly the pre-fix autoWindowOf
    // 40000 tissue voxels covering 0..399 exactly 100 times each, then the padding
    // voxels. Both volumes stay under the 200k subsample cap, so every voxel is
    // sampled and the padded/clean comparison is exact rather than approximate.
    const build = pads => {
      const vol = new Int16Array(40000 + pads.length);
      for (let i = 0; i < 40000; i++) vol[i] = i % 400;
      for (let i = 0; i < pads.length; i++) vol[40000 + i] = pads[i];
      return vol;
    };
    const clean = build([]);
    const single = build(Array.from({length:60000}, () => -2000));
    const band = build(Array.from({length:60000}, (_, i) => -2100 + (i % 101)));
    const V = (vol, extra) => Object.assign({ vol, slope:1, intercept:0 }, extra);
    return {
      clean: autoWindowOf(V(clean)),
      cleanRef: percentiles(clean, 0.005, 0.995),
      padded: autoWindowOf(V(single, {padValue:-2000})),
      paddedNaive: naive(single),
      // limit written high-then-low: the two tags bound a range in either order
      band: autoWindowOf(V(band, {padValue:-2000, padLimit:-2100})),
      bandNoLimit: autoWindowOf(V(band, {padValue:-2000})),
      absent: autoWindowOf(V(single)),
      absentRef: percentiles(single, 0.005, 0.995),
      rescaled: autoWindowOf(V(single, {slope:2, intercept:-1024, padValue:-2000})),
      constant: autoWindowOf(V(new Int16Array(1000).fill(7))),
      allPadding: autoWindowOf(V(new Int16Array(1000).fill(-2000), {padValue:-2000}))
    };
  })()`);
  assert.deepEqual(autoWindowing.clean, {wc:200, ww:396},
    "0.5/99.5 percentiles of a 0..399 ramp should clip two levels off each end symmetrically");
  assert.deepEqual(autoWindowing.clean, autoWindowing.cleanRef, "unpadded auto window should be the plain 0.5/99.5 percentile window");
  assert.deepEqual(autoWindowing.padded, autoWindowing.clean,
    "padding voxels must not move the auto window at all");
  assert(autoWindowing.padded.ww * 5 < autoWindowing.paddedNaive.ww,
    `padding exclusion should narrow the window dramatically vs the pre-fix 2/99 window (got ${autoWindowing.padded.ww} vs ${autoWindowing.paddedNaive.ww})`);
  assert.deepEqual(autoWindowing.band, autoWindowing.clean,
    "a padding range limit should exclude the whole padding band, in either tag order");
  assert(autoWindowing.bandNoLimit.ww > autoWindowing.band.ww * 3,
    `the range limit should be load-bearing: without it only the exact padding value is dropped (got ${autoWindowing.bandNoLimit.ww} vs ${autoWindowing.band.ww})`);
  assert.deepEqual(autoWindowing.absent, autoWindowing.absentRef,
    "without padding tags the window is the plain 0.5/99.5 percentile window over every sample");
  assert(Number.isFinite(autoWindowing.absent.wc) && autoWindowing.absent.ww >= 1, "absent-padding window should be finite");
  assert.deepEqual(autoWindowing.rescaled, {wc:-624, ww:792},
    "the rescale slope/intercept should still be applied to both window bounds");
  assert.deepEqual(autoWindowing.constant, {wc:7, ww:1},
    "a constant-valued volume should give a finite centre and a floored width, not NaN");
  assert(Number.isFinite(autoWindowing.allPadding.wc) && autoWindowing.allPadding.ww >= 1,
    `an all-padding volume should fall back to the unfiltered sample, not NaN (got ${JSON.stringify(autoWindowing.allPadding)})`);

  const screenshotPath=process.argv[2];
  if (screenshotPath){
    await evaluate('toggleVolumeMax(true);set3DToolsOpen(true);toggleCropPanel(true)');
    await delay(200);
    await session.send("Page.enable", {});
    const shot=await session.send("Page.captureScreenshot", {format:"png"});
    fs.writeFileSync(screenshotPath,Buffer.from(shot.data,"base64"));
  }
  session.close();
  console.log("PASS DICOM import/cancellation, reference geometry matrix, retained overlays, workstation render, advanced controls, WebGL recovery, VOI conformance, 2D/3D colormap parity, proxy box filtering, and padding-aware auto windowing");
}

main().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
}).finally(async () => {
  await session?.dispose();
  fs.rmSync(fixture, { recursive:true, force:true, maxRetries:3, retryDelay:100 });
});
