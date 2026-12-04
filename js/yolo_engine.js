/* ============================================================================
   GeoScreen — Custom Trained YOLOv11-seg ONNX Engine (js/yolo_engine.js)
   Runs the user's custom-trained rock_clast_yolo.onnx right in the browser!
   v2.2 Instant Magic Klik Upgrade:
   - Exact pixel-center bilinear upsampling of continuous 160x160 float logits
   - Tighter size-adaptive mask threshold (default 74 -> hugs true rock rim!)
   - Adaptive circular morphological opening + largest-component filter
   - Anti-sharp-corner geological bevel (<110°) + 3-pass Chaikin spline
   - Instant Per-Window Candidate Cache: segmentWindow caches low-threshold
     (>=0.05) raw logit detections so Magic Klik responds in ~5ms (instant!)
     without re-running the neural network; uncached areas use 1 fast crop!
   ============================================================================ */

(function (global) {
  'use strict';

  const GeoYOLO = {};
  const ORT_CDNS = [
    {
      js: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.js',
      wasm: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/'
    },
    {
      js: 'https://unpkg.com/onnxruntime-web@1.20.1/dist/ort.min.js',
      wasm: 'https://unpkg.com/onnxruntime-web@1.20.1/dist/'
    }
  ];
  const DEFAULT_MODEL_URL = 'models/rock_clast_yolo.onnx';

  let ortLoaded = false;
  let session = null;
  let modelLabel = '';

  // Per-window cached raw detections (>= 0.05 conf) for INSTANT Magic Klik!
  const windowCache = new Map();

  function loadOrtScript() {
    if (ortLoaded && window.ort) return Promise.resolve();
    const tryIdx = (idx) => new Promise((resolve, reject) => {
      if (window.ort) { ortLoaded = true; resolve(); return; }
      if (idx >= ORT_CDNS.length) {
        reject(new Error('Gagal memuat ONNX Runtime Web (pastikan internet aktif).'));
        return;
      }
      const cdn = ORT_CDNS[idx];
      const s = document.createElement('script');
      s.src = cdn.js;
      s.onload = () => {
        ortLoaded = true;
        if (window.ort && window.ort.env && window.ort.env.wasm) {
          window.ort.env.wasm.wasmPaths = cdn.wasm;
        }
        resolve();
      };
      s.onerror = () => {
        if (s.parentNode) s.parentNode.removeChild(s);
        tryIdx(idx + 1).then(resolve, reject);
      };
      document.head.appendChild(s);
    });
    return tryIdx(0);
  }

  GeoYOLO.isReady = function () {
    return !!session;
  };

  GeoYOLO.getModelLabel = function () {
    return modelLabel;
  };

  GeoYOLO.clearCache = function (winId) {
    if (winId) windowCache.delete(winId);
    else windowCache.clear();
  };

  GeoYOLO.loadModel = async function (sourceOrNull, onStatus) {
    if (onStatus) onStatus('Memuat ONNX Runtime Web...', 10);
    await loadOrtScript();

    let modelInput;
    if (sourceOrNull instanceof File) {
      if (onStatus) onStatus(`Membaca model ${sourceOrNull.name}...`, 35);
      modelInput = new Uint8Array(await sourceOrNull.arrayBuffer());
      modelLabel = sourceOrNull.name;
    } else if (sourceOrNull instanceof Uint8Array || sourceOrNull instanceof ArrayBuffer) {
      modelInput = sourceOrNull instanceof Uint8Array ? sourceOrNull : new Uint8Array(sourceOrNull);
      modelLabel = 'rock_clast_yolo.onnx';
    } else {
      if (onStatus) onStatus(`Memuat ${DEFAULT_MODEL_URL}...`, 35);
      if (window.location && window.location.protocol === 'file:') {
        throw new Error('Aplikasi dibuka langsung dari file://. Jalankan lewat Buka_GeoScreen.bat atau pilih models/rock_clast_yolo.onnx via tombol "Pilih .onnx".');
      }
      let resp;
      try {
        resp = await fetch(DEFAULT_MODEL_URL);
      } catch (_netErr) {
        throw new Error('Server lokal tidak aktif. Jalankan ulang Buka_GeoScreen.bat (atau pilih file .onnx lewat tombol "Pilih .onnx").');
      }
      if (!resp.ok) {
        throw new Error(`File ${DEFAULT_MODEL_URL} belum ditemukan. Pilih file .onnx lewat tombol "Pilih .onnx".`);
      }
      modelInput = new Uint8Array(await resp.arrayBuffer());
      modelLabel = 'models/rock_clast_yolo.onnx';
    }

    if (onStatus) onStatus('Menginisialisasi model YOLOv11-seg...', 70);
    try {
      session = await window.ort.InferenceSession.create(modelInput, {
        executionProviders: ['wasm']
      });
    } catch (e) {
      const msg = e && e.message ? e.message : String(e);
      if (/fetch/i.test(msg)) {
        throw new Error('Gagal memuat runtime WASM ONNX dari internet. Pastikan koneksi internet aktif lalu coba lagi.');
      }
      throw e;
    }
    windowCache.clear();
    if (onStatus) onStatus(`Model YOLO siap (${modelLabel})!`, 100);
    return true;
  };

  /* ==================== MORPHOLOGY & CLEAN GEOLOGICAL CONTOUR HELPERS ==================== */

  function morphDisk(src, w, h, r, isDilate) {
    if (r <= 0) return src;
    const offsets = [];
    const r2 = r * r + 0.25;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r2) offsets.push([dx, dy]);
      }
    }
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (isDilate) {
          let hit = 0;
          for (let k = 0; k < offsets.length; k++) {
            const nx = x + offsets[k][0], ny = y + offsets[k][1];
            if (nx >= 0 && nx < w && ny >= 0 && ny < h && src[ny * w + nx]) { hit = 1; break; }
          }
          out[row + x] = hit;
        } else {
          if (!src[row + x]) continue;
          let ok = 1;
          for (let k = 0; k < offsets.length; k++) {
            const nx = x + offsets[k][0], ny = y + offsets[k][1];
            if (nx < 0 || nx >= w || ny < 0 || ny >= h || !src[ny * w + nx]) { ok = 0; break; }
          }
          out[row + x] = ok;
        }
      }
    }
    return out;
  }

  function keepLargestComponent(mask, w, h) {
    const n = w * h;
    const vis = new Uint8Array(n);
    const q = new Int32Array(n);
    let bestPix = null;

    for (let i = 0; i < n; i++) {
      if (!mask[i] || vis[i]) continue;
      let head = 0, tail = 0;
      vis[i] = 1;
      q[tail++] = i;
      const pix = [];
      while (head < tail) {
        const cur = q[head++];
        pix.push(cur);
        const y = (cur / w) | 0;
        const x = cur - y * w;
        if (x > 0 && mask[cur - 1] && !vis[cur - 1]) { vis[cur - 1] = 1; q[tail++] = cur - 1; }
        if (x < w - 1 && mask[cur + 1] && !vis[cur + 1]) { vis[cur + 1] = 1; q[tail++] = cur + 1; }
        if (y > 0 && mask[cur - w] && !vis[cur - w]) { vis[cur - w] = 1; q[tail++] = cur - w; }
        if (y < h - 1 && mask[cur + w] && !vis[cur + w]) { vis[cur + w] = 1; q[tail++] = cur + w; }
      }
      if (!bestPix || pix.length > bestPix.length) bestPix = pix;
    }

    const out = new Uint8Array(n);
    if (bestPix) {
      for (let k = 0; k < bestPix.length; k++) out[bestPix[k]] = 1;
    }
    return { mask: out, count: bestPix ? bestPix.length : 0 };
  }

  function traceMaskOuterLoop(binMask, bw, bh, gx0, gy0, workW, workH) {
    const pad = 2;
    const pw = bw + pad * 2;
    const ph = bh + pad * 2;
    const grid = new Uint8Array(pw * ph);

    let sy = -1, sx = -1;
    for (let y = 0; y < bh; y++) {
      const sRow = y * bw;
      const dRow = (y + pad) * pw + pad;
      for (let x = 0; x < bw; x++) {
        if (binMask[sRow + x]) {
          grid[dRow + x] = 1;
          if (sy < 0) { sy = y + pad; sx = x + pad; }
        }
      }
    }
    if (sy < 0) return null;

    const dirs = [[-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]];
    let cx = sx, cy = sy;
    let backDir = 0;
    const loop = [];
    const pushPt = (px, py) => {
      loop.push([
        Math.max(0, Math.min(workW, gx0 + px - pad + 0.5)),
        Math.max(0, Math.min(workH, gy0 + py - pad + 0.5))
      ]);
    };
    pushPt(cx, cy);

    const maxSteps = pw * ph * 4;
    for (let step = 0; step < maxSteps; step++) {
      let found = false;
      for (let k = 0; k < 8; k++) {
        const d = (backDir + k) % 8;
        const nx = cx + dirs[d][0], ny = cy + dirs[d][1];
        if (nx >= 0 && nx < pw && ny >= 0 && ny < ph && grid[ny * pw + nx]) {
          cx = nx; cy = ny;
          backDir = (d + 5) % 8;
          if (cx === sx && cy === sy && loop.length > 2) return loop;
          pushPt(cx, cy);
          found = true;
          break;
        }
      }
      if (!found) break;
    }
    return loop.length >= 3 ? loop : null;
  }

  function polyArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
      a += p1[0] * p2[1] - p2[0] * p1[1];
    }
    return Math.abs(a) * 0.5;
  }

  function resampleClosed(pts, step) {
    const n = pts.length;
    if (n < 4) return pts;
    const cum = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      cum[i + 1] = cum[i] + Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    const perim = cum[n];
    if (perim < step * 4) return pts;
    const count = Math.max(8, Math.min(240, Math.round(perim / step)));
    const actualStep = perim / count;
    const out = [];
    let seg = 0;
    for (let k = 0; k < count; k++) {
      const target = k * actualStep;
      while (seg < n - 1 && cum[seg + 1] < target) seg++;
      const segLen = Math.max(1e-6, cum[seg + 1] - cum[seg]);
      const t = (target - cum[seg]) / segLen;
      const a = pts[seg], b = pts[(seg + 1) % n];
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
    return out;
  }

  function rdpOpen(arr, eps) {
    if (arr.length <= 2) return arr;
    const a = arr[0], b = arr[arr.length - 1];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const len2 = dx * dx + dy * dy;
    let bestI = 0, bestD = -1;
    for (let i = 1; i < arr.length - 1; i++) {
      const p = arr[i];
      const d = len2 < 1e-9
        ? Math.hypot(p[0] - a[0], p[1] - a[1])
        : Math.abs(dy * (p[0] - a[0]) - dx * (p[1] - a[1])) / Math.sqrt(len2);
      if (d > bestD) { bestD = d; bestI = i; }
    }
    if (bestD > eps) {
      const left = rdpOpen(arr.slice(0, bestI + 1), eps);
      const right = rdpOpen(arr.slice(bestI), eps);
      return left.slice(0, -1).concat(right);
    }
    return [a, b];
  }

  function rdpClosed(pts, eps) {
    if (pts.length <= 5) return pts;
    const p0 = pts[0];
    let farI = 0, maxD = -1;
    for (let i = 1; i < pts.length; i++) {
      const d = (pts[i][0] - p0[0]) ** 2 + (pts[i][1] - p0[1]) ** 2;
      if (d > maxD) { maxD = d; farI = i; }
    }
    const a1 = rdpOpen(pts.slice(0, farI + 1), eps);
    const a2 = rdpOpen(pts.slice(farI).concat([pts[0]]), eps);
    const res = a1.slice(0, -1).concat(a2.slice(0, -1));
    return res.length >= 3 ? res : pts;
  }

  function smoothYoloContour(rawLoop, w, h, stabLevel) {
    if (!rawLoop || rawLoop.length < 3) return null;
    const level = Math.max(30, Math.min(100, stabLevel != null ? stabLevel : 68));
    const isEdge = (p) => p[0] <= 1.5 || p[0] >= w - 1.5 || p[1] <= 1.5 || p[1] >= h - 1.5;

    let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
    for (const p of rawLoop) {
      if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0];
      if (p[1] < miny) miny = p[1]; if (p[1] > maxy) maxy = p[1];
    }
    const approxD = Math.max(4, Math.hypot(maxx - minx, maxy - miny));

    const step = Math.max(1.8, Math.min(5.5, approxD * 0.032));
    let pts = resampleClosed(rawLoop, step);

    const passes = Math.max(5, Math.round(4 + (level / 100) * 12));
    for (let it = 0; it < passes; it++) {
      const n = pts.length;
      if (n < 5) break;
      const nxt = new Array(n);
      for (let i = 0; i < n; i++) {
        if (isEdge(pts[i])) { nxt[i] = pts[i]; continue; }
        const pr = pts[(i - 1 + n) % n];
        const nx = pts[(i + 1) % n];
        nxt[i] = [
          0.25 * pr[0] + 0.50 * pts[i][0] + 0.25 * nx[0],
          0.25 * pr[1] + 0.50 * pts[i][1] + 0.25 * nx[1]
        ];
      }
      pts = nxt;
    }

    const eps = Math.max(1.4, Math.min(7.5, approxD * (0.024 + (level / 100) * 0.042)));
    pts = rdpClosed(pts, eps);

    // Prune sharp spikes (<56°) & bevel pointy corners (<110°) into subrounded curves
    for (let pass = 0; pass < 2 && pts.length > 4; pass++) {
      const out = [];
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
        if (isEdge(b)) { out.push(b); continue; }
        const v1x = a[0] - b[0], v1y = a[1] - b[1];
        const v2x = c[0] - b[0], v2y = c[1] - b[1];
        const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
        if (l1 < 1e-4 || l2 < 1e-4) continue;
        const cosAng = (v1x * v2x + v1y * v2y) / (l1 * l2);
        if (cosAng > 0.55) continue;
        if (cosAng > -0.34) {
          const frac = cosAng > 0.0 ? 0.30 : 0.22;
          out.push([b[0] + v1x * frac, b[1] + v1y * frac]);
          out.push([b[0] + v2x * frac, b[1] + v2y * frac]);
          continue;
        }
        out.push(b);
      }
      if (out.length >= 4) pts = out;
    }

    for (let pass = 0; pass < 3; pass++) {
      const n = pts.length;
      if (n < 3 || n > 260) break;
      const out = [];
      for (let i = 0; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        if (isEdge(a) && isEdge(b)) {
          out.push(a);
          continue;
        }
        out.push([
          Math.max(0, Math.min(w, 0.75 * a[0] + 0.25 * b[0])),
          Math.max(0, Math.min(h, 0.75 * a[1] + 0.25 * b[1]))
        ]);
        out.push([
          Math.max(0, Math.min(w, 0.25 * a[0] + 0.75 * b[0])),
          Math.max(0, Math.min(h, 0.25 * a[1] + 0.75 * b[1]))
        ]);
      }
      pts = out;
    }

    return pts.length >= 3 ? pts : null;
  }

  /* ==================== YOLOv11-SEG TILE INFERENCE & DECODER ==================== */

  async function inferTile640(tileCanvas, confThresh, maxKeep) {
    const size = 640;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const cctx = c.getContext('2d');
    cctx.drawImage(tileCanvas, 0, 0, size, size);
    const imgData = cctx.getImageData(0, 0, size, size).data;

    const plane = size * size;
    const input = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      const p = i * 4;
      input[i] = imgData[p] / 255.0;
      input[plane + i] = imgData[p + 1] / 255.0;
      input[2 * plane + i] = imgData[p + 2] / 255.0;
    }

    const inputName = session.inputNames[0];
    const tensor = new window.ort.Tensor('float32', input, [1, 3, size, size]);
    const results = await session.run({ [inputName]: tensor });

    const out0Tensor = results[session.outputNames[0]];
    const out1Tensor = results[session.outputNames[1]];
    const out0 = out0Tensor.data;
    const out1 = out1Tensor.data;

    const dims0 = out0Tensor.dims;
    const numC = dims0[1];
    const numN = dims0[2];
    const numMasks = 32;
    const numClasses = numC - 4 - numMasks;

    const dims1 = out1Tensor.dims;
    const pH = dims1[2];
    const pW = dims1[3];
    const pSize = pH * pW;

    const dets = [];
    for (let i = 0; i < numN; i++) {
      let bestConf = 0;
      for (let cl = 0; cl < numClasses; cl++) {
        const sc = out0[(4 + cl) * numN + i];
        if (sc > bestConf) bestConf = sc;
      }
      if (bestConf < confThresh) continue;

      const cx = out0[0 * numN + i];
      const cy = out0[1 * numN + i];
      const bw = out0[2 * numN + i];
      const bh = out0[3 * numN + i];
      const x1 = Math.max(0, cx - bw * 0.5);
      const y1 = Math.max(0, cy - bh * 0.5);
      const x2 = Math.min(size, cx + bw * 0.5);
      const y2 = Math.min(size, cy + bh * 0.5);
      if (x2 - x1 < 3 || y2 - y1 < 3) continue;

      const coeffs = new Float32Array(numMasks);
      const cOff = 4 + numClasses;
      for (let m = 0; m < numMasks; m++) {
        coeffs[m] = out0[(cOff + m) * numN + i];
      }
      dets.push({ x1, y1, x2, y2, conf: bestConf, coeffs });
    }

    dets.sort((a, b) => b.conf - a.conf);
    const kept = [];
    const cap = maxKeep || 260;
    const iou = (a, b) => {
      const ix1 = Math.max(a.x1, b.x1), iy1 = Math.max(a.y1, b.y1);
      const ix2 = Math.min(a.x2, b.x2), iy2 = Math.min(a.y2, b.y2);
      const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
      const union = (a.x2 - a.x1) * (a.y2 - a.y1) + (b.x2 - b.x1) * (b.y2 - b.y1) - inter;
      return union > 0 ? inter / union : 0;
    };
    for (let i = 0; i < dets.length && kept.length < cap; i++) {
      let ok = true;
      for (let j = 0; j < kept.length; j++) {
        if (iou(dets[i], kept[j]) > 0.45) { ok = false; break; }
      }
      if (ok) kept.push(dets[i]);
    }

    const resultsList = [];
    const scaleX = pW / size;
    const scaleY = pH / size;

    for (let k = 0; k < kept.length; k++) {
      const d = kept[k];
      const mx0 = Math.max(0, Math.floor(d.x1 * scaleX) - 1);
      const my0 = Math.max(0, Math.floor(d.y1 * scaleY) - 1);
      const mx1 = Math.min(pW - 1, Math.ceil(d.x2 * scaleX) + 1);
      const my1 = Math.min(pH - 1, Math.ceil(d.y2 * scaleY) + 1);
      const mw = mx1 - mx0 + 1;
      const mh = my1 - my0 + 1;
      if (mw < 2 || mh < 2) continue;

      const logits = new Float32Array(mw * mh);
      let maxLogit = -1e9;
      for (let py = my0; py <= my1; py++) {
        const lRow = (py - my0) * mw;
        const pRow = py * pW;
        for (let px = mx0; px <= mx1; px++) {
          let sum = 0;
          const pIdx = pRow + px;
          for (let m = 0; m < numMasks; m++) {
            sum += d.coeffs[m] * out1[m * pSize + pIdx];
          }
          logits[lRow + (px - mx0)] = sum;
          if (sum > maxLogit) maxLogit = sum;
        }
      }
      if (maxLogit < -0.5) continue;

      resultsList.push({
        conf: d.conf,
        x1: d.x1, y1: d.y1, x2: d.x2, y2: d.y2,
        mx0, my0, mw, mh, pW, pH, size,
        logits
      });
    }

    return resultsList;
  }

  function decodeDetectionToPolygon(d, tl, workW, workH, baseLogitThresh, minAreaPx, stabLevel) {
    const gx0 = Math.max(0, Math.floor(tl.x + (d.x1 / d.size) * tl.w));
    const gy0 = Math.max(0, Math.floor(tl.y + (d.y1 / d.size) * tl.h));
    const gx1 = Math.min(workW - 1, Math.ceil(tl.x + (d.x2 / d.size) * tl.w));
    const gy1 = Math.min(workH - 1, Math.ceil(tl.y + (d.y2 / d.size) * tl.h));
    const bw = gx1 - gx0 + 1, bh = gy1 - gy0 + 1;
    if (bw < 3 || bh < 3) return null;

    const minSide = Math.min(bw, bh);
    const localThresh = minSide < 18
      ? Math.min(baseLogitThresh, baseLogitThresh * 0.72)
      : baseLogitThresh;

    let binMask = new Uint8Array(bw * bh);
    let rawCount = 0;
    const mw = d.mw, mh = d.mh;
    const logits = d.logits;

    for (let ly = 0; ly < bh; ly++) {
      const gy = gy0 + ly;
      const fy = ((gy + 0.5 - tl.y) / tl.h) * d.pH - 0.5 - d.my0;
      const iy0 = Math.max(0, Math.min(mh - 1, Math.floor(fy)));
      const iy1 = Math.max(0, Math.min(mh - 1, iy0 + 1));
      const wy = Math.max(0, Math.min(1, fy - iy0));
      const row0 = iy0 * mw;
      const row1 = iy1 * mw;
      const dstRow = ly * bw;

      for (let lx = 0; lx < bw; lx++) {
        const gx = gx0 + lx;
        const fx = ((gx + 0.5 - tl.x) / tl.w) * d.pW - 0.5 - d.mx0;
        const ix0 = Math.max(0, Math.min(mw - 1, Math.floor(fx)));
        const ix1 = Math.max(0, Math.min(mw - 1, ix0 + 1));
        const wx = Math.max(0, Math.min(1, fx - ix0));

        const v00 = logits[row0 + ix0];
        const v10 = logits[row0 + ix1];
        const v01 = logits[row1 + ix0];
        const v11 = logits[row1 + ix1];
        const val = (v00 * (1 - wx) + v10 * wx) * (1 - wy) + (v01 * (1 - wx) + v11 * wx) * wy;

        if (val >= localThresh) {
          binMask[dstRow + lx] = 1;
          rawCount++;
        }
      }
    }

    if (rawCount < minAreaPx) return null;

    if (minSide >= 26) {
      const trimmed = morphDisk(binMask, bw, bh, 1, false);
      let trimCnt = 0;
      for (let i = 0; i < trimmed.length; i++) trimCnt += trimmed[i];
      if (trimCnt >= Math.max(minAreaPx, rawCount * 0.72)) {
        binMask = trimmed;
        rawCount = trimCnt;
      }
    }

    const openR = minSide >= 64 ? 3 : (minSide >= 28 ? 2 : (minSide >= 14 ? 1 : 0));
    if (openR > 0) {
      const opened = morphDisk(morphDisk(binMask, bw, bh, openR, false), bw, bh, openR, true);
      let openedCnt = 0;
      for (let i = 0; i < opened.length; i++) openedCnt += opened[i];
      if (openedCnt >= Math.max(minAreaPx, rawCount * 0.62)) {
        binMask = opened;
      }
    }

    const cc = keepLargestComponent(binMask, bw, bh);
    if (cc.count < minAreaPx) return null;
    binMask = cc.mask;

    const rawLoop = traceMaskOuterLoop(binMask, bw, bh, gx0, gy0, workW, workH);
    if (!rawLoop || rawLoop.length < 3) return null;

    const poly = smoothYoloContour(rawLoop, workW, workH, stabLevel);
    if (!poly || poly.length < 3) return null;

    const finalA = polyArea(poly);
    if (finalA < minAreaPx) return null;

    let pMinX = workW, pMaxX = 0, pMinY = workH, pMaxY = 0;
    for (const p of poly) {
      if (p[0] < pMinX) pMinX = p[0]; if (p[0] > pMaxX) pMaxX = p[0];
      if (p[1] < pMinY) pMinY = p[1]; if (p[1] > pMaxY) pMaxY = p[1];
    }

    return {
      poly,
      area: finalA,
      conf: d.conf,
      bbox: [pMinX, pMinY, pMaxX, pMaxY],
      touchEdge: pMinX <= 2 || pMinY <= 2 || pMaxX >= workW - 2 || pMaxY >= workH - 2
    };
  }

  /**
   * Auto-segment full 1x1 m outcrop window using multi-scale overlapping YOLO tiles.
   * Simultaneously populates per-window candidate cache (>= 0.05) for INSTANT Magic Klik!
   */
  GeoYOLO.segmentWindow = async function (sourceCanvas, win, params, onStatus) {
    if (!session) {
      await GeoYOLO.loadModel(null, onStatus);
    }

    const workW = win.workW;
    const workH = win.workH;
    const sizeM = win.sizeM || 1;
    const minDiamMm = params.minDiamMm != null ? params.minDiamMm : 2.0;
    const mmPerPx = win.mmPerPx || ((sizeM * 1000) / Math.max(workW, workH));
    const minAreaPx = Math.max(8, Math.PI * Math.pow((minDiamMm / mmPerPx) / 2, 2));
    const sens = params.sensitivity != null ? params.sensitivity : 50;
    const stabLevel = params.stabilizer != null ? params.stabilizer : 68;

    const tightness = params.yoloTightness != null ? params.yoloTightness : 74;
    const logitThresh = -0.25 + (tightness / 100) * 1.85;
    const confThresh = Math.max(0.12, Math.min(0.70, 0.65 - (sens / 100) * 0.55));

    const tiles = [{ name: 'Full 1×1 m', x: 0, y: 0, w: workW, h: workH, resBoost: 1.0 }];
    const origMax = Math.max(win.w, win.h);
    if (origMax >= 850 || params.yoloHighDetail) {
      const tw = Math.round(workW * 0.58), th = Math.round(workH * 0.58);
      const xs = [0, workW - tw], ys = [0, workH - th];
      let idx = 1;
      for (const y0 of ys) for (const x0 of xs) {
        tiles.push({ name: `Tile ${idx++}/4`, x: x0, y: y0, w: tw, h: th, resBoost: 1.45 });
      }
    }
    if (origMax >= 1650 && params.yoloHighDetail) {
      const tw = Math.round(workW * 0.40), th = Math.round(workH * 0.40);
      const xs = [0, Math.round((workW - tw) / 2), workW - tw];
      const ys = [0, Math.round((workH - th) / 2), workH - th];
      let idx = 1;
      for (const y0 of ys) for (const x0 of xs) {
        tiles.push({ name: `Detail ${idx++}/9`, x: x0, y: y0, w: tw, h: th, resBoost: 1.70 });
      }
    }

    const tc = document.createElement('canvas');
    const allPolys = [];
    const cachedEntries = [];

    for (let t = 0; t < tiles.length; t++) {
      const tl = tiles[t];
      if (onStatus) onStatus(`YOLO mendeteksi (${tl.name})...`, 10 + (t / tiles.length) * 80);
      await new Promise((r) => setTimeout(r, 0));

      tc.width = tl.w; tc.height = tl.h;
      tc.getContext('2d').drawImage(sourceCanvas, tl.x, tl.y, tl.w, tl.h, 0, 0, tl.w, tl.h);

      // Extract down to 0.05 in the SAME single forward pass so Magic Klik is INSTANT afterwards!
      const dets = await inferTile640(tc, 0.05, 280);
      for (const d of dets) {
        const cutMargin = 6;
        const cutLeft = tl.x > 0 && d.x1 <= cutMargin;
        const cutRight = (tl.x + tl.w) < workW && d.x2 >= (d.size - cutMargin);
        const cutTop = tl.y > 0 && d.y1 <= cutMargin;
        const cutBottom = (tl.y + tl.h) < workH && d.y2 >= (d.size - cutMargin);
        if (cutLeft || cutRight || cutTop || cutBottom) continue;

        // Precompute window bbox for O(1) instant Magic Klik lookup
        const bx0 = tl.x + (d.x1 / d.size) * tl.w;
        const by0 = tl.y + (d.y1 / d.size) * tl.h;
        const bx1 = tl.x + (d.x2 / d.size) * tl.w;
        const by1 = tl.y + (d.y2 / d.size) * tl.h;
        cachedEntries.push({ d, tl, bx0, by0, bx1, by1 });

        if (d.conf < confThresh) continue;

        const dec = decodeDetectionToPolygon(d, tl, workW, workH, logitThresh, minAreaPx, stabLevel);
        if (!dec) continue;

        allPolys.push({
          ...dec,
          priority: dec.conf * tl.resBoost
        });
      }
    }

    // Store warm candidate cache for instant Magic Klik on this window!
    windowCache.set(win.id, { workW, workH, entries: cachedEntries });

    if (onStatus) onStatus('Menggabungkan hasil tile & merapikan batas...', 94);
    allPolys.sort((a, b) => b.priority - a.priority);

    const fragments = [];
    const fragBboxes = [];
    let nextId = 1;

    for (const item of allPolys) {
      let cx = 0, cy = 0;
      for (const p of item.poly) { cx += p[0]; cy += p[1]; }
      cx /= item.poly.length; cy /= item.poly.length;

      let insideAccepted = false;
      for (let i = 0; i < fragments.length; i++) {
        const bb = fragBboxes[i];
        if (cx >= bb[0] && cx <= bb[2] && cy >= bb[1] && cy <= bb[3]) {
          if (window.GeoSeg.pointInPolygon(cx, cy, fragments[i].polygon)) {
            insideAccepted = true;
            break;
          }
        }
      }
      if (insideAccepted) continue;

      const origA = item.area;
      const clipped = window.GeoSeg.clipNewFragmentAgainstLocked(item.poly, fragments, workW, workH, cx, cy, Math.min(60, stabLevel));
      if (!clipped || clipped.length < 3) continue;
      const remA = polyArea(clipped);
      if (remA < minAreaPx || remA < origA * 0.78) continue;

      fragments.push({
        id: 'yolo_' + (nextId++),
        polygon: clipped,
        touchEdge: item.touchEdge,
        source: 'yolo'
      });
      fragBboxes.push(item.bbox);
    }

    return fragments;
  };

  /**
   * INSTANT MAGIC KLIK (YOLO):
   * 1. Checks warm per-window cache first -> ~5 ms (zero neural net latency!)
   * 2. Only if uncached/missed, runs 1 fast zoomed local crop centered on (wx, wy)
   *    and caches all nearby detections so subsequent clicks are instant too!
   */
  GeoYOLO.magicClickRock = async function (sourceCanvas, win, wx, wy, params, existingFragments, onStatus) {
    if (!session) {
      await GeoYOLO.loadModel(null, onStatus);
    }

    const workW = win.workW;
    const workH = win.workH;
    const sizeM = win.sizeM || 1;
    const minDiamMm = params.minDiamMm != null ? params.minDiamMm : 2.0;
    const mmPerPx = win.mmPerPx || ((sizeM * 1000) / Math.max(workW, workH));
    const minAreaPx = Math.max(6, Math.PI * Math.pow((minDiamMm / mmPerPx) / 2, 2));
    const stabLevel = params.stabilizer != null ? params.stabilizer : 68;
    const tightness = params.yoloTightness != null ? params.yoloTightness : 74;
    const logitThresh = -0.25 + (tightness / 100) * 1.85;

    // Ultra-fast O(N) polygon point test (skips full 900x900 mask rasterization!)
    const locked = existingFragments || [];
    for (let i = 0; i < locked.length; i++) {
      if (window.GeoSeg.pointInPolygon(wx, wy, locked[i].polygon)) {
        return { blockedByExisting: true };
      }
    }

    const pickBestFromEntries = (entries) => {
      let best = null;
      const offsets = [[4, 0], [-4, 0], [0, 4], [0, -4], [3, 3], [-3, -3], [3, -3], [-3, 3]];
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i];
        if (wx < e.bx0 - 6 || wx > e.bx1 + 6 || wy < e.by0 - 6 || wy > e.by1 + 6) continue;
        const dec = decodeDetectionToPolygon(e.d, e.tl, workW, workH, logitThresh, minAreaPx, stabLevel);
        if (!dec) continue;

        let hits = window.GeoSeg.pointInPolygon(wx, wy, dec.poly);
        if (!hits) {
          for (let k = 0; k < offsets.length; k++) {
            if (window.GeoSeg.pointInPolygon(wx + offsets[k][0], wy + offsets[k][1], dec.poly)) {
              hits = true;
              break;
            }
          }
        }
        if (!hits) continue;

        const score = dec.conf * (e.tl.resBoost || 1.0);
        if (!best || score > best.score) best = { ...dec, score };
      }
      return best;
    };

    // STEP 1: Instant Cache Lookup (~5 ms!)
    let cacheObj = windowCache.get(win.id);
    if (cacheObj && (cacheObj.workW !== workW || cacheObj.workH !== workH)) {
      windowCache.delete(win.id);
      cacheObj = null;
    }

    let bestCand = cacheObj ? pickBestFromEntries(cacheObj.entries) : null;

    // STEP 2: Fast 1-Crop Zoomed Fallback (only if not found in warm cache!)
    if (!bestCand) {
      if (onStatus) onStatus('Magic Klik mendeteksi...', 45);
      const minDim = Math.min(workW, workH);
      const sz = Math.max(220, Math.min(minDim, Math.round(minDim * 0.42)));
      const x0 = Math.max(0, Math.min(workW - sz, Math.round(wx - sz / 2)));
      const y0 = Math.max(0, Math.min(workH - sz, Math.round(wy - sz / 2)));
      const tl = { x: x0, y: y0, w: sz, h: sz, resBoost: 1.55 };

      const tc = document.createElement('canvas');
      tc.width = tl.w; tc.height = tl.h;
      tc.getContext('2d').drawImage(sourceCanvas, tl.x, tl.y, tl.w, tl.h, 0, 0, tl.w, tl.h);

      const dets = await inferTile640(tc, 0.05, 160);
      const newEntries = [];
      for (const d of dets) {
        const bx0 = tl.x + (d.x1 / d.size) * tl.w;
        const by0 = tl.y + (d.y1 / d.size) * tl.h;
        const bx1 = tl.x + (d.x2 / d.size) * tl.w;
        const by1 = tl.y + (d.y2 / d.size) * tl.h;
        newEntries.push({ d, tl, bx0, by0, bx1, by1 });
      }

      if (!cacheObj) {
        cacheObj = { workW, workH, entries: newEntries };
        windowCache.set(win.id, cacheObj);
      } else {
        for (const ne of newEntries) cacheObj.entries.push(ne);
      }

      bestCand = pickBestFromEntries(newEntries);
    }

    if (!bestCand) return null;

    // Only clip against locked fragments whose bbox actually overlaps bestCand (fast!)
    const nearbyLocked = [];
    const cb = bestCand.bbox;
    for (let i = 0; i < locked.length; i++) {
      const poly = locked[i].polygon;
      let lx0 = 1e9, lx1 = -1e9, ly0 = 1e9, ly1 = -1e9;
      for (let k = 0; k < poly.length; k++) {
        if (poly[k][0] < lx0) lx0 = poly[k][0]; if (poly[k][0] > lx1) lx1 = poly[k][0];
        if (poly[k][1] < ly0) ly0 = poly[k][1]; if (poly[k][1] > ly1) ly1 = poly[k][1];
      }
      if (lx1 >= cb[0] - 2 && lx0 <= cb[2] + 2 && ly1 >= cb[1] - 2 && ly0 <= cb[3] + 2) {
        nearbyLocked.push(locked[i]);
      }
    }

    const clipped = nearbyLocked.length > 0
      ? window.GeoSeg.clipNewFragmentAgainstLocked(bestCand.poly, nearbyLocked, workW, workH, wx, wy, Math.min(60, stabLevel))
      : bestCand.poly;
    if (!clipped || clipped.length < 3 || polyArea(clipped) < minAreaPx) return null;

    return {
      polygon: clipped,
      touchEdge: bestCand.touchEdge,
      conf: bestCand.conf,
      source: 'yolo_magic'
    };
  };

  global.GeoYOLO = GeoYOLO;
})(window);
