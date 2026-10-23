"use strict";

// Real file-input imports; only storage completion timing is controlled to make
// cross-series races deterministic. All records use the real IndexedDB store.
const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { launch } = require("./harness.js");

function element(tag, vr, value){
  let bytes = Buffer.isBuffer(value) ? value : Buffer.from(String(value), "ascii");
  if (bytes.length % 2) bytes = Buffer.concat([bytes, Buffer.from([vr === "UI" ? 0 : 32])]);
  const head = Buffer.alloc(vr === "OW" || vr === "OB" ? 12 : 8);
  head.writeUInt16LE(tag >>> 16); head.writeUInt16LE(tag & 65535, 2); head.write(vr, 4);
  if (head.length === 12) head.writeUInt32LE(bytes.length, 8); else head.writeUInt16LE(bytes.length, 6);
  return Buffer.concat([head, bytes]);
}
function number(tag, value, vr = "US"){
  const bytes = Buffer.alloc(vr === "UL" ? 4 : 2);
  if (vr === "UL") bytes.writeUInt32LE(value);
  else if (vr === "SS") bytes.writeInt16LE(value);
  else bytes.writeUInt16LE(value);
  return element(tag, vr, bytes);
}
function fixture(dir, id, values, signed = false, padding = null){
  const uid = `1.2.826.0.1.3680043.10.9999.100.${id}`;
  const files = [];
  for (let z = 0; z < 3; z++){
    const sop = `${uid}.${z + 1}`, cls = "1.2.840.10008.5.1.4.1.1.2";
    const meta = Buffer.concat([
      element(0x00020001, "OB", Buffer.from([0, 1])), element(0x00020002, "UI", cls),
      element(0x00020003, "UI", sop), element(0x00020010, "UI", "1.2.840.10008.1.2.1"),
      element(0x00020012, "UI", "1.2.826.0.1.3680043.10.9999")
    ]);
    const pixels = Buffer.alloc(8 * 8 * 2);
    for (let i = 0; i < 64; i++) pixels[signed ? "writeInt16LE" : "writeUInt16LE"](values[i % 8], i * 2);
    const data = Buffer.concat([
      element(0x00080016, "UI", cls), element(0x00080018, "UI", sop), element(0x00080060, "CS", "CT"),
      element(0x00100010, "PN", "SYNTHETIC^INTEGRITY"),
      element(0x0020000d, "UI", "1.2.826.0.1.3680043.10.9999.100"), element(0x0020000e, "UI", uid),
      element(0x00200011, "IS", id), element(0x00200013, "IS", z + 1),
      element(0x00200032, "DS", `0\\0\\${z}`), element(0x00200037, "DS", "1\\0\\0\\0\\1\\0"),
      number(0x00280002, 1), element(0x00280004, "CS", "MONOCHROME2"),
      number(0x00280010, 8), number(0x00280011, 8), element(0x00280030, "DS", "1\\1"),
      number(0x00280100, 16), number(0x00280101, 16), number(0x00280102, 15), number(0x00280103, signed ? 1 : 0),
      ...(padding === null ? [] : [number(0x00280120, padding, signed ? "SS" : "US")]),
      element(0x00281052, "DS", "0"), element(0x00281053, "DS", "1"), element(0x7fe00010, "OW", pixels)
    ]);
    const file = path.join(dir, `${id}-${z}.dcm`);
    fs.writeFileSync(file, Buffer.concat([Buffer.alloc(128), Buffer.from("DICM"), number(0x00020000, meta.length, "UL"), meta, data]));
    files.push(file);
  }
  return files;
}

