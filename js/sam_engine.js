/* ============================================================================
   GeoScreen — Meta Segment Anything (SAM) In-Browser Engine (js/sam_engine.js)
   Powered by Transformers.js v3 + Xenova/slimsam-77-uniform (~40 MB, cached!)
   - True pixel-level neural object segmentation (NOT color/shadow thresholding!)
   - Precomputes & caches ViT image embeddings ONCE per 1x1 m window
   - Instant SAM Magic Klik Batu (< 0.15s per click!): hugs true subangular rock edge
   - SAM Auto-Grid Mode: detects whole rock clasts across the 1x1 m window,
     rejecting twigs/leaves/background & keeping 1 big shaded rock as 1 object!
   - Works locally via Buka_GeoScreen.bat AND online via Netlify Drop (no API key!)
   ============================================================================ */

const MODEL_ID = 'Xenova/slimsam-77-uniform';
const TRANSFORMERS_CDN = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@3';

let tfModule = null;
let samModel = null;
let samProcessor = null;
let samDevice = 'wasm';
let loadingPromise = null;

// Embedding cache keyed by windowId + crop signature
const embeddingCache = new Map();

function isFileProtocol() {
  return typeof window !== 'undefined' && window.location && window.location.protocol === 'file:';
}

const GeoSAM = {
  isReady() {
    return !!(samModel && samProcessor);
  },

  getDevice() {
    return samDevice;
  },

  clearCache(winId) {
    if (winId) {
      for (const k of embeddingCache.keys()) {
        if (k.startsWith(winId + '|')) embeddingCache.delete(k);
      }
    } else {
      embeddingCache.clear();
    }
  },

  /**
   * Load Transformers.js v3 + Xenova/slimsam-77-uniform (cached automatically in Browser CacheStorage!)
   */
  async ensureLoaded(onProgress) {
    if (samModel && samProcessor) return true;
    if (isFileProtocol()) {
      throw new Error('Model SAM tidak bisa dimuat lewat file://. Tutup tab ini lalu klik dua kali "Buka_GeoScreen.bat" di folder aplikasi (atau buka lewat link Netlify).');
    }
    if (loadingPromise) return loadingPromise;

    loadingPromise = (async () => {
      try {
        if (onProgress) onProgress('Memuat engine AI SAM (Transformers.js)...', 5);
        tfModule = await import(TRANSFORMERS_CDN);
        const { SamModel, AutoProcessor, env } = tfModule;

        // Allow browser cache so ~40 MB SlimSAM weights are only downloaded ONCE!
        env.allowLocalModels = false;
        env.useBrowserCache = true;

        const progressCb = (info) => {
          if (!onProgress || !info) return;
          if (info.status === 'progress' && typeof info.progress === 'number') {
            const fname = info.file ? info.file.split('/').pop() : 'model';
            onProgress(`Mengunduh model SAM (${fname}): ${Math.round(info.progress)}%`, 10 + info.progress * 0.75);
          } else if (info.status === 'initiate') {
            onProgress('Menyiapkan bobot AI Segment Anything (tersimpan di cache)...', 12);
          } else if (info.status === 'ready') {
            onProgress('Model SAM siap digunakan!', 95);
          }
        };

        // Try WebGPU first for blazing speed; cleanly fall back to WASM on older GPUs
        const hasWebGPU = typeof navigator !== 'undefined' && !!navigator.gpu;
        let loaded = false;
        if (hasWebGPU) {
          try {
            if (onProgress) onProgress('Menginisialisasi SAM (WebGPU)...', 15);
            samModel = await SamModel.from_pretrained(MODEL_ID, {
              device: 'webgpu',
              progress_callback: progressCb
            });
            samDevice = 'webgpu';
            loaded = true;
          } catch (gpuErr) {
            console.warn('WebGPU fallback to WASM:', gpuErr);
            samModel = null;
          }
        }

        if (!loaded) {
          if (onProgress) onProgress('Menginisialisasi SAM (CPU/WASM)...', 18);
          samModel = await SamModel.from_pretrained(MODEL_ID, {
            device: 'wasm',
            progress_callback: progressCb
          });
          samDevice = 'wasm';
        }

        if (onProgress) onProgress('Memuat processor SAM...', 92);
        samProcessor = await AutoProcessor.from_pretrained(MODEL_ID);

        if (onProgress) onProgress(`SAM AI siap (${samDevice.toUpperCase()})!`, 100);
        return true;
      } catch (err) {
        samModel = null;
        samProcessor = null;
        throw err;
      } finally {
        loadingPromise = null;
      }
    })();

    return loadingPromise;
  },

  /**
   * Compute & cache the ViT image embedding ONCE per 1x1 m window.
   * Subsequent Magic Klik clicks decode masks in < 0.15 seconds!
   */
  async ensureWindowEmbedding(sourceCanvas, win, onProgress) {
    await GeoSAM.ensureLoaded(onProgress);

    const key = `${win.id}|${Math.round(win.x)},${Math.round(win.y)},${Math.round(win.w)},${Math.round(win.h)}|${win.workW}x${win.workH}`;
    if (embeddingCache.has(key)) {
      return embeddingCache.get(key);
    }

    if (onProgress) onProgress('SAM sedang membaca struktur batuan di window ini (1× per foto)...', 55);
    const { RawImage } = tfModule;

    // Convert window canvas to RawImage
    const dataUrl = sourceCanvas.toDataURL('image/jpeg', 0.94);
    const rawImage = await RawImage.read(dataUrl);
    const imageInputs = await samProcessor(rawImage);
    const embeddings = await samModel.get_image_embeddings(imageInputs);

    const entry = {
      key,
      embeddings,
      original_sizes: imageInputs.original_sizes,
      reshaped_input_sizes: imageInputs.reshaped_input_sizes,
      workW: win.workW,
      workH: win.workH
    };

    // Keep up to 8 window embeddings cached in memory to stay RAM-friendly
    if (embeddingCache.size >= 8) {
      const oldestKey = embeddingCache.keys().next().value;
      embeddingCache.delete(oldestKey);
    }
    embeddingCache.set(key, entry);
    return entry;
  },

  /**
   * Interactive Multi-Point (+ / -) + Box Prompt Decoder:
   * Supports ANY combination of:
   * - posPoints: [[x, y], ...] (Left-Click: merge shaded/darker parts of 1 big rock!)
   * - negPoints: [[x, y], ...] (Right-Click: push boundary back out of leaked dirt!)
   * - box: [x0, y0, x1, y1]    (SAM Kotak: lock SAM strictly to 1 whole boulder/cobble!)
   */
  async decodeInteractivePrompt(entry, promptState, options) {
    const { Tensor } = tfModule;
    const { embeddings, original_sizes, reshaped_input_sizes, workW, workH } = entry;
    const [rH, rW] = reshaped_input_sizes[0];
    const sx = rW / workW;
    const sy = rH / workH;

    const posPts = (promptState && promptState.posPoints) || [];
    const negPts = (promptState && promptState.negPoints) || [];
    const box = promptState && promptState.box;

    if (posPts.length === 0 && !box) return null;

    const modelArgs = { ...embeddings };

    if (posPts.length > 0 || negPts.length > 0) {
      const coords = [];
      const labels = [];
      for (const [px, py] of posPts) {
        coords.push(Math.max(0, Math.min(rW, px * sx)));
        coords.push(Math.max(0, Math.min(rH, py * sy)));
        labels.push(1n);
      }
      for (const [nx, ny] of negPts) {
        coords.push(Math.max(0, Math.min(rW, nx * sx)));
        coords.push(Math.max(0, Math.min(rH, ny * sy)));
        labels.push(0n);
      }
      const numPts = labels.length;
      modelArgs.input_points = new Tensor('float32', coords, [1, 1, numPts, 2]);
      modelArgs.input_labels = new Tensor('int64', labels, [1, 1, numPts]);
    }

    if (box && box.length === 4) {
      const bx0 = Math.max(0, Math.min(rW, Math.min(box[0], box[2]) * sx));
      const by0 = Math.max(0, Math.min(rH, Math.min(box[1], box[3]) * sy));
      const bx1 = Math.max(bx0 + 2, Math.min(rW, Math.max(box[0], box[2]) * sx));
      const by1 = Math.max(by0 + 2, Math.min(rH, Math.max(box[1], box[3]) * sy));
      modelArgs.input_boxes = new Tensor('float32', [bx0, by0, bx1, by1], [1, 1, 4]);
    }

    const outputs = await samModel(modelArgs);
    const masks = await samProcessor.post_process_masks(
      outputs.pred_masks,
      original_sizes,
      reshaped_input_sizes
    );

    const maskTensor = masks[0];
    const dims = maskTensor.dims;
    const numMasks = dims.length === 4 ? dims[1] : dims[0];
    const mH = dims[dims.length - 2];
    const mW = dims[dims.length - 1];
    const maskData = maskTensor.data;
    const scores = outputs.iou_scores.data;

    const scalePref = (options && options.scalePref) || 'auto';
    const maxAreaFrac = (options && options.maxAreaFrac) || 0.16;
    const minAreaPx = (options && options.minAreaPx) || 10;
    const occupiedMask = (options && options.occupiedMask) || null;
    const planeSize = mW * mH;
    const scaleX = workW / mW;
    const scaleY = workH / mH;

    const candidates = [];
    for (let m = 0; m < numMasks; m++) {
      const off = m * planeSize;
      let cnt = 0;
      let occOverlap = 0;
      for (let i = 0; i < planeSize; i++) {
        if (maskData[off + i]) {
          cnt++;
          if (occupiedMask) {
            const my = (i / mW) | 0;
            const mx = i - my * mW;
            const gx = Math.min(workW - 1, Math.round(mx * scaleX));
            const gy = Math.min(workH - 1, Math.round(my * scaleY));
            if (occupiedMask[gy * workW + gx]) occOverlap++;
          }
        }
      }
      const frac = cnt / planeSize;
      const overlapRatio = cnt > 0 ? occOverlap / cnt : 0;
      // Penalize masks that engulf already-locked rocks or explode across background!
      const effScore = Number(scores[m] || 0) - overlapRatio * 0.65 - (frac > maxAreaFrac ? 0.8 : 0);
      candidates.push({ m, off, cnt, frac, overlapRatio, iou: Number(scores[m] || 0), effScore });
    }

    let chosen = null;
    if (scalePref === 'small' && candidates[0] && candidates[0].cnt >= minAreaPx) {
      chosen = candidates[0];
    } else if (scalePref === 'medium' && candidates[1] && candidates[1].cnt >= minAreaPx && candidates[1].frac <= maxAreaFrac * 1.4) {
      chosen = candidates[1];
    } else if (scalePref === 'large' && candidates[2] && candidates[2].cnt >= minAreaPx && candidates[2].frac <= 0.28) {
      chosen = candidates[2];
    } else {
      // Auto geological selector: strictly prevent exploding across the outcrop or engulfing locked rocks!
      const valid = candidates.filter((c) => c.cnt >= minAreaPx && c.frac <= maxAreaFrac && c.overlapRatio < 0.35);
      if (valid.length > 0) {
        valid.sort((a, b) => b.effScore - a.effScore);
        chosen = valid[0];
      } else {
        const nonEmpty = candidates.filter((c) => c.cnt >= minAreaPx && c.frac <= 0.28).sort((a, b) => a.cnt - b.cnt);
        if (nonEmpty.length > 0) chosen = nonEmpty[0];
      }
    }
    if (!chosen) return null;

    // Seed flood-fill from ALL positive points (or box center) so multi-point rocks stay connected & clean!
    const off = chosen.off;
    const vis = new Uint8Array(planeSize);
    const q = new Int32Array(planeSize);
    let head = 0, tail = 0;

    const seedList = posPts.length > 0
      ? posPts
      : [[0.5 * (box[0] + box[2]), 0.5 * (box[1] + box[3])]];

    for (const [px, py] of seedList) {
      const msx = Math.max(0, Math.min(mW - 1, Math.round((px / workW) * (mW - 1))));
      const msy = Math.max(0, Math.min(mH - 1, Math.round((py / workH) * (mH - 1))));
      let foundSeed = -1;
      for (let r = 0; r <= 8 && foundSeed < 0; r++) {
        for (let dy = -r; dy <= r && foundSeed < 0; dy++) {
          for (let dx = -r; dx <= r && foundSeed < 0; dx++) {
            const xx = msx + dx, yy = msy + dy;
            if (xx >= 0 && xx < mW && yy >= 0 && yy < mH && maskData[off + yy * mW + xx]) {
              foundSeed = yy * mW + xx;
            }
          }
        }
      }
      if (foundSeed >= 0 && !vis[foundSeed]) {
        vis[foundSeed] = 1;
        q[tail++] = foundSeed;
      }
    }
    if (tail === 0) return null;

    const pixels = [];
    let minx = workW, maxx = 0, miny = workH, maxy = 0;

    // If box prompt is active, gently clamp stray pixels far outside the box (with 8% margin)
    let boxClamp = null;
    if (box && box.length === 4) {
      const bx0 = Math.min(box[0], box[2]), bx1 = Math.max(box[0], box[2]);
      const by0 = Math.min(box[1], box[3]), by1 = Math.max(box[1], box[3]);
      const padX = Math.max(6, (bx1 - bx0) * 0.08);
      const padY = Math.max(6, (by1 - by0) * 0.08);
      boxClamp = [bx0 - padX, by0 - padY, bx1 + padX, by1 + padY];
    }

    while (head < tail) {
      const cur = q[head++];
      const my = (cur / mW) | 0;
      const mx = cur - my * mW;
      const gx = Math.max(0, Math.min(workW - 1, Math.round(mx * scaleX)));
      const gy = Math.max(0, Math.min(workH - 1, Math.round(my * scaleY)));
      if (boxClamp && (gx < boxClamp[0] || gx > boxClamp[2] || gy < boxClamp[1] || gy > boxClamp[3])) {
        continue;
      }
      pixels.push(gy * workW + gx);
      if (gx < minx) minx = gx; if (gx > maxx) maxx = gx;
      if (gy < miny) miny = gy; if (gy > maxy) maxy = gy;

      if (mx > 0 && maskData[off + cur - 1] && !vis[cur - 1]) { vis[cur - 1] = 1; q[tail++] = cur - 1; }
      if (mx < mW - 1 && maskData[off + cur + 1] && !vis[cur + 1]) { vis[cur + 1] = 1; q[tail++] = cur + 1; }
      if (my > 0 && maskData[off + cur - mW] && !vis[cur - mW]) { vis[cur - mW] = 1; q[tail++] = cur - mW; }
      if (my < mH - 1 && maskData[off + cur + mW] && !vis[cur + mW]) { vis[cur + mW] = 1; q[tail++] = cur + mW; }
    }

    if (pixels.length < minAreaPx) return null;
    return {
      pixels, minx, miny, maxx, maxy,
      area: pixels.length,
      iou: chosen.iou,
      touchEdge: minx <= 1 || miny <= 1 || maxx >= workW - 2 || maxy >= workH - 2
    };
  },

  /**
   * Run Live Interactive SAM Draft (supports Multi-Point +/- AND Box Prompt!)
   * Clips preview cleanly outside already-locked fragments so existing rocks NEVER change!
   */
  async interactiveRefineRock(sourceCanvas, win, promptState, params, existingFragments, onProgress) {
    const entry = await GeoSAM.ensureWindowEmbedding(sourceCanvas, win, onProgress);
    const { workW, workH } = entry;
    const occupiedMask = window.GeoSeg.buildOccupiedMask(existingFragments, workW, workH);

    const decoded = await GeoSAM.decodeInteractivePrompt(entry, promptState, {
      scalePref: params.samScalePref || 'auto',
      maxAreaFrac: 0.16,
      minAreaPx: 10,
      occupiedMask
    });
    if (!decoded) return null;

    const stabLevel = params.stabilizer != null ? params.stabilizer : 55;
    let poly = window.GeoSeg.maskPixelsToPolygon(
      decoded.pixels, decoded.minx, decoded.miny, decoded.maxx, decoded.maxy,
      workW, workH, stabLevel
    );
    if (!poly || poly.length < 3) return null;

    // Seed center for non-intersecting clipping
    const seedX = promptState.posPoints && promptState.posPoints.length > 0
      ? promptState.posPoints[0][0]
      : 0.5 * (promptState.box[0] + promptState.box[2]);
    const seedY = promptState.posPoints && promptState.posPoints.length > 0
      ? promptState.posPoints[0][1]
      : 0.5 * (promptState.box[1] + promptState.box[3]);

    poly = window.GeoSeg.clipNewFragmentAgainstLocked(poly, existingFragments, workW, workH, seedX, seedY, Math.min(55, stabLevel));
    if (!poly || poly.length < 3) return null;

    let touchEdge = false;
    for (const p of poly) {
      if (p[0] <= 1.5 || p[0] >= workW - 1.5 || p[1] <= 1.5 || p[1] >= workH - 1.5) { touchEdge = true; break; }
    }
    return { polygon: poly, touchEdge, iou: decoded.iou, source: 'sam' };
  },

  /**
   * Tutup Lekukan Daun (Leaf/Twig Notch Filler):
   * Computes smooth convex hull of a rock polygon to bridge concave bites
   * caused by leaves, twigs, or small shadows covering the rock's edge!
   */
  fillLeafNotches(poly, w, h, stabLevel) {
    if (!poly || poly.length < 4) return poly;
    const sorted = poly.slice().sort((a, b) => a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [];
    for (let i = 0; i < sorted.length; i++) {
      while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], sorted[i]) <= 0) lo.pop();
      lo.push(sorted[i]);
    }
    const hi = [];
    for (let i = sorted.length - 1; i >= 0; i--) {
      while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], sorted[i]) <= 0) hi.pop();
      hi.push(sorted[i]);
    }
    const hull = lo.slice(0, -1).concat(hi.slice(0, -1));
    if (hull.length < 3) return poly;
    return window.GeoSeg.stabilizePolygon(hull, w, h, Math.min(55, stabLevel != null ? stabLevel : 45)) || hull;
  },

  /**
   * Decode a single point prompt (x, y) in working window coordinates using cached embeddings.
   * Returns { pixels, minx, miny, maxx, maxy, iou, area } for the best rock mask!
   */
  async decodePoint(entry, x, y, options) {
    const { Tensor } = tfModule;
    const { embeddings, original_sizes, reshaped_input_sizes, workW, workH } = entry;

    const [rH, rW] = reshaped_input_sizes[0];
    const nx = Math.max(0, Math.min(1, x / workW));
    const ny = Math.max(0, Math.min(1, y / workH));

    // Support optional negative background points if provided
    const coords = [nx * rW, ny * rH];
    const labels = [1n];
    if (options && Array.isArray(options.negPoints)) {
      for (const [bx, by] of options.negPoints) {
        coords.push(Math.max(0, Math.min(1, bx / workW)) * rW);
        coords.push(Math.max(0, Math.min(1, by / workH)) * rH);
        labels.push(0n);
      }
    }

    const numPts = labels.length;
    const input_points = new Tensor('float32', coords, [1, 1, numPts, 2]);
    const input_labels = new Tensor('int64', labels, [1, 1, numPts]);

    const outputs = await samModel({
      ...embeddings,
      input_points,
      input_labels
    });

    const masks = await samProcessor.post_process_masks(
      outputs.pred_masks,
      original_sizes,
      reshaped_input_sizes
    );

    // masks[0] has shape [1, 3, H, W] (3 hierarchical masks: 0=fine, 1=medium, 2=whole/large)
    const maskTensor = masks[0];
    const dims = maskTensor.dims; // [1, 3, H, W] or [3, H, W]
    const numMasks = dims.length === 4 ? dims[1] : dims[0];
    const mH = dims[dims.length - 2];
    const mW = dims[dims.length - 1];
    const maskData = maskTensor.data;
    const scores = outputs.iou_scores.data; // Float32Array length 3

    const scalePref = (options && options.scalePref) || 'auto'; // 'auto' | 'small' | 'medium' | 'large'
    const maxAreaFrac = (options && options.maxAreaFrac) || 0.24;
    const minAreaPx = (options && options.minAreaPx) || 12;
    const planeSize = mW * mH;

    // Evaluate all 3 SAM mask levels and pick the best rock-sized mask!
    const candidates = [];
    for (let m = 0; m < numMasks; m++) {
      const off = m * planeSize;
      let cnt = 0;
      for (let i = 0; i < planeSize; i++) {
        if (maskData[off + i]) cnt++;
      }
      const frac = cnt / planeSize;
      const iou = Number(scores[m] || 0);
      candidates.push({ m, off, cnt, frac, iou });
    }

    let chosen = null;
    if (scalePref === 'small' && candidates[0] && candidates[0].cnt >= minAreaPx) {
      chosen = candidates[0];
    } else if (scalePref === 'medium' && candidates[1] && candidates[1].cnt >= minAreaPx && candidates[1].frac <= maxAreaFrac) {
      chosen = candidates[1];
    } else if (scalePref === 'large' && candidates[2] && candidates[2].cnt >= minAreaPx && candidates[2].frac <= maxAreaFrac * 1.4) {
      chosen = candidates[2];
    } else {
      // Auto geological selector: reject giant outcrop background (> maxAreaFrac), pick highest IoU!
      const valid = candidates.filter((c) => c.cnt >= minAreaPx && c.frac <= maxAreaFrac);
      if (valid.length > 0) {
        valid.sort((a, b) => b.iou - a.iou);
        chosen = valid[0];
      } else {
        // Fallback: pick smallest non-empty mask if all exceeded maxAreaFrac
        const nonEmpty = candidates.filter((c) => c.cnt >= minAreaPx).sort((a, b) => a.cnt - b.cnt);
        if (nonEmpty.length > 0 && nonEmpty[0].frac <= 0.45) chosen = nonEmpty[0];
      }
    }

    if (!chosen) return null;

    // Extract ONLY the connected component containing the clicked point (prevents stray disconnected islands!)
    const sx = Math.max(0, Math.min(mW - 1, Math.round(nx * (mW - 1))));
    const sy = Math.max(0, Math.min(mH - 1, Math.round(ny * (mH - 1))));
    const off = chosen.off;

    // Find seed pixel near click if click was 1-2px off mask
    let seedIdx = -1;
    for (let r = 0; r <= 6 && seedIdx < 0; r++) {
      for (let dy = -r; dy <= r && seedIdx < 0; dy++) {
        for (let dx = -r; dx <= r && seedIdx < 0; dx++) {
          const xx = sx + dx, yy = sy + dy;
          if (xx >= 0 && xx < mW && yy >= 0 && yy < mH && maskData[off + yy * mW + xx]) {
            seedIdx = yy * mW + xx;
          }
        }
      }
    }
    if (seedIdx < 0) return null;

    const vis = new Uint8Array(planeSize);
    const q = new Int32Array(planeSize);
    let head = 0, tail = 0;
    vis[seedIdx] = 1;
    q[tail++] = seedIdx;

    const scaleX = workW / mW;
    const scaleY = workH / mH;
    const pixels = [];
    let minx = workW, maxx = 0, miny = workH, maxy = 0;

    while (head < tail) {
      const cur = q[head++];
      const my = (cur / mW) | 0;
      const mx = cur - my * mW;
      const gx = Math.max(0, Math.min(workW - 1, Math.round(mx * scaleX)));
      const gy = Math.max(0, Math.min(workH - 1, Math.round(my * scaleY)));
      pixels.push(gy * workW + gx);
      if (gx < minx) minx = gx; if (gx > maxx) maxx = gx;
      if (gy < miny) miny = gy; if (gy > maxy) maxy = gy;

      if (mx > 0 && maskData[off + cur - 1] && !vis[cur - 1]) { vis[cur - 1] = 1; q[tail++] = cur - 1; }
      if (mx < mW - 1 && maskData[off + cur + 1] && !vis[cur + 1]) { vis[cur + 1] = 1; q[tail++] = cur + 1; }
      if (my > 0 && maskData[off + cur - mW] && !vis[cur - mW]) { vis[cur - mW] = 1; q[tail++] = cur - mW; }
      if (my < mH - 1 && maskData[off + cur + mW] && !vis[cur + mW]) { vis[cur + mW] = 1; q[tail++] = cur + mW; }
    }

    if (pixels.length < minAreaPx) return null;
    return {
      pixels,
      minx, miny, maxx, maxy,
      area: pixels.length,
      iou: chosen.iou,
      touchEdge: minx <= 1 || miny <= 1 || maxx >= workW - 2 || maxy >= workH - 2
    };
  },

  /**
   * SAM Magic Klik Batu (1 Click = 1 Exact Neural-Segmented Rock!):
   * Encodes window once (cached), then decodes exact rock shape in < 0.15s!
   * Existing fragments stay 100% LOCKED — new fragment clips neatly if touching!
   */
  async magicClickRock(sourceCanvas, win, x, y, params, existingFragments, onProgress) {
    const entry = await GeoSAM.ensureWindowEmbedding(sourceCanvas, win, onProgress);
    const { workW, workH } = entry;

    const occupied = window.GeoSeg.buildOccupiedMask(existingFragments, workW, workH);
    const ix = Math.max(0, Math.min(workW - 1, Math.round(x)));
    const iy = Math.max(0, Math.min(workH - 1, Math.round(y)));
    if (occupied[iy * workW + ix]) {
      return { blockedByExisting: true };
    }

    const decoded = await GeoSAM.decodePoint(entry, x, y, {
      scalePref: params.samScalePref || 'auto',
      maxAreaFrac: 0.28,
      minAreaPx: 10
    });
    if (!decoded) return null;

    const stabLevel = params.stabilizer != null ? params.stabilizer : 55;
    let poly = window.GeoSeg.maskPixelsToPolygon(
      decoded.pixels, decoded.minx, decoded.miny, decoded.maxx, decoded.maxy,
      workW, workH, stabLevel
    );
    if (!poly || poly.length < 3) return null;

    // Guarantee ZERO intersection with locked existing fragments
    poly = window.GeoSeg.clipNewFragmentAgainstLocked(poly, existingFragments, workW, workH, x, y, Math.min(55, stabLevel));
    if (!poly || poly.length < 3) return null;

    let touchEdge = false;
    for (const p of poly) {
      if (p[0] <= 1.5 || p[0] >= workW - 1.5 || p[1] <= 1.5 || p[1] >= workH - 1.5) { touchEdge = true; break; }
    }
    return { polygon: poly, touchEdge, iou: decoded.iou, source: 'sam' };
  },

  /**
   * SAM Auto-Segment Everything Grid for 1x1 m Outcrop Window:
   * Samples a clean point grid over rock-valid regions (skipping vegetation/tools),
   * filters by SAM IoU confidence + Wentworth > 2mm + shape compactness (rejects twigs/soil sheets),
   * and returns crisp, non-overlapping whole-rock polygons!
   */
  async autoSegmentWindow(sourceCanvas, win, params, onProgress) {
    const entry = await GeoSAM.ensureWindowEmbedding(sourceCanvas, win, onProgress);
    const { workW, workH } = entry;
    const feat = win.features;
    const excl = feat ? window.GeoSeg.buildExcludeMask(feat, params, win.manualExclude) : new Uint8Array(workW * workH);

    const sizeM = win.sizeM || 1;
    const minDiamMm = params.minDiamMm != null ? params.minDiamMm : 2.0;
    const mmPerPx = win.mmPerPx || ((sizeM * 1000) / Math.max(workW, workH));
    const minAreaPx = Math.max(12, Math.PI * Math.pow((minDiamMm / mmPerPx) / 2, 2));
    const sens = params.sensitivity != null ? params.sensitivity : 50;
    const stabLevel = params.stabilizer != null ? params.stabilizer : 55;

    // Grid resolution: 10x10 (100 probes, ~3-5s) or 14x14 (196 probes, High Detail!)
    const gridN = params.samHighDetail ? 14 : 10;
    // IoU confidence threshold mapped from sensitivity (higher sensitivity = lower IoU threshold)
    const minIou = 0.88 - (sens / 100) * 0.24; // ~0.76 at sens=50

    const rawCandidates = [];
    const covered = new Uint8Array(workW * workH);
    const totalPts = gridN * gridN;
    let stepIdx = 0;

    for (let gy = 0; gy < gridN; gy++) {
      const py = Math.round(((gy + 0.5) / gridN) * workH);
      for (let gx = 0; gx < gridN; gx++) {
        const px = Math.round(((gx + 0.5) / gridN) * workW);
        stepIdx++;

        if (excl[py * workW + px] || covered[py * workW + px]) continue;

        if (onProgress && (stepIdx % 5 === 0 || stepIdx === 1)) {
          onProgress(`SAM AI mendeteksi fragmen (${stepIdx}/${totalPts} titik)...`, 15 + (stepIdx / totalPts) * 75);
          await new Promise((r) => setTimeout(r, 0));
        }

        const dec = await GeoSAM.decodePoint(entry, px, py, {
          scalePref: params.samScalePref || 'auto',
          maxAreaFrac: 0.16,
          minAreaPx
        });

        if (!dec || dec.iou < minIou) continue;

        // Object-level geological quality filter on SAM mask (reject sticks, black plastic/shadows, green leaves, giant flat mud!)
        const bw = dec.maxx - dec.minx + 1;
        const bh = dec.maxy - dec.miny + 1;
        const extent = dec.area / Math.max(1, bw * bh);
        const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
        if (aspect > 3.0 && extent < 0.48 && !dec.touchEdge) continue;
        if (extent < 0.38 && !dec.touchEdge) continue;

        if (feat) {
          let sumExg = 0, sumTwig = 0, sumLum = 0, exclHits = 0;
          const stride = Math.max(1, Math.floor(dec.pixels.length / 80));
          let sCnt = 0;
          for (let k = 0; k < dec.pixels.length; k += stride) {
            const idx = dec.pixels[k];
            sumExg += feat.exg[idx];
            sumTwig += feat.twigMap[idx];
            sumLum += feat.lumGF[idx];
            if (excl[idx]) exclHits++;
            sCnt++;
          }
          // Reject ultra-dark black plastic / deep crevice shadow pits (meanLum < 50)
          if ((sumLum / sCnt) < 50) continue;
          if (params.ignoreVegetation && (sumExg / sCnt) > 0.042) continue;
          if ((exclHits / sCnt) > 0.30) continue;
          if ((sumTwig / sCnt) > 0.40) continue;
        }

        // Mark pixels as covered to avoid wasting decoder calls on the exact same rock
        for (let k = 0; k < dec.pixels.length; k++) covered[dec.pixels[k]] = 1;
        rawCandidates.push(dec);
      }
    }

    if (onProgress) onProgress('Menyusun kontur halus & mencegah tumpang-tindih...', 94);

    // Sort highest IoU & larger rocks first, build locked non-overlapping smooth polygons!
    rawCandidates.sort((a, b) => (b.iou * Math.sqrt(b.area)) - (a.iou * Math.sqrt(a.area)));

    const polyArea = (pts) => {
      let a = 0;
      for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
        a += p1[0] * p2[1] - p2[0] * p1[1];
      }
      return Math.abs(a) * 0.5;
    };

    const fragments = [];
    let nextId = 1;
    for (const dec of rawCandidates) {
      const poly = window.GeoSeg.maskPixelsToPolygon(
        dec.pixels, dec.minx, dec.miny, dec.maxx, dec.maxy,
        workW, workH, stabLevel
      );
      if (!poly || poly.length < 3) continue;

      let cx = 0, cy = 0;
      for (const p of poly) { cx += p[0]; cy += p[1]; }
      cx /= poly.length; cy /= poly.length;

      const origA = polyArea(poly);
      const clipped = window.GeoSeg.clipNewFragmentAgainstLocked(poly, fragments, workW, workH, cx, cy, Math.min(55, stabLevel));
      if (!clipped || clipped.length < 3) continue;
      const remA = polyArea(clipped);
      if (remA < minAreaPx || remA < origA * 0.60) continue;

      fragments.push({
        id: 'sam_' + (nextId++),
        polygon: clipped,
        touchEdge: dec.touchEdge,
        source: 'sam'
      });
    }

    // Bridge any rock split across tape/hammer
    const bridged = window.GeoSeg.bridgeAcrossOccluders(fragments, excl, workW, workH, stabLevel);
    return bridged;
  }
};

window.GeoSAM = GeoSAM;
window.dispatchEvent(new CustomEvent('geosam-ready'));