test("pixel and annotation integrity", { timeout:180000 }, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "meridian-integrity-"));
  let session;
  try {
    session = await launch({ port:8143 });
    const { evaluate, setFiles } = session;
    await evaluate(`window.integrityWait = async predicate => {
      const start = performance.now();
      while (!predicate()) {
        if (performance.now() - start > 10000) throw new Error("Integrity check timed out");
        await new Promise(r => setTimeout(r, 10));
      }
    }; true`);
    const imported = async files => {
      await setFiles("#fFiles", files);
      await evaluate(`integrityWait(() => activeLoadJob === null)`, true);
      assert.equal(await evaluate("!!S.vol"), true);
    };
    const unsigned = [0, 32767, 32768, 50000, 65535, 50000, 50000, 50000];
    const signed = [-32768, -1000, -1, 0, 32767, 100, 100, 100];
    const a = fixture(dir, 1, unsigned), b = fixture(dir, 2, signed, true);

    await t.test("unsigned source, MPR, quantitative ROI, CPR and padding retain their values", async () => {
      await imported(a);
      const result = await evaluate(`(() => {
        setLayout("mpr"); S.wc = 32768; S.ww = 65536; drawAll();
        const stats = roiStats("XY", {x0:5,y0:1,x1:7,y1:5});
        SPINE.line = [[6,3,0],[6,3,2]]; buildCPR();
        const cp = SPINE.cpr, center = cp.vol[45 + cp.nu*(45 + cp.nv)];
        spineClear(true);
        return { values:Array.from(S.vol.slice(0,8)), min:S.minV, max:S.maxV,
          gray:Array.from({length:8},(_,i)=>views.XY.img.data[i*4]),
          stats, center, sample:volAtMM(6,3,1), glError:R3.diagnostics().glError };
      })()`);
      assert.deepEqual(result.values, unsigned, "unsigned source voxels must not wrap at 32768");
      assert.deepEqual([result.min, result.max], [0,65535]);
      assert.deepEqual(result.gray, unsigned.map(v => Math.round(v * 255 / 65535)));
      assert.equal(result.stats.mean, 50000); assert.equal(result.stats.sd, 0);
      assert.equal(result.sample, 50000); assert.equal(result.center, 50000);
      assert.equal(result.glError, 0);
      await imported(fixture(dir, 3, [40000,40000,40000,40000,50000,50000,65535,65535], false, 65535));
      const padding = await evaluate("({pad:S.padValue, wc:S.wc, ww:S.ww})");
      assert.deepEqual(padding, {pad:65535,wc:45000,ww:10000});
    });
    await t.test("signed source extrema remain signed", async () => {
      await imported(b);
      assert.deepEqual(await evaluate("Array.from(S.vol.slice(0,8))"), signed);
    });

    await imported([...a, ...b]);
    await evaluate(`(async () => {
      setLayout("mpr");
      window.integrityKeys = S.seriesList.map(entry => annotationKey(entry));
      window.integrityAnnotations = x => ({XY:{ruler:{x0:x,y0:1,x1:x+1,y1:3}}});
      window.integritySeed = async () => {
        cancelPendingAnnotationWrite();
        await writeAnnotations(integrityKeys[0],integrityAnnotations(1));
        await writeAnnotations(integrityKeys[1],integrityAnnotations(5));
      };
      window.integrityState = () => ({series:S.curIdx,key:ANNOTATIONS.key,x:annotationSnapshot().XY?.ruler?.x0});
      await integritySeed();
    })()`, true);

    await t.test("late restore cannot replace another series or repeat activation of the same series", async () => {
      for (const target of [1, 0]){
        const result = await evaluate(`(async () => {
          await integritySeed(); await loadSeries(1);
          const original = annotationRecord; let release, waiting = false, delayed = false;
          annotationRecord = async key => {
            const record = await original(key);
            if (key === integrityKeys[0] && !delayed){
              delayed = true; waiting = true; await new Promise(r => release=r);
            }
            return record;
          };
          let pending;
          try {
            pending = loadSeries(0); await integrityWait(() => waiting);
            await loadSeries(1);
            if (${target} === 0){
              await writeAnnotations(integrityKeys[0],integrityAnnotations(3)); await loadSeries(0);
            }
            const before = integrityState(); release(); await pending;
            return {before,after:integrityState()};
          } finally {release?.(); await pending; annotationRecord=original;}
        })()`, true);
        assert.equal(result.before.x, target === 0 ? 3 : 5);
        assert.deepEqual(result.after, result.before, "stale restore must not apply, including A → B → A");
      }
    });

    for (const operation of ["clear", "import"]){
      await t.test(`late ${operation} commit cannot change the next series' visible annotations`, async () => {
        const result = await evaluate(`(async () => {
          await integritySeed(); await loadSeries(0);
          const original = writeAnnotations; let release, waiting=false;
          writeAnnotations = async (key, annotations) => {
            await original(key, annotations);
            if (key === integrityKeys[0]){waiting=true; await new Promise(r => release=r);}
          };
          let pending;
          try {
            const payload = {application:"Meridian",schemaVersion:1,seriesKey:integrityKeys[0],
              dimensions:[8,8,3],annotations:integrityAnnotations(2)};
            pending = ${operation === "clear" ? "clearAnnotations()" : 'importAnnotationsFile(new File([JSON.stringify(payload)],"synthetic.json"))'};
            await integrityWait(() => waiting); await loadSeries(1);
            const before=integrityState(); release(); await pending;
            return {before,after:integrityState(),record:await annotationRecord(integrityKeys[0])};
          } finally {release?.(); await pending; writeAnnotations=original;}
        })()`, true);
        assert.equal(result.before.x, 5);
        assert.deepEqual(result.after, result.before);
        if (operation === "clear") assert.equal(result.record, null);
        else assert.equal(result.record.annotations.XY.ruler.x0, 2);
      });
    }

    await t.test("switching immediately after an edit saves it before restoring the series", async () => {
      const result = await evaluate(`(async () => {
        await integritySeed(); await loadSeries(0);
        applyAnnotationSnapshot(integrityAnnotations(2)); persistAnnotations();
        await loadSeries(1); await loadSeries(0);
        return {visible:integrityState().x,saved:(await annotationRecord(integrityKeys[0])).annotations.XY.ruler.x0};
      })()`, true);
      assert.deepEqual(result, {visible:2,saved:2});
    });

    await t.test("a failed replacement preserves the surviving series' pending restore and error panel", async () => {
      const result = await evaluate(`(async () => {
        await integritySeed(); await loadSeries(1);
        const original=annotationRecord; let release, waiting=false;
        annotationRecord=async key => {
          const record=await original(key);
          if(key===integrityKeys[0]){waiting=true; await new Promise(r=>release=r);}
          return record;
        };
        let pending;
        try {
          pending=loadSeries(0); await integrityWait(()=>waiting);
          await loadFiles([new File(["not a DICOM object"],"invalid.dcm")]);
          const errorBefore=$("status").textContent;
          release(); await pending;
          const rendered=views.XY.c.toDataURL(); drawAll();
          return {state:integrityState(),errorBefore,errorAfter:$("status").textContent,
            renderMatches:rendered===views.XY.c.toDataURL(),
            errorPanelVisible:!$("drop").classList.contains("hide")};
        } finally {release?.(); await pending; annotationRecord=original;}
      })()`, true);
      assert.equal(result.state.series, 0);
      assert.equal(result.state.x, 1, "the still-active series must finish restoring its saved annotations");
      assert.equal(result.renderMatches, true, "restored annotations must be drawn without waiting for another interaction");
      assert.match(result.errorBefore, /No DICOM image files/);
      assert.equal(result.errorAfter, result.errorBefore);
      assert.equal(result.errorPanelVisible, true, "the superseded load must not dismiss the replacement error");
    });

    await t.test("an import still reading its file is discarded after A → B → A", async () => {
      const result = await evaluate(`(async () => {
        await integritySeed(); await loadSeries(0);
        const payload={application:"Meridian",schemaVersion:1,seriesKey:integrityKeys[0],
          dimensions:[8,8,3],annotations:integrityAnnotations(2)};
        const file=new File([JSON.stringify(payload)],"delayed-synthetic.json");
        const read=file.text.bind(file); let release, waiting=false;
        file.text=async () => {waiting=true; await new Promise(r=>release=r); return read();};
        const pending=importAnnotationsFile(file);
        try {
          await integrityWait(()=>waiting); await loadSeries(1); await loadSeries(0);
          const before=integrityState(); release(); await pending;
          return {before,after:integrityState(),saved:(await annotationRecord(integrityKeys[0])).annotations.XY.ruler.x0};
        } finally {release?.(); await pending;}
      })()`, true);
      assert.equal(result.before.x, 1);
      assert.deepEqual(result.after, result.before);
      assert.equal(result.saved, 1);
    });
  } finally {
    await session?.dispose();
    fs.rmSync(dir, {recursive:true,force:true,maxRetries:3,retryDelay:100});
  }
});
