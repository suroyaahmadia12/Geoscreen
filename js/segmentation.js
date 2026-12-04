/* ============================================================================
   GeoScreen v2.1 — Object-Centric Rock Clast Segmentation Engine
   - Edge-Preserving Guided Filter + Texture Coherence (Less Color-Dominant!)
   - Edge-Bounded Rock Core Expansion (Includes Weathered/Shaded Rock Rims!)
   - Crevice-Aware Same-Rock Merging (Prevents Splitting 1 Big Cobble Into Pieces,
     While Keeping Distinct Touching Stones Separated!)
   - Non-Intersecting Occlusion Geometry (Magic Klik & Pena Garis Never Cross!)
   - WYSIWYG Real-Time Stabilizer Support (Zero Post-Release Deformation on Pen!)
   ============================================================================ */

(function (global) {
  'use strict';

  const GeoSeg = {};

  /* ==================== FAST INTEGRAL IMAGE & GUIDED FILTER ==================== */
  function boxBlur(src, w, h, radius) {
    const r = Math.max(1, Math.round(radius));
    const out = new Float32Array(w * h);
    const stride = w + 1;
    const integral = new Float64Array((w + 1) * (h + 1));

    for (let y = 0; y < h; y++) {
      let rowSum = 0;
      const srcRow = y * w;
      const intRow = (y + 1) * stride;
      const prevRow = y * stride;
      for (let x = 0; x < w; x++) {
        rowSum += src[srcRow + x];
        integral[intRow + x + 1] = integral[prevRow + x + 1] + rowSum;
      }
    }

    for (let y = 0; y < h; y++) {
      const y0 = Math.max(0, y - r);
      const y1 = Math.min(h - 1, y + r);
      const ry0 = y0 * stride;
      const ry1 = (y1 + 1) * stride;
      const dy = y1 - y0 + 1;
      const outRow = y * w;

      for (let x = 0; x < w; x++) {
        const x0 = Math.max(0, x - r);
        const x1 = Math.min(w - 1, x + r);
        const area = dy * (x1 - x0 + 1);
        const sum =
          integral[ry1 + x1 + 1] -
          integral[ry0 + x1 + 1] -
          integral[ry1 + x0] +
          integral[ry0 + x0];
        out[outRow + x] = sum / area;
      }
    }
    return out;
  }

  function guidedFilter(I, p, w, h, r, eps) {
    const n = w * h;
    const meanI = boxBlur(I, w, h, r);
    const meanP = boxBlur(p, w, h, r);
    const Ip = new Float32Array(n);
    const II = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      Ip[i] = I[i] * p[i];
      II[i] = I[i] * I[i];
    }
    const meanIp = boxBlur(Ip, w, h, r);
    const meanII = boxBlur(II, w, h, r);
    const a = new Float32Array(n);
    const b = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const cov = meanIp[i] - meanI[i] * meanP[i];
      const varI = meanII[i] - meanI[i] * meanI[i];
      a[i] = cov / (varI + eps);
      b[i] = meanP[i] - a[i] * meanI[i];
    }
    const meanA = boxBlur(a, w, h, r);
    const meanB = boxBlur(b, w, h, r);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) out[i] = meanA[i] * I[i] + meanB[i];
    return out;
  }

  function dilate(mask, w, h, r) {
    if (r <= 0) return mask.slice();
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let count = 0;
      for (let x = 0; x < Math.min(w, r + 1); x++) count += mask[row + x];
      for (let x = 0; x < w; x++) {
        if (x + r < w && x > 0) count += mask[row + x + r];
        if (x - r - 1 >= 0) count -= mask[row + x - r - 1];
        if (count > 0) tmp[row + x] = 1;
      }
    }
    for (let x = 0; x < w; x++) {
      let count = 0;
      for (let y = 0; y < Math.min(h, r + 1); y++) count += tmp[y * w + x];
      for (let y = 0; y < h; y++) {
        if (y + r < h && y > 0) count += tmp[(y + r) * w + x];
        if (y - r - 1 >= 0) count -= tmp[(y - r - 1) * w + x];
        if (count > 0) out[y * w + x] = 1;
      }
    }
    return out;
  }

  function erode(mask, w, h, r) {
    if (r <= 0) return mask.slice();
    const tmp = new Uint8Array(w * h);
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let ok = 1;
        const x0 = Math.max(0, x - r), x1 = Math.min(w - 1, x + r);
        for (let k = x0; k <= x1; k++) { if (!mask[row + k]) { ok = 0; break; } }
        tmp[row + x] = ok;
      }
    }
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        let ok = 1;
        const y0 = Math.max(0, y - r), y1 = Math.min(h - 1, y + r);
        for (let k = y0; k <= y1; k++) { if (!tmp[k * w + x]) { ok = 0; break; } }
        out[y * w + x] = ok;
      }
    }
    return out;
  }

  /* ==================== FEATURE MAPS (STRUCTURAL + EDGE CREVICE + TEXTURE) ==================== */
  GeoSeg.computeFeatures = function (rgba, w, h, mmPerPx) {
    const n = w * h;
    const lum = new Float32Array(n);
    const lumNorm = new Float32Array(n);
    const aCh = new Float32Array(n);
    const byCh = new Float32Array(n);
    const chroma = new Float32Array(n);
    const sat = new Float32Array(n);
    const exg = new Float32Array(n);
    const blueTool = new Uint8Array(n);
    const orangeTool = new Uint8Array(n);
    const brightWhite = new Uint8Array(n);

    for (let i = 0; i < n; i++) {
      const idx = i * 4;
      const r = rgba[idx], g = rgba[idx + 1], b = rgba[idx + 2];
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      lum[i] = l;
      lumNorm[i] = l / 255.0;

      const a = (r - g) / (l + 30.0);
      const by = (0.5 * (r + g) - b) / (l + 30.0);
      aCh[i] = a;
      byCh[i] = by;
      chroma[i] = Math.sqrt(a * a + by * by);

      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const s = maxC > 0 ? (maxC - minC) / maxC : 0;
      sat[i] = s;
      exg[i] = (2 * g - r - b) / (r + g + b + 20.0);

      if (b > r + 16 && b > g + 5 && s > 0.20 && l > 22 && l < 190) blueTool[i] = 1;
      if (r > g + 38 && r > b + 60 && s > 0.38 && l > 42) orangeTool[i] = 1;
      if (l > 215 && s < 0.16) brightWhite[i] = 1;
    }

    const base = Math.max(w, h);
    const rGF = Math.max(3, Math.round(base * 0.0065));
    const lumGFNorm = guidedFilter(lumNorm, lumNorm, w, h, rGF, 0.012);
    const lumGF = new Float32Array(n);
    for (let i = 0; i < n; i++) lumGF[i] = lumGFNorm[i] * 255.0;

    const byGF = guidedFilter(lumNorm, byCh, w, h, rGF, 0.015);
    const aGF = guidedFilter(lumNorm, aCh, w, h, rGF, 0.015);

    // Gradient & Structure Tensor Coherence
    const gx = new Float32Array(n);
    const gy = new Float32Array(n);
    const grad = new Float32Array(n);
    const gxx = new Float32Array(n);
    const gyy = new Float32Array(n);
    const gxy = new Float32Array(n);

    for (let y = 1; y < h - 1; y++) {
      const row = y * w;
      for (let x = 1; x < w - 1; x++) {
        const i = row + x;
        const dx = 0.5 * (lumGF[i + 1] - lumGF[i - 1]);
        const dy = 0.5 * (lumGF[i + w] - lumGF[i - w]);
        gx[i] = dx;
        gy[i] = dy;
        grad[i] = Math.sqrt(dx * dx + dy * dy);
        gxx[i] = dx * dx;
        gyy[i] = dy * dy;
        gxy[i] = dx * dy;
      }
    }

    const rST = Math.max(3, Math.round(base * 0.006));
    const Jxx = boxBlur(gxx, w, h, rST);
    const Jyy = boxBlur(gyy, w, h, rST);
    const Jxy = boxBlur(gxy, w, h, rST);
    const cohRaw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const diff = Jxx[i] - Jyy[i];
      const num = Math.sqrt(diff * diff + 4 * Jxy[i] * Jxy[i]);
      const den = Jxx[i] + Jyy[i] + 1e-4;
      cohRaw[i] = (num / den) * (grad[i] > 4.0 ? 1.0 : 0.0);
    }
    const twigMap = boxBlur(cohRaw, w, h, Math.max(3, Math.round(base * 0.007)));

    // Multi-scale local contrast & dark crevice valley map!
    const rCrev = Math.max(3, Math.round(base * 0.009));
    const rS = Math.max(5, Math.round(base * 0.020));
    const rM = Math.max(14, Math.round(base * 0.055));
    const rB = Math.max(28, Math.round(base * 0.110));

    const bCrev = boxBlur(lumGF, w, h, rCrev);
    const bS = boxBlur(lumGF, w, h, rS);
    const bM = boxBlur(lumGF, w, h, rM);
    const bB = boxBlur(lumGF, w, h, rB);
    const byM = boxBlur(byGF, w, h, rM);
    const chM = boxBlur(chroma, w, h, rM);

    // Local raw luminance roughness (std) + smoothness contrast (solid rock vs coarse sand/matrix!)
    const lumSq = new Float32Array(n);
    for (let i = 0; i < n; i++) lumSq[i] = lum[i] * lum[i];
    const rTex = Math.max(3, Math.round(base * 0.005));
    const mT = boxBlur(lum, w, h, rTex);
    const mT2 = boxBlur(lumSq, w, h, rTex);
    const localStd = new Float32Array(n);
    for (let i = 0; i < n; i++) localStd[i] = Math.sqrt(Math.max(0, mT2[i] - mT[i] * mT[i]));
    const stdMed = boxBlur(localStd, w, h, rM);

    const cFine = new Float32Array(n);
    const cMed = new Float32Array(n);
    const cBig = new Float32Array(n);
    const coolLoc = new Float32Array(n);
    const chromaLoc = new Float32Array(n);
    const smoothLoc = new Float32Array(n);
    const creviceBarrier = new Float32Array(n);

    for (let i = 0; i < n; i++) {
      cFine[i] = lumGF[i] - bS[i];
      cMed[i] = lumGF[i] - bM[i];
      cBig[i] = bS[i] - bB[i];
      coolLoc[i] = -(byGF[i] - byM[i]);
      chromaLoc[i] = chroma[i] - chM[i];
      // Positive when surface is more coherent/smoother than surrounding loose sandy/grassy matrix!
      smoothLoc[i] = stdMed[i] - localStd[i];

      // Physical rock-boundary barrier: sharp gradient + dark ambient-occlusion crevice valley!
      // Gradual weathering/shading across a rock face has LOW creviceBarrier!
      const darkValley = Math.max(0, bCrev[i] - lumGF[i]);
      creviceBarrier[i] = grad[i] * 1.15 + darkValley * 0.95;
    }

    return {
      w, h, mmPerPx,
      lum, lumGF, aCh: aGF, byCh: byGF, chroma, sat, exg,
      gx, gy, grad, twigMap, localStd, smoothLoc, creviceBarrier,
      cFine, cMed, cBig, coolLoc, chromaLoc,
      blueTool, orangeTool, brightWhite
    };
  };

  /* ==================== EXCLUSION MASK ==================== */
  function detectTapeMask(brightWhite, w, h) {
    const n = w * h;
    const tape = new Uint8Array(n);
    const visited = new Uint8Array(n);
    const queue = new Int32Array(n);
    const dilated = dilate(brightWhite, w, h, 2);

    for (let i = 0; i < n; i++) {
      if (!dilated[i] || visited[i]) continue;
      let head = 0, tail = 0;
      queue[tail++] = i;
      visited[i] = 1;
      let minX = w, maxX = 0, minY = h, maxY = 0;
      const pixels = [];

      while (head < tail) {
        const cur = queue[head++];
        pixels.push(cur);
        const y = (cur / w) | 0;
        const x = cur - y * w;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x > 0 && dilated[cur - 1] && !visited[cur - 1]) { visited[cur - 1] = 1; queue[tail++] = cur - 1; }
        if (x < w - 1 && dilated[cur + 1] && !visited[cur + 1]) { visited[cur + 1] = 1; queue[tail++] = cur + 1; }
        if (y > 0 && dilated[cur - w] && !visited[cur - w]) { visited[cur - w] = 1; queue[tail++] = cur - w; }
        if (y < h - 1 && dilated[cur + w] && !visited[cur + w]) { visited[cur + w] = 1; queue[tail++] = cur + w; }
      }

      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      const aspect = Math.max(bw, bh) / Math.max(1, Math.min(bw, bh));
      if (Math.max(bw, bh) > Math.max(w, h) * 0.13 && aspect > 4.0) {
        for (let k = 0; k < pixels.length; k++) tape[pixels[k]] = 1;
      }
    }
    return dilate(tape, w, h, 3);
  }

  GeoSeg.buildExcludeMask = function (feat, params, manualExclude) {
    const { w, h, exg, sat, lum, blueTool, orangeTool, brightWhite } = feat;
    const n = w * h;
    const excl = new Uint8Array(n);

    if (params.ignoreVegetation) {
      const veg = new Uint8Array(n);
      for (let i = 0; i < n; i++) {
        if (exg[i] > 0.055 && sat[i] > 0.12 && lum[i] > 16) veg[i] = 1;
      }
      const vegDil = dilate(veg, w, h, 2);
      for (let i = 0; i < n; i++) if (vegDil[i]) excl[i] = 1;
    }

    if (params.ignoreTools) {
      const tools = new Uint8Array(n);
      for (let i = 0; i < n; i++) if (blueTool[i] || orangeTool[i]) tools[i] = 1;
      const toolsDil = dilate(tools, w, h, 4);
      const tape = detectTapeMask(brightWhite, w, h);
      for (let i = 0; i < n; i++) if (toolsDil[i] || tape[i]) excl[i] = 1;
    }

    if (manualExclude && manualExclude.length === n) {
      for (let i = 0; i < n; i++) if (manualExclude[i]) excl[i] = 1;
    }
    return excl;
  };

  /* ==================== PRIORITY QUEUE (MIN-HEAP) ==================== */
  function MinHeap() {
    this.prio = [];
    this.idx = [];
  }
  MinHeap.prototype.push = function (p, val) {
    const prio = this.prio, idx = this.idx;
    let i = prio.length;
    prio.push(p); idx.push(val);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (prio[parent] <= prio[i]) break;
      const tp = prio[parent]; prio[parent] = prio[i]; prio[i] = tp;
      const ti = idx[parent]; idx[parent] = idx[i]; idx[i] = ti;
      i = parent;
    }
  };
  MinHeap.prototype.pop = function () {
    const prio = this.prio, idx = this.idx;
    const top = idx[0];
    const lastP = prio.pop(), lastI = idx.pop();
    const len = prio.length;
    if (len > 0) {
      prio[0] = lastP; idx[0] = lastI;
      let i = 0;
      while (true) {
        let l = (i << 1) + 1, r = l + 1, smallest = i;
        if (l < len && prio[l] < prio[smallest]) smallest = l;
        if (r < len && prio[r] < prio[smallest]) smallest = r;
        if (smallest === i) break;
        const tp = prio[i]; prio[i] = prio[smallest]; prio[smallest] = tp;
        const ti = idx[i]; idx[i] = idx[smallest]; idx[smallest] = ti;
        i = smallest;
      }
    }
    return top;
  };

  /* ==================== EDGE-BOUNDED EXPANSION + SAME-ROCK MERGE ==================== */
  function chamferDistance(binary, w, h) {
    const n = w * h;
    const dist = new Float32Array(n);
    for (let i = 0; i < n; i++) dist[i] = binary[i] ? 9999.0 : 0.0;

    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        if (!binary[i]) continue;
        let d = 9999.0;
        if (y > 0) d = Math.min(d, dist[i - w] + 1);
        if (x > 0) d = Math.min(d, dist[i - 1] + 1);
        if (y > 0 && x > 0) d = Math.min(d, dist[i - w - 1] + 1.414);
        if (y > 0 && x < w - 1) d = Math.min(d, dist[i - w + 1] + 1.414);
        if (x === 0 || y === 0) d = Math.min(d, 4.0);
        dist[i] = d;
      }
    }
    for (let y = h - 1; y >= 0; y--) {
      const row = y * w;
      for (let x = w - 1; x >= 0; x--) {
        const i = row + x;
        if (!binary[i]) continue;
        let d = dist[i];
        if (y < h - 1) d = Math.min(d, dist[i + w] + 1);
        if (x < w - 1) d = Math.min(d, dist[i + 1] + 1);
        if (y < h - 1 && x < w - 1) d = Math.min(d, dist[i + w + 1] + 1.414);
        if (y < h - 1 && x > 0) d = Math.min(d, dist[i + w - 1] + 1.414);
        dist[i] = d;
      }
    }
    return dist;
  }

  /**
   * 1. Seeds individual rock cores via Watershed
   * 2. Expands EACH rock core outward across its darker weathered/shaded slope until hitting
   *    the TRUE physical edge crevice (creviceBarrier), NOT stopping at color drop!
   * 3. Merges accidentally over-split halves of ONE large mottled cobble when no true
   *    shadow crevice separates them, while preserving real boundaries between distinct stones!
   */
  function watershedExpandAndMerge(coreMask, supportMask, feat, excl, splitStrength) {
    const { w, h, creviceBarrier, lumGF, grad } = feat;
    const n = w * h;
    const dist = chamferDistance(coreMask, w, h);
    const distS = boxBlur(dist, w, h, 2);

    // 1. Find rock core peak seeds
    const pkRad = 3;
    const peaks = [];
    for (let y = pkRad; y < h - pkRad; y++) {
      const row = y * w;
      for (let x = pkRad; x < w - pkRad; x++) {
        const i = row + x;
        if (!coreMask[i] || dist[i] < 1.5) continue;
        const val = distS[i];
        let isMax = true;
        for (let dy = -pkRad; dy <= pkRad && isMax; dy++) {
          const rOff = (y + dy) * w;
          for (let dx = -pkRad; dx <= pkRad; dx++) {
            if (distS[rOff + x + dx] > val + 1e-4) { isMax = false; break; }
          }
        }
        if (isMax) peaks.push({ val, x, y, i });
      }
    }

    peaks.sort((a, b) => b.val - a.val);
    // Generous peak separation prevents splitting one large weathered boulder into multiple seeds
    const sepRatio = 2.05 - (Math.max(0, Math.min(100, splitStrength != null ? splitStrength : 45)) / 100) * 0.90;
    const seeds = [];
    for (let k = 0; k < peaks.length; k++) {
      const pk = peaks[k];
      const minSep = Math.max(5.5, pk.val * sepRatio);
      const minSep2 = minSep * minSep;
      let ok = true;
      for (let j = 0; j < seeds.length; j++) {
        const s = seeds[j];
        const dx = pk.x - s.x, dy = pk.y - s.y;
        if (dx * dx + dy * dy < minSep2) { ok = false; break; }
      }
      if (ok) seeds.push(pk);
    }

    // Compute adaptive crevice wall threshold (median + spread of creviceBarrier)
    const barSamples = new Float32Array(Math.ceil(n / 16) + 1);
    let bCnt = 0;
    for (let i = 0; i < n; i += 16) if (!excl[i]) barSamples[bCnt++] = creviceBarrier[i];
    const bView = barSamples.subarray(0, bCnt);
    bView.sort();
    const wallBarrier = Math.max(12.0, bView[Math.floor(bCnt * 0.78)] || 18.0);

    // 2. Priority-queue Edge-Bounded Watershed Expansion inside `supportMask`
    //    (supportMask includes darker weathered rock rims around the core!)
    const labels = new Int32Array(n);
    const seedCoreL = new Float32Array(seeds.length + 5000);
    const heap = new MinHeap();
    for (let s = 0; s < seeds.length; s++) {
      const lbl = s + 1;
      const idx = seeds[s].i;
      labels[idx] = lbl;
      seedCoreL[lbl] = lumGF[idx];
      heap.push(-seeds[s].val * 2.0, idx);
    }

    while (heap.idx.length > 0) {
      const cur = heap.pop();
      const lbl = labels[cur];
      const y = (cur / w) | 0;
      const x = cur - y * w;
      const curCore = coreMask[cur];

      const nbs = [
        x > 0 ? cur - 1 : -1,
        x < w - 1 ? cur + 1 : -1,
        y > 0 ? cur - w : -1,
        y < h - 1 ? cur + w : -1
      ];

      for (let k = 0; k < 4; k++) {
        const nb = nbs[k];
        if (nb < 0 || labels[nb] !== 0 || excl[nb]) continue;
        if (coreMask[nb]) {
          // Inside core: always expand ordered by -dist + crevice
          labels[nb] = lbl;
          heap.push(-distS[nb] * 2.0 + creviceBarrier[nb] * 0.35, nb);
        } else if (supportMask[nb]) {
          // Expanding into darker weathered/shaded rim of the rock!
          // Stop strictly at sharp crevice walls (creviceBarrier > wallBarrier)
          // or extreme luminance cliff (deep shadow pit outside rock)
          const cb = creviceBarrier[nb];
          const stepDrop = Math.abs(lumGF[nb] - lumGF[cur]);
          if (cb < wallBarrier && stepDrop < 24 && (curCore || cb < wallBarrier * 0.78)) {
            labels[nb] = lbl;
            heap.push(15.0 + cb * 1.4 + stepDrop * 0.4, nb);
          }
        }
      }
    }

    // Capture small isolated core blobs missed by pkRad margin
    let nextLbl = seeds.length + 1;
    const q = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      if (coreMask[i] && labels[i] === 0 && !excl[i]) {
        const lbl = nextLbl++;
        let head = 0, tail = 0;
        labels[i] = lbl;
        q[tail++] = i;
        while (head < tail) {
          const cur = q[head++];
          const y = (cur / w) | 0;
          const x = cur - y * w;
          if (x > 0 && coreMask[cur - 1] && labels[cur - 1] === 0) { labels[cur - 1] = lbl; q[tail++] = cur - 1; }
          if (x < w - 1 && coreMask[cur + 1] && labels[cur + 1] === 0) { labels[cur + 1] = lbl; q[tail++] = cur + 1; }
          if (y > 0 && coreMask[cur - w] && labels[cur - w] === 0) { labels[cur - w] = lbl; q[tail++] = cur - w; }
          if (y < h - 1 && coreMask[cur + w] && labels[cur + w] === 0) { labels[cur + w] = lbl; q[tail++] = cur + w; }
        }
      }
    }

    // 3. Crevice-Aware Same-Rock Merging:
    //    If two touching labels share a WEAK internal border (no real dark crevice between them!)
    //    they are two color/shadow patches of ONE big rock -> merge them!
    //    If a real crevice/gradient separates them -> KEEP SEPARATE!
    const sharedStats = new Map(); // "a,b" -> { sumBar, len }
    const outerStats = new Map();  // lbl -> { sumBar, len }
    const areas = new Int32Array(nextLbl + 1);

    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const i = row + x;
        const l1 = labels[i];
        if (l1 <= 0) continue;
        areas[l1]++;
        const b1 = creviceBarrier[i];

        // Check right & down neighbors for contacts
        const checkNb = (nb) => {
          const l2 = labels[nb];
          if (l2 === l1) return;
          const bEdge = 0.5 * (b1 + creviceBarrier[nb]);
          if (l2 === 0) {
            let o = outerStats.get(l1);
            if (!o) { o = { sum: 0, len: 0 }; outerStats.set(l1, o); }
            o.sum += bEdge; o.len++;
          } else {
            const lo = l1 < l2 ? l1 : l2;
            const hi = l1 < l2 ? l2 : l1;
            const key = lo * 100000 + hi;
            let s = sharedStats.get(key);
            if (!s) { s = { lo, hi, sum: 0, len: 0 }; sharedStats.set(key, s); }
            s.sum += bEdge; s.len++;
          }
        };
        if (x < w - 1) checkNb(i + 1);
        if (y < h - 1) checkNb(i + w);
        if (x > 0 && labels[i - 1] === 0) checkNb(i - 1);
        if (y > 0 && labels[i - w] === 0) checkNb(i - w);
      }
    }

    // Union-Find to merge over-split halves of the same rock
    const parent = new Int32Array(nextLbl + 1);
    for (let i = 0; i <= nextLbl; i++) parent[i] = i;
    const find = (a) => {
      while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; }
      return a;
    };

    // Higher splitStrength -> stricter merging; lower splitStrength -> merges large cobbles more readily
    const mergeRatioThresh = 0.82 - (Math.max(0, Math.min(100, splitStrength != null ? splitStrength : 45)) / 100) * 0.32;
    const maxMergedArea = n * 0.16;

    for (const s of sharedStats.values()) {
      const ra = find(s.lo), rb = find(s.hi);
      if (ra === rb) continue;
      const oa = outerStats.get(s.lo);
      const ob = outerStats.get(s.hi);
      if (!oa || !ob || s.len < 4) continue;
      if (areas[ra] + areas[rb] > maxMergedArea) continue;

      const meanShared = s.sum / s.len;
      const meanOuter = 0.5 * ((oa.sum / Math.max(1, oa.len)) + (ob.sum / Math.max(1, ob.len)));
      const minPerim = Math.min(oa.len, ob.len);
      // Merge ONLY if contact is substantial (internal split, not tiny corner touch!) AND weak crevice!
      if (s.len >= Math.max(5, minPerim * 0.16) && meanShared < meanOuter * mergeRatioThresh) {
        parent[rb] = ra;
        areas[ra] += areas[rb];
      }
    }

    for (let i = 0; i < n; i++) {
      if (labels[i] > 0) labels[i] = find(labels[i]);
    }

    // Recompute distance on final expanded & merged mask
    const finalMask = new Uint8Array(n);
    for (let i = 0; i < n; i++) if (labels[i] > 0) finalMask[i] = 1;
    const finalDist = chamferDistance(finalMask, w, h);

    return { labels, dist: finalDist };
  }

  /* ==================== POLYGON GEOMETRY & GENTLE STABILIZER ==================== */
  function convexHullArea(pts) {
    if (pts.length <= 2) return pts.length;
    const sorted = pts.slice().sort((a, b) => a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]);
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
    let area = 0;
    for (let i = 0; i < hull.length; i++) {
      const p1 = hull[i], p2 = hull[(i + 1) % hull.length];
      area += p1[0] * p2[1] - p2[0] * p1[1];
    }
    return Math.abs(area) * 0.5;
  }

  function extractInstanceOuterLoop(pixels, minx, miny, maxx, maxy, imgW, imgH, doMorph) {
    const pad = 3;
    const bw = maxx - minx + 1 + pad * 2;
    const bh = maxy - miny + 1 + pad * 2;
    let grid = new Uint8Array(bw * bh);

    for (let i = 0; i < pixels.length; i++) {
      const idx = pixels[i];
      const y = (idx / imgW) | 0;
      const x = idx - y * imgW;
      grid[(y - miny + pad) * bw + (x - minx + pad)] = 1;
    }

    if (doMorph !== false && pixels.length > 35) {
      grid = erode(dilate(grid, bw, bh, 1), bw, bh, 1);
      const opened = dilate(erode(grid, bw, bh, 1), bw, bh, 1);
      let cnt = 0;
      for (let i = 0; i < opened.length; i++) cnt += opened[i];
      if (cnt >= Math.max(8, pixels.length * 0.45)) grid = opened;
    }

    let sy = -1, sx = -1;
    for (let y = 1; y < bh - 1 && sy < 0; y++) {
      const row = y * bw;
      for (let x = 1; x < bw - 1; x++) {
        if (grid[row + x]) { sy = y; sx = x; break; }
      }
    }
    if (sy < 0) return null;

    const dirs = [[-1, 0], [-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1]];
    let cx = sx, cy = sy;
    let backDir = 0;
    const loop = [];
    const pushPt = (gx, gy) => {
      loop.push([
        Math.max(0, Math.min(imgW, gx - pad + minx)),
        Math.max(0, Math.min(imgH, gy - pad + miny))
      ]);
    };
    pushPt(cx, cy);

    const maxSteps = bw * bh * 4;
    for (let step = 0; step < maxSteps; step++) {
      let found = false;
      for (let k = 0; k < 8; k++) {
        const d = (backDir + k) % 8;
        const nx = cx + dirs[d][0], ny = cy + dirs[d][1];
        if (nx >= 0 && nx < bw && ny >= 0 && ny < bh && grid[ny * bw + nx]) {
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
    if (pts.length <= 4) return pts;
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

  /**
   * CorelDRAW-Style Smooth Polygon Stabilizer (Restored v2.0 Smoothness!):
   * Shrink-free Taubin curve smoothing (8 passes) + adaptive RDP + 2-pass Chaikin spline.
   * Produces crisp, smooth, well-defined rock shapes without squiggly/curly edges!
   */
  GeoSeg.stabilizePolygon = function (rawLoop, w, h, stabilizerLevel) {
    if (!rawLoop || rawLoop.length < 3) return null;
    const level = stabilizerLevel != null ? stabilizerLevel : 68;
    if (level <= 2) return rawLoop;

    const isEdge = (p) => p[0] <= 1.2 || p[0] >= w - 1.2 || p[1] <= 1.2 || p[1] >= h - 1.2;

    let pts = rawLoop.map((p) => [p[0], p[1]]);
    const smoothIters = Math.max(2, Math.round((level / 100) * 9));
    const lambda = 0.45;
    const mu = -0.42;

    for (let it = 0; it < smoothIters; it++) {
      const n = pts.length;
      if (n < 4) break;
      const tmp = new Array(n);
      for (let i = 0; i < n; i++) {
        if (isEdge(pts[i])) { tmp[i] = pts[i]; continue; }
        const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n];
        tmp[i] = [
          pts[i][0] + lambda * (0.5 * (prev[0] + next[0]) - pts[i][0]),
          pts[i][1] + lambda * (0.5 * (prev[1] + next[1]) - pts[i][1])
        ];
      }
      const nxt = new Array(n);
      for (let i = 0; i < n; i++) {
        if (isEdge(tmp[i])) { nxt[i] = tmp[i]; continue; }
        const prev = tmp[(i - 1 + n) % n], next = tmp[(i + 1) % n];
        nxt[i] = [
          Math.max(0, Math.min(w, tmp[i][0] + mu * (0.5 * (prev[0] + next[0]) - tmp[i][0]))),
          Math.max(0, Math.min(h, tmp[i][1] + mu * (0.5 * (prev[1] + next[1]) - tmp[i][1])))
        ];
      }
      pts = nxt;
    }

    let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i][0] < minx) minx = pts[i][0]; if (pts[i][0] > maxx) maxx = pts[i][0];
      if (pts[i][1] < miny) miny = pts[i][1]; if (pts[i][1] > maxy) maxy = pts[i][1];
    }
    const approxD = Math.max(4, Math.hypot(maxx - minx, maxy - miny));
    const eps = Math.max(1.0, Math.min(6.5, approxD * (0.018 + (level / 100) * 0.045)));
    pts = rdpClosed(pts, eps);

    // 2-pass Chaikin closed spline for clean vector smoothness (keeping window frame edges straight!)
    for (let pass = 0; pass < 2; pass++) {
      const n = pts.length;
      if (n < 3 || n > 260) break;
      const out = [];
      for (let i = 0; i < n; i++) {
        const a = pts[i], b = pts[(i + 1) % n];
        if (isEdge(a) && isEdge(b)) {
          out.push(a);
        } else {
          out.push([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]]);
          out.push([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]]);
        }
      }
      pts = out;
    }
    return pts.length >= 3 ? pts : null;
  };

  /* ==================== OBJECT-LEVEL CANDIDATE BUILDER ==================== */
  GeoSeg.buildCandidateObjects = function (feat, params, manualExclude) {
    const { w, h, lumGF, aCh, byCh, chroma, exg, grad, twigMap, localStd, smoothLoc, creviceBarrier, cFine, cMed, cBig, coolLoc, chromaLoc } = feat;
    const n = w * h;
    const excl = GeoSeg.buildExcludeMask(feat, params, manualExclude);

    const sens = params.sensitivity != null ? params.sensitivity : 50;
    const coolW = params.coolnessWeight != null ? params.coolnessWeight : 55;
    const edgeW = params.edgeSplit != null ? params.edgeSplit : 45;
    const coolK = (coolW / 50) * 65.0;

    // 1. Structural + Texture + Relief Saliency (Less dependent on bright color alone!)
    //    Includes `smoothLoc` so darker weathered cobbles with coherent rock faces ALSO get seeded!
    const score = new Float32Array(n);
    const sampleBuf = new Float32Array(Math.ceil(n / 16) + 1);
    let sampleCount = 0;

    for (let i = 0; i < n; i++) {
      if (excl[i]) { score[i] = -999; continue; }
      const msContrast = Math.max(cFine[i] * 0.85, cMed[i] * 0.95, cBig[i] * 0.85);
      // Coherent rock-surface bonus (helps catch darker weathered rocks whose color matches matrix!)
      const texBonus = Math.max(-8, Math.min(18, smoothLoc[i] * 1.15));
      const coolBonus = Math.max(-16, Math.min(24, coolLoc[i] * coolK));
      const organicPen = Math.max(0, chromaLoc[i] * 48.0) + twigMap[i] * 26.0;
      const shadowPen = lumGF[i] < 24 ? (24 - lumGF[i]) * 0.85 : 0;

      // Penalize strong crevice walls so seeds stay strictly inside stones, not across crevices
      const s = msContrast + texBonus + coolBonus - organicPen - creviceBarrier[i] * 0.42 - shadowPen;
      score[i] = s;
      if ((i & 15) === 0) sampleBuf[sampleCount++] = s;
    }

    const validSamples = sampleBuf.subarray(0, sampleCount);
    validSamples.sort();
    const vn = sampleCount || 1;
    const p16 = validSamples[Math.floor(vn * 0.16)] || 0;
    const p45 = validSamples[Math.floor(vn * 0.45)] || 0;
    const sigmaBg = Math.max(4.0, p45 - p16);

    const effSens = params.forFewShot ? Math.min(82, sens + 16) : sens;
    // High-confidence rock CORE threshold
    const zCore = 2.02 - (effSens / 100) * 1.48;
    const coreThresh = p45 + zCore * sigmaBg;
    // Wider SUPPORT threshold lets rock cores expand across darker weathered rims until hitting the crevice wall!
    const supportThresh = p45 + (zCore - 0.85) * sigmaBg;

    const coreMask = new Uint8Array(n);
    const supportMask = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (excl[i]) continue;
      if (score[i] > coreThresh) {
        coreMask[i] = 1;
        supportMask[i] = 1;
      } else if (score[i] > supportThresh && twigMap[i] < 0.42) {
        supportMask[i] = 1;
      }
    }

    // 2. Watershed + Edge-Bounded Weathered-Rim Expansion + Smart Same-Rock Merging!
    const { labels, dist } = watershedExpandAndMerge(coreMask, supportMask, feat, excl, edgeW);

    const buckets = new Map();
    for (let i = 0; i < n; i++) {
      const l = labels[i];
      if (l <= 0) continue;
      let arr = buckets.get(l);
      if (!arr) { arr = []; buckets.set(l, arr); }
      arr.push(i);
    }

    // 3. Build 14-D Object Descriptor per candidate rock
    const mmPerPx = feat.mmPerPx || 1.0;
    const minDiamMm = params.minDiamMm != null ? params.minDiamMm : 2.0;
    const minAreaPx = Math.max(6, Math.PI * Math.pow((minDiamMm / mmPerPx) / 2, 2));
    const maxAreaPx = n * 0.22;

    const candidates = [];
    for (const [lbl, pixels] of buckets.entries()) {
      const area = pixels.length;
      if (area < minAreaPx || area > maxAreaPx) continue;

      let minx = w, maxx = 0, miny = h, maxy = 0;
      let sumX = 0, sumY = 0;
      let sumL = 0, sumA = 0, sumBy = 0, sumCh = 0, sumExg = 0, sumTwig = 0, sumStd = 0, sumCool = 0;
      let maxDist = 0;
      let touchEdge = false;
      const borderPts = [];
      let outerL = 0, outerBar = 0, outerEdgeHits = 0, outerCnt = 0;

      for (let k = 0; k < area; k++) {
        const idx = pixels[k];
        const y = (idx / w) | 0;
        const x = idx - y * w;
        if (x < minx) minx = x; if (x > maxx) maxx = x;
        if (y < miny) miny = y; if (y > maxy) maxy = y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchEdge = true;

        sumX += x; sumY += y;
        sumL += lumGF[idx]; sumA += aCh[idx]; sumBy += byCh[idx];
        sumCh += chroma[idx]; sumExg += exg[idx]; sumTwig += twigMap[idx];
        sumStd += localStd[idx]; sumCool += coolLoc[idx];
        if (dist[idx] > maxDist) maxDist = dist[idx];

        let isB = false;
        const checkOut = (n1, n2) => {
          isB = true;
          if (labels[n2] !== lbl) {
            outerL += lumGF[n2];
            outerBar += creviceBarrier[n1];
            if (creviceBarrier[n1] > 8.0) outerEdgeHits++;
            outerCnt++;
          }
        };
        if (x > 1 && labels[idx - 1] !== lbl) checkOut(idx - 1, idx - 2);
        if (x < w - 2 && labels[idx + 1] !== lbl) checkOut(idx + 1, idx + 2);
        if (y > 1 && labels[idx - w] !== lbl) checkOut(idx - w, idx - 2 * w);
        if (y < h - 2 && labels[idx + w] !== lbl) checkOut(idx + w, idx + 2 * w);
        if (isB) borderPts.push([x, y]);
      }

      const cx = sumX / area, cy = sumY / area;
      let mu20 = 0, mu02 = 0, mu11 = 0;
      for (let k = 0; k < area; k++) {
        const idx = pixels[k];
        const y = (idx / w) | 0, x = idx - y * w;
        const dx = x - cx, dy = y - cy;
        mu20 += dx * dx; mu02 += dy * dy; mu11 += dx * dy;
      }
      mu20 /= area; mu02 /= area; mu11 /= area;
      const tr = mu20 + mu02;
      const detTerm = Math.sqrt(Math.max(0, (mu20 - mu02) ** 2 + 4 * mu11 * mu11));
      const lam1 = Math.max(0.2, 0.5 * (tr + detTerm));
      const lam2 = Math.max(0.2, 0.5 * (tr - detTerm));
      const inertiaElong = Math.sqrt(lam1 / lam2);
      const thicknessRatio = maxDist / Math.max(1.5, 2.0 * Math.sqrt(lam1));

      const hullA = borderPts.length >= 4 ? Math.max(area, convexHullArea(borderPts)) : area;
      const solidity = area / Math.max(1, hullA);
      const perim = Math.max(4, borderPts.length);
      const circularity = Math.min(1.0, (4 * Math.PI * area) / (perim * perim));

      const meanL = sumL / area, meanA = sumA / area, meanBy = sumBy / area;
      const meanChroma = sumCh / area, meanExg = sumExg / area, meanTwig = sumTwig / area;
      const meanStd = sumStd / area, meanCool = sumCool / area;
      const rimDrop = outerCnt > 0 ? meanL - (outerL / outerCnt) : 0;
      const meanOuterBar = outerCnt > 0 ? outerBar / outerCnt : 0;
      const edgeCov = outerCnt > 0 ? outerEdgeHits / outerCnt : 0;

      const vec = [
        Math.min(1, solidity),
        Math.min(1, circularity),
        Math.min(1, 1.0 / Math.max(1, inertiaElong)),
        Math.min(1, thicknessRatio),
        Math.min(1, maxDist / 12.0),
        Math.max(-1, Math.min(1, rimDrop / 30.0)),
        Math.min(1, edgeCov),
        Math.min(1, meanTwig * 2.0),
        Math.min(1, meanStd / 45.0),
        meanL / 255.0,
        meanA * 2.5,
        meanBy * 2.2,
        meanChroma * 2.2,
        Math.max(-1, Math.min(1, meanCool * 6.0))
      ];

      candidates.push({
        lbl, pixels, area, minx, miny, maxx, maxy, cx, cy, touchEdge,
        maxDist, inertiaElong, solidity, circularity, thicknessRatio,
        meanL, meanA, meanBy, meanChroma, meanExg, meanTwig, meanStd, meanCool,
        rimDrop, meanOuterBar, edgeCov, vec
      });
    }

    return { candidates, labels, excl };
  };

  /* ==================== AUTO OBJECT-AWARE SEGMENTATION ==================== */
  GeoSeg.autoSegment = function (feat, params, manualExclude) {
    const { w, h } = feat;
    const { candidates, labels, excl } = GeoSeg.buildCandidateObjects(feat, params, manualExclude);
    const sens = params.sensitivity != null ? params.sensitivity : 50;
    const stabLevel = params.stabilizer != null ? params.stabilizer : 40;

    const minSolidity = 0.70 - (sens / 100) * 0.12;
    const maxElong = 2.65 + (sens / 100) * 0.75;
    const maxTwig = 0.30 + (sens / 100) * 0.10;
    const minEdgeCov = 0.48 - (sens / 100) * 0.18;

    const fragments = [];
    let nextFragId = 1;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c.maxDist < 1.35 || (c.maxDist < 1.8 && c.area > 18)) continue;
      if (c.inertiaElong > (c.touchEdge ? maxElong * 1.35 : maxElong)) continue;
      if (c.thicknessRatio < 0.23 && !c.touchEdge) continue;
      if (c.solidity < (c.touchEdge ? minSolidity - 0.08 : minSolidity)) continue;
      if (c.meanTwig > maxTwig) continue;
      if (params.ignoreVegetation && c.meanExg > 0.04) continue;
      if (c.meanBy > 0.38 && c.meanChroma > 0.42 && c.meanCool < -0.02) continue;

      // Require real physical boundary crevice (edgeCov / meanOuterBar) OR cool 3D relief
      const hasPhysicalBorder = c.edgeCov >= minEdgeCov && c.meanOuterBar >= 8.0;
      const hasStrongRim = c.rimDrop >= (8.0 - (sens / 100) * 5.0);
      if (!hasPhysicalBorder && !hasStrongRim) continue;

      const rawLoop = extractInstanceOuterLoop(c.pixels, c.minx, c.miny, c.maxx, c.maxy, w, h, true);
      if (!rawLoop) continue;
      const poly = GeoSeg.stabilizePolygon(rawLoop, w, h, stabLevel);
      if (!poly || poly.length < 3) continue;

      fragments.push({
        id: 'f_' + (nextFragId++),
        polygon: poly,
        touchEdge: c.touchEdge,
        source: 'auto'
      });
    }

    // Reconstruct rocks split by measuring tape, hammer, or leaves (Amodal Occluder Bridging!)
    const bridged = GeoSeg.bridgeAcrossOccluders(fragments, excl, w, h, stabLevel);
    return { fragments: bridged, candidates, labels, excl };
  };

  /* ==================== 4-CLASS OBJECT-LEVEL FEW-SHOT CLASSIFIER ==================== */
  GeoSeg.extractObjectModel = function (feat, params, manualExclude, samples) {
    const { w, h } = feat;
    const { candidates, labels } = GeoSeg.buildCandidateObjects(
      feat,
      { ...params, forFewShot: true },
      manualExclude
    );

    const byLabel = new Map();
    for (const c of candidates) byLabel.set(c.lbl, c);

    const posVecs = [];
    const negVecs = [];

    const makeLocalPatchVec = (cx, cy) => {
      const r = 8;
      let sumL = 0, sumA = 0, sumBy = 0, sumCh = 0, sumTwig = 0, sumStd = 0, sumCool = 0, cnt = 0;
      for (let dy = -r; dy <= r; dy += 2) {
        for (let dx = -r; dx <= r; dx += 2) {
          const x = Math.max(0, Math.min(w - 1, cx + dx));
          const y = Math.max(0, Math.min(h - 1, cy + dy));
          const i = y * w + x;
          sumL += feat.lumGF[i]; sumA += feat.aCh[i]; sumBy += feat.byCh[i];
          sumCh += feat.chroma[i]; sumTwig += feat.twigMap[i]; sumStd += feat.localStd[i];
          sumCool += feat.coolLoc[i]; cnt++;
        }
      }
      return [
        0.45, 0.35, 0.45, 0.35, 0.25, 0.0, 0.20,
        Math.min(1, (sumTwig / cnt) * 2.0),
        Math.min(1, (sumStd / cnt) / 45.0),
        (sumL / cnt) / 255.0,
        (sumA / cnt) * 2.5,
        (sumBy / cnt) * 2.2,
        (sumCh / cnt) * 2.2,
        Math.max(-1, Math.min(1, (sumCool / cnt) * 6.0))
      ];
    };

    for (const sp of samples) {
      const cx = Math.max(0, Math.min(w - 1, Math.round(sp.nx * w)));
      const cy = Math.max(0, Math.min(h - 1, Math.round(sp.ny * h)));

      let hitLbl = labels[cy * w + cx];
      if (!hitLbl || !byLabel.has(hitLbl)) {
        outer: for (let r = 2; r <= 12; r += 2) {
          for (let dy = -r; dy <= r; dy += 2) {
            for (let dx = -r; dx <= r; dx += 2) {
              const x = Math.max(0, Math.min(w - 1, cx + dx));
              const y = Math.max(0, Math.min(h - 1, cy + dy));
              const l = labels[y * w + x];
              if (l > 0 && byLabel.has(l)) { hitLbl = l; break outer; }
            }
          }
        }
      }

      const vec = (hitLbl && byLabel.has(hitLbl)) ? byLabel.get(hitLbl).vec : makeLocalPatchVec(cx, cy);
      if (sp.cls === 1) posVecs.push(vec);
      else negVecs.push({ vec, cls: sp.cls });
    }

    if (posVecs.length < 1 || negVecs.length < 1) return null;

    const weights = [
      1.35, 0.95, 1.45, 1.15, 0.70, 1.35, 1.25,
      1.55, 0.90, 0.65, 1.15, 1.35, 1.25, 1.20
    ];
    return { posVecs, negVecs, weights };
  };

  GeoSeg.classifyWithObjectModel = function (feat, model, params, manualExclude) {
    const { w, h } = feat;
    const { candidates, labels, excl } = GeoSeg.buildCandidateObjects(
      feat,
      { ...params, forFewShot: true },
      manualExclude
    );
    const { posVecs, negVecs, weights } = model;
    const sens = params.sensitivity != null ? params.sensitivity : 50;
    const stabLevel = params.stabilizer != null ? params.stabilizer : 40;
    const bias = ((sens - 50) / 50) * 0.28;

    const wDist = (a, b) => {
      let s = 0;
      for (let k = 0; k < weights.length; k++) {
        const d = a[k] - b[k];
        s += weights[k] * d * d;
      }
      return Math.sqrt(s);
    };

    const fragments = [];
    let nextFragId = 1;

    for (let i = 0; i < candidates.length; i++) {
      const c = candidates[i];
      if (c.maxDist < 1.35) continue;

      let bestPos = 1e9;
      for (let k = 0; k < posVecs.length; k++) {
        const d = wDist(c.vec, posVecs[k]);
        if (d < bestPos) bestPos = d;
      }

      let bestNeg = 1e9;
      for (let k = 0; k < negVecs.length; k++) {
        const mult = negVecs[k].cls === 2 ? 0.90 : 1.0;
        const d = wDist(c.vec, negVecs[k].vec) * mult;
        if (d < bestNeg) bestNeg = d;
      }

      if (bestPos < bestNeg * (1.0 + bias)) {
        const rawLoop = extractInstanceOuterLoop(c.pixels, c.minx, c.miny, c.maxx, c.maxy, w, h, true);
        if (!rawLoop) continue;
        const poly = GeoSeg.stabilizePolygon(rawLoop, w, h, stabLevel);
        if (!poly || poly.length < 3) continue;
        fragments.push({
          id: 'f_' + (nextFragId++),
          polygon: poly,
          touchEdge: c.touchEdge,
          source: 'fewshot'
        });
      }
    }

    return { fragments, candidates, labels, excl };
  };

  /* ==================== NON-INTERSECTING OCCLUSION HELPERS ==================== */
  /**
   * Build binary occupancy mask of all existing fragments (1 = inside existing fragment)
   */
  GeoSeg.buildOccupiedMask = function (fragments, w, h) {
    const mask = new Uint8Array(w * h);
    if (!fragments || fragments.length === 0) return mask;
    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    const octx = off.getContext('2d');
    octx.fillStyle = '#FFFFFF';
    for (let i = 0; i < fragments.length; i++) {
      const poly = fragments[i].polygon;
      if (!poly || poly.length < 3) continue;
      octx.beginPath();
      octx.moveTo(poly[0][0], poly[0][1]);
      for (let k = 1; k < poly.length; k++) octx.lineTo(poly[k][0], poly[k][1]);
      octx.closePath();
      octx.fill();
    }
    const data = octx.getImageData(0, 0, w, h).data;
    for (let i = 0; i < w * h; i++) {
      if (data[i * 4 + 3] > 127) mask[i] = 1;
    }
    return mask;
  };

  /**
   * Clip a newly created polygon strictly OUTSIDE all existing fragments
   * (so it sits cleanly BEHIND overlapping foreground rocks with ZERO crossing outlines!).
   */
  function clipPolygonBehindOccupied(poly, occupiedMask, w, h, seedX, seedY, smoothLevel) {
    if (!poly || poly.length < 3) return null;
    let pMinX = 1e9, pMaxX = -1e9, pMinY = 1e9, pMaxY = -1e9;
    for (const p of poly) {
      if (p[0] < pMinX) pMinX = p[0]; if (p[0] > pMaxX) pMaxX = p[0];
      if (p[1] < pMinY) pMinY = p[1]; if (p[1] > pMaxY) pMaxY = p[1];
    }
    const bx0 = Math.max(0, Math.floor(pMinX) - 2);
    const by0 = Math.max(0, Math.floor(pMinY) - 2);
    const bx1 = Math.min(w, Math.ceil(pMaxX) + 2);
    const by1 = Math.min(h, Math.ceil(pMaxY) + 2);
    const bw = Math.max(1, bx1 - bx0);
    const bh = Math.max(1, by1 - by0);

    const c = document.createElement('canvas');
    c.width = bw; c.height = bh;
    const cctx = c.getContext('2d');
    cctx.fillStyle = '#FFFFFF';
    cctx.beginPath();
    cctx.moveTo(poly[0][0] - bx0, poly[0][1] - by0);
    for (let k = 1; k < poly.length; k++) cctx.lineTo(poly[k][0] - bx0, poly[k][1] - by0);
    cctx.closePath();
    cctx.fill();

    const imgD = cctx.getImageData(0, 0, bw, bh).data;
    const localMask = new Uint8Array(bw * bh);
    let overlapCount = 0;
    let keepCount = 0;

    for (let ly = 0; ly < bh; ly++) {
      const gy = ly + by0;
      const gRow = gy * w;
      const lRow = ly * bw;
      for (let lx = 0; lx < bw; lx++) {
        if (imgD[(lRow + lx) * 4 + 3] > 127) {
          const gx = lx + bx0;
          if (occupiedMask[gRow + gx]) {
            overlapCount++;
          } else {
            localMask[lRow + lx] = 1;
            keepCount++;
          }
        }
      }
    }

    // No overlap at all -> return original crisp polygon unchanged!
    if (overlapCount === 0) return poly;
    if (keepCount < 16) return null;

    // Extract the connected component containing (seedX, seedY) (or the largest remaining piece)
    const vis = new Uint8Array(bw * bh);
    const q = new Int32Array(bw * bh);
    let bestPix = null;
    let bestHasSeed = false;
    const slx = Math.max(0, Math.min(bw - 1, Math.round(seedX - bx0)));
    const sly = Math.max(0, Math.min(bh - 1, Math.round(seedY - by0)));
    let bestBox = null;

    for (let p = 0; p < bw * bh; p++) {
      if (!localMask[p] || vis[p]) continue;
      let head = 0, tail = 0;
      vis[p] = 1; q[tail++] = p;
      const pix = [];
      let lx0 = w, lx1 = 0, ly0 = h, ly1 = 0;
      let hasSeed = false;
      while (head < tail) {
        const cur = q[head++];
        const ly = (cur / bw) | 0;
        const lx = cur - ly * bw;
        if (Math.abs(lx - slx) <= 2 && Math.abs(ly - sly) <= 2) hasSeed = true;
        const gx = lx + bx0, gy = ly + by0;
        pix.push(gy * w + gx);
        if (gx < lx0) lx0 = gx; if (gx > lx1) lx1 = gx;
        if (gy < ly0) ly0 = gy; if (gy > ly1) ly1 = gy;
        if (lx > 0 && localMask[cur - 1] && !vis[cur - 1]) { vis[cur - 1] = 1; q[tail++] = cur - 1; }
        if (lx < bw - 1 && localMask[cur + 1] && !vis[cur + 1]) { vis[cur + 1] = 1; q[tail++] = cur + 1; }
        if (ly > 0 && localMask[cur - bw] && !vis[cur - bw]) { vis[cur - bw] = 1; q[tail++] = cur - bw; }
        if (ly < bh - 1 && localMask[cur + bw] && !vis[cur + bw]) { vis[cur + bw] = 1; q[tail++] = cur + bw; }
      }
      if (hasSeed || (!bestHasSeed && (!bestPix || pix.length > bestPix.length))) {
        bestPix = pix;
        bestHasSeed = hasSeed;
        bestBox = { lx0, ly0, lx1, ly1 };
      }
    }

    if (!bestPix || bestPix.length < 16) return null;
    const rawLoop = extractInstanceOuterLoop(bestPix, bestBox.lx0, bestBox.ly0, bestBox.lx1, bestBox.ly1, w, h, false);
    if (!rawLoop) return null;
    // Gently stabilize clipped boundary so it stays smooth (never jagged!) while remaining flush
    const lvl = smoothLevel != null ? smoothLevel : 45;
    return lvl > 5 ? GeoSeg.stabilizePolygon(rawLoop, w, h, Math.min(55, lvl)) : rdpClosed(rawLoop, 1.2);
  }

  /**
   * Convex Hull points helper (for amodal rock completion across hammer/tape/leaf occluders!)
   */
  function convexHullPts(pts) {
    if (pts.length <= 3) return pts;
    const sorted = pts.slice().sort((a, b) => a[0] !== b[0] ? a[0] - b[0] : a[1] - b[1]);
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
    return lo.slice(0, -1).concat(hi.slice(0, -1));
  }

  /**
   * Amodal Occluder Bridging:
   * If two rock fragments sit directly opposite each other across a detected occluder
   * (measuring tape, geological hammer, or leaf in `excl`), bridge them into ONE complete
   * predicted original rock shape across the occluder!
   */
  GeoSeg.bridgeAcrossOccluders = function (fragments, excl, w, h, stabLevel) {
    if (!fragments || fragments.length < 2 || !excl) return fragments;
    const metas = fragments.map((f, idx) => {
      let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, sx = 0, sy = 0;
      for (const p of f.polygon) {
        if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0];
        if (p[1] < miny) miny = p[1]; if (p[1] > maxy) maxy = p[1];
        sx += p[0]; sy += p[1];
      }
      const n = f.polygon.length || 1;
      const cx = sx / n, cy = sy / n;
      const r = 0.5 * Math.hypot(maxx - minx, maxy - miny);
      // Check if fragment borders the occluder mask (`excl`)
      let touchesExcl = false;
      for (let k = 0; k < n; k += Math.max(1, Math.floor(n / 20))) {
        const px = Math.round(f.polygon[k][0]), py = Math.round(f.polygon[k][1]);
        for (let dy = -3; dy <= 3 && !touchesExcl; dy += 3) {
          for (let dx = -3; dx <= 3; dx += 3) {
            const xx = Math.max(0, Math.min(w - 1, px + dx));
            const yy = Math.max(0, Math.min(h - 1, py + dy));
            if (excl[yy * w + xx]) { touchesExcl = true; break; }
          }
        }
        if (touchesExcl) break;
      }
      return { idx, f, cx, cy, r, touchesExcl, merged: false };
    });

    const out = [];
    for (let i = 0; i < metas.length; i++) {
      const a = metas[i];
      if (a.merged) continue;
      if (a.touchesExcl) {
        let bestJ = -1, bestDist = 1e9;
        for (let j = i + 1; j < metas.length; j++) {
          const b = metas[j];
          if (b.merged || !b.touchesExcl) continue;
          const dist = Math.hypot(a.cx - b.cx, a.cy - b.cy);
          const maxBridge = Math.min(Math.max(w, h) * 0.16, (a.r + b.r) * 1.65 + 24);
          if (dist > maxBridge) continue;
          // Verify the segment between their centroids actually crosses the occluder (`excl`)!
          let exclHits = 0, steps = 12;
          for (let s = 1; s < steps; s++) {
            const t = s / steps;
            const mx = Math.max(0, Math.min(w - 1, Math.round(a.cx + (b.cx - a.cx) * t)));
            const my = Math.max(0, Math.min(h - 1, Math.round(a.cy + (b.cy - a.cy) * t)));
            if (excl[my * w + mx]) exclHits++;
          }
          if (exclHits >= 2 && dist < bestDist) {
            bestDist = dist;
            bestJ = j;
          }
        }
        if (bestJ >= 0) {
          const b = metas[bestJ];
          b.merged = true;
          const combinedPts = convexHullPts(a.f.polygon.concat(b.f.polygon));
          const bridged = GeoSeg.stabilizePolygon(combinedPts, w, h, stabLevel != null ? stabLevel : 68);
          out.push({
            id: a.f.id,
            polygon: bridged || combinedPts,
            touchEdge: a.f.touchEdge || b.f.touchEdge,
            source: a.f.source
          });
          continue;
        }
      }
      out.push(a.f);
    }
    return out;
  };

  /**
   * Clip a NEW fragment cleanly outside ALL existing (LOCKED) fragments!
   * Existing fragments are NEVER altered — ONLY the newly added fragment adjusts if they overlap!
   */
  GeoSeg.clipNewFragmentAgainstLocked = function (newPoly, lockedFragments, w, h, seedX, seedY, smoothLevel) {
    if (!newPoly || newPoly.length < 3) return null;
    if (!lockedFragments || lockedFragments.length === 0) return newPoly;
    const occupied = GeoSeg.buildOccupiedMask(lockedFragments, w, h);
    const sx = seedX != null ? seedX : newPoly[0][0];
    const sy = seedY != null ? seedY : newPoly[0][1];
    return clipPolygonBehindOccupied(newPoly, occupied, w, h, sx, sy, smoothLevel);
  };

  /* ==================== POLAR ACTIVE CONTOUR MAGIC KLIK (OCCLUSION-AWARE!) ==================== */
  GeoSeg.magicClastPolar = function (feat, cx, cy, sizeSlider, stabilizerLevel, existingFragments) {
    const { w, h, lumGF, gx, gy, aCh, byCh, creviceBarrier } = feat;
    const x0 = Math.max(2, Math.min(w - 3, cx));
    const y0 = Math.max(2, Math.min(h - 3, cy));

    // Build occupancy mask so Magic Klik NEVER intersects existing fragments!
    const occupied = GeoSeg.buildOccupiedMask(existingFragments, w, h);
    if (occupied[Math.round(y0) * w + Math.round(x0)]) {
      return { blockedByExisting: true };
    }

    let cL = 0, cA = 0, cB = 0, cN = 0;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const ix = Math.max(0, Math.min(w - 1, Math.round(x0 + dx)));
        const iy = Math.max(0, Math.min(h - 1, Math.round(y0 + dy)));
        const idx = iy * w + ix;
        cL += lumGF[idx]; cA += aCh[idx]; cB += byCh[idx]; cN++;
      }
    }
    cL /= cN; cA /= cN; cB /= cN;

    const numRays = 48;
    const maxR = Math.max(16, Math.min(Math.round(Math.max(w, h) * 0.25), Math.round(Math.max(w, h) * (0.02 + (sizeSlider / 100) * 0.22))));
    const minR = 4;
    const rSteps = maxR - minR + 1;
    const E = new Float32Array(numRays * rSteps);

    for (let k = 0; k < numRays; k++) {
      const ang = (k / numRays) * Math.PI * 2;
      const cosA = Math.cos(ang);
      const sinA = Math.sin(ang);

      for (let ri = 0; ri < rSteps; ri++) {
        const r = minR + ri;
        const px = Math.round(x0 + cosA * r);
        const py = Math.round(y0 + sinA * r);

        // Stop cleanly at window frame edge OR at any EXISTING fragment boundary (occlusion!)
        if (px <= 0 || px >= w - 1 || py <= 0 || py >= h - 1 || occupied[py * w + px]) {
          // Reward stopping right at the pixel BEFORE hitting the existing rock / frame
          const stopIdx = Math.max(0, ri - 1);
          E[k * rSteps + stopIdx] = -32.0;
          for (let r2 = ri; r2 < rSteps; r2++) E[k * rSteps + r2] = 120.0;
          break;
        }

        const idx = py * w + px;
        const radGrad = gx[idx] * cosA + gy[idx] * sinA;
        const edgeStrength = Math.abs(radGrad);
        const outwardDrop = Math.max(0, -radGrad);

        const inX = Math.max(0, Math.min(w - 1, Math.round(x0 + cosA * Math.max(1, r - 2.5))));
        const inY = Math.max(0, Math.min(h - 1, Math.round(y0 + sinA * Math.max(1, r - 2.5))));
        const outX = Math.max(0, Math.min(w - 1, Math.round(x0 + cosA * (r + 2.5))));
        const outY = Math.max(0, Math.min(h - 1, Math.round(y0 + sinA * (r + 2.5))));
        const inIdx = inY * w + inX;
        const outIdx = outY * w + outX;

        const lumDrop = lumGF[inIdx] - lumGF[outIdx];
        const colorJump = Math.hypot(
          (lumGF[outIdx] - cL) * 0.25,
          (aCh[outIdx] - cA) * 85.0,
          (byCh[outIdx] - cB) * 85.0
        );
        const valley = Math.max(0, 0.5 * (lumGF[inIdx] + lumGF[outIdx]) - lumGF[idx]) * 1.45;
        const distReg = (r / maxR) * 8.0;

        // Emphasize physical crevice + edge over pure brightness so darker weathered rims are included!
        const boundaryScore = edgeStrength * 1.30 + outwardDrop * 0.90 + creviceBarrier[idx] * 0.45 + Math.max(0, lumDrop) * 0.30 + valley + colorJump * 0.22;
        E[k * rSteps + ri] = distReg - boundaryScore;
      }
    }

    const maxJump = Math.max(2, Math.round(maxR * 0.16));
    const smoothWeight = 1.45;

    const solveDP = (initCosts) => {
      const dp = new Float32Array(numRays * rSteps);
      const prev = new Int16Array(numRays * rSteps);
      for (let ri = 0; ri < rSteps; ri++) {
        dp[ri] = initCosts ? initCosts[ri] : E[ri];
        prev[ri] = ri;
      }
      for (let k = 1; k < numRays; k++) {
        const curOff = k * rSteps, prevOff = (k - 1) * rSteps;
        for (let ri = 0; ri < rSteps; ri++) {
          let bestVal = 1e9, bestP = ri;
          const lo = Math.max(0, ri - maxJump), hi = Math.min(rSteps - 1, ri + maxJump);
          for (let pi = lo; pi <= hi; pi++) {
            const diff = ri - pi;
            const cost = dp[prevOff + pi] + smoothWeight * diff * diff;
            if (cost < bestVal) { bestVal = cost; bestP = pi; }
          }
          dp[curOff + ri] = bestVal + E[curOff + ri];
          prev[curOff + ri] = bestP;
        }
      }
      return { dp, prev };
    };

    const pass1 = solveDP(null);
    const lastOff = (numRays - 1) * rSteps;
    let bestEnd = 0, bestCost = 1e9;
    for (let ri = 0; ri < rSteps; ri++) {
      if (pass1.dp[lastOff + ri] < bestCost) { bestCost = pass1.dp[lastOff + ri]; bestEnd = ri; }
    }

    const init2 = new Float32Array(rSteps);
    for (let ri = 0; ri < rSteps; ri++) {
      const diff = ri - bestEnd;
      init2[ri] = E[ri] + smoothWeight * diff * diff * 1.4;
    }
    const pass2 = solveDP(init2);
    let endR = bestEnd;
    bestCost = 1e9;
    for (let ri = 0; ri < rSteps; ri++) {
      const diff = ri - bestEnd;
      const total = pass2.dp[lastOff + ri] + smoothWeight * diff * diff * 1.4;
      if (total < bestCost) { bestCost = total; endR = ri; }
    }

    const radii = new Float32Array(numRays);
    let curRi = endR;
    for (let k = numRays - 1; k >= 0; k--) {
      radii[k] = minR + curRi;
      curRi = pass2.prev[k * rSteps + curRi];
    }

    const rawPts = [];
    for (let k = 0; k < numRays; k++) {
      const ang = (k / numRays) * Math.PI * 2;
      rawPts.push([
        Math.max(0, Math.min(w, x0 + Math.cos(ang) * radii[k])),
        Math.max(0, Math.min(h, y0 + Math.sin(ang) * radii[k]))
      ]);
    }

    // Also expose mask-to-polygon helper for AI Vision (Gemini 2.5 Flash segmentation masks!)
    let poly = GeoSeg.stabilizePolygon(rawPts, w, h, stabilizerLevel != null ? stabilizerLevel : 68);
    // Guarantee mathematically ZERO intersection with any existing locked rock!
    poly = clipPolygonBehindOccupied(poly, occupied, w, h, x0, y0, 48);
    if (!poly || poly.length < 3) return null;

    let touchEdge = false;
    for (const p of poly) {
      if (p[0] <= 1.5 || p[0] >= w - 1.5 || p[1] <= 1.5 || p[1] >= h - 1.5) { touchEdge = true; break; }
    }
    return { polygon: poly, touchEdge, source: 'magic' };
  };

  /* ==================== INSTANCE POLYGON UTILITIES ==================== */
  GeoSeg.pointInPolygon = function (px, py, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1];
      const xj = poly[j][0], yj = poly[j][1];
      const intersect = ((yi > py) !== (yj > py)) && (px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-12) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  };

  GeoSeg.computeStatsFromFragments = function (fragments, w, h) {
    const off = document.createElement('canvas');
    off.width = w; off.height = h;
    const octx = off.getContext('2d');
    octx.clearRect(0, 0, w, h);
    octx.fillStyle = '#FFFFFF';

    let edgeCount = 0;
    for (let i = 0; i < fragments.length; i++) {
      const poly = fragments[i].polygon;
      if (!poly || poly.length < 3) continue;
      let touches = false;
      octx.beginPath();
      octx.moveTo(poly[0][0], poly[0][1]);
      for (let k = 1; k < poly.length; k++) {
        octx.lineTo(poly[k][0], poly[k][1]);
        if (poly[k][0] <= 1.5 || poly[k][0] >= w - 1.5 || poly[k][1] <= 1.5 || poly[k][1] >= h - 1.5) touches = true;
      }
      if (poly[0][0] <= 1.5 || poly[0][0] >= w - 1.5 || poly[0][1] <= 1.5 || poly[0][1] >= h - 1.5) touches = true;
      octx.closePath();
      octx.fill();
      if (touches) edgeCount++;
    }

    const data = octx.getImageData(0, 0, w, h).data;
    const totalPx = w * h;
    let fragPx = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] > 127) fragPx++;

    const fragPct = (fragPx / totalPx) * 100.0;
    return {
      fragPx, totalPx, fragPct,
      matrixPct: 100.0 - fragPct,
      count: fragments.length,
      edgeCount
    };
  };

  GeoSeg.eraseStrokeFromFragments = function (fragments, strokePts, brushRadius, w, h) {
    if (!strokePts || strokePts.length === 0 || !fragments || fragments.length === 0) return fragments;

    let sMinX = 1e9, sMaxX = -1e9, sMinY = 1e9, sMaxY = -1e9;
    for (const [x, y] of strokePts) {
      if (x - brushRadius < sMinX) sMinX = x - brushRadius;
      if (x + brushRadius > sMaxX) sMaxX = x + brushRadius;
      if (y - brushRadius < sMinY) sMinY = y - brushRadius;
      if (y + brushRadius > sMaxY) sMaxY = y + brushRadius;
    }

    const out = [];
    const c = document.createElement('canvas');
    const cctx = c.getContext('2d');

    for (let i = 0; i < fragments.length; i++) {
      const f = fragments[i];
      const poly = f.polygon;
      let pMinX = 1e9, pMaxX = -1e9, pMinY = 1e9, pMaxY = -1e9;
      for (const p of poly) {
        if (p[0] < pMinX) pMinX = p[0]; if (p[0] > pMaxX) pMaxX = p[0];
        if (p[1] < pMinY) pMinY = p[1]; if (p[1] > pMaxY) pMaxY = p[1];
      }
      if (pMaxX < sMinX || pMinX > sMaxX || pMaxY < sMinY || pMinY > sMaxY) {
        out.push(f);
        continue;
      }

      const bx0 = Math.max(0, Math.floor(pMinX) - 2);
      const by0 = Math.max(0, Math.floor(pMinY) - 2);
      const bx1 = Math.min(w, Math.ceil(pMaxX) + 2);
      const by1 = Math.min(h, Math.ceil(pMaxY) + 2);
      const bw = Math.max(1, bx1 - bx0), bh = Math.max(1, by1 - by0);

      c.width = bw; c.height = bh;
      cctx.clearRect(0, 0, bw, bh);
      cctx.globalCompositeOperation = 'source-over';
      cctx.fillStyle = '#FFFFFF';
      cctx.beginPath();
      cctx.moveTo(poly[0][0] - bx0, poly[0][1] - by0);
      for (let k = 1; k < poly.length; k++) cctx.lineTo(poly[k][0] - bx0, poly[k][1] - by0);
      cctx.closePath();
      cctx.fill();

      cctx.globalCompositeOperation = 'destination-out';
      cctx.lineCap = 'round'; cctx.lineJoin = 'round';
      cctx.lineWidth = brushRadius * 2;
      cctx.strokeStyle = '#000000'; cctx.fillStyle = '#000000';
      if (strokePts.length === 1) {
        cctx.beginPath();
        cctx.arc(strokePts[0][0] - bx0, strokePts[0][1] - by0, brushRadius, 0, Math.PI * 2);
        cctx.fill();
      } else {
        cctx.beginPath();
        cctx.moveTo(strokePts[0][0] - bx0, strokePts[0][1] - by0);
        for (let k = 1; k < strokePts.length; k++) cctx.lineTo(strokePts[k][0] - bx0, strokePts[k][1] - by0);
        cctx.stroke();
      }

      const imgD = cctx.getImageData(0, 0, bw, bh).data;
      const mask = new Uint8Array(bw * bh);
      let remCount = 0;
      for (let p = 0; p < bw * bh; p++) if (imgD[p * 4 + 3] > 127) { mask[p] = 1; remCount++; }
      if (remCount < 14) continue;

      const vis = new Uint8Array(bw * bh);
      const q = new Int32Array(bw * bh);
      let subIdx = 0;
      for (let p = 0; p < bw * bh; p++) {
        if (!mask[p] || vis[p]) continue;
        let head = 0, tail = 0;
        vis[p] = 1; q[tail++] = p;
        const pix = [];
        let lx0 = w, lx1 = 0, ly0 = h, ly1 = 0;
        while (head < tail) {
          const cur = q[head++];
          const ly = (cur / bw) | 0, lx = cur - ly * bw;
          const gx = lx + bx0, gy = ly + by0;
          pix.push(gy * w + gx);
          if (gx < lx0) lx0 = gx; if (gx > lx1) lx1 = gx;
          if (gy < ly0) ly0 = gy; if (gy > ly1) ly1 = gy;
          if (lx > 0 && mask[cur - 1] && !vis[cur - 1]) { vis[cur - 1] = 1; q[tail++] = cur - 1; }
          if (lx < bw - 1 && mask[cur + 1] && !vis[cur + 1]) { vis[cur + 1] = 1; q[tail++] = cur + 1; }
          if (ly > 0 && mask[cur - bw] && !vis[cur - bw]) { vis[cur - bw] = 1; q[tail++] = cur - bw; }
          if (ly < bh - 1 && mask[cur + bw] && !vis[cur + bw]) { vis[cur + bw] = 1; q[tail++] = cur + bw; }
        }
        if (pix.length < 14) continue;
        const rawLoop = extractInstanceOuterLoop(pix, lx0, ly0, lx1, ly1, w, h, false);
        if (!rawLoop) continue;
        const newPoly = GeoSeg.stabilizePolygon(rawLoop, w, h, 45);
        if (newPoly && newPoly.length >= 3) {
          out.push({
            id: subIdx === 0 ? f.id : `${f.id}_s${subIdx}`,
            polygon: newPoly,
            touchEdge: lx0 <= 1 || ly0 <= 1 || lx1 >= w - 2 || ly1 >= h - 2,
            source: f.source
          });
          subIdx++;
        }
      }
    }
    return out;
  };

  /**
   * Convert a binary mask inside a bounding box (e.g., from AI Vision Gemini 2.5 Flash)
   * into a smooth stabilized polygon clamped inside [0..w, 0..h].
   */
  GeoSeg.maskPixelsToPolygon = function (pixels, minx, miny, maxx, maxy, w, h, stabLevel) {
    if (!pixels || pixels.length < 6) return null;
    const rawLoop = extractInstanceOuterLoop(pixels, minx, miny, maxx, maxy, w, h, true);
    if (!rawLoop) return null;
    return GeoSeg.stabilizePolygon(rawLoop, w, h, stabLevel != null ? stabLevel : 68);
  };

  /**
   * WYSIWYG Freehand Outline Pen Finalizer:
   * ZERO post-release smoothing! Because real-time stabilizing already ran during drawing,
   * the exact line you drew on screen IS your final polygon (connects last point to first point).
   */
  GeoSeg.finalizeFreehandOutline = function (rawPts, w, h) {
    if (!rawPts || rawPts.length < 3) return null;
    const pts = [];
    for (let i = 0; i < rawPts.length; i++) {
      const px = Math.max(0, Math.min(w, rawPts[i][0]));
      const py = Math.max(0, Math.min(h, rawPts[i][1]));
      if (pts.length === 0 || Math.hypot(px - pts[pts.length - 1][0], py - pts[pts.length - 1][1]) >= 0.8) {
        pts.push([px, py]);
      }
    }
    if (pts.length < 3) return null;
    let touchEdge = false;
    for (const p of pts) {
      if (p[0] <= 1.5 || p[0] >= w - 1.5 || p[1] <= 1.5 || p[1] >= h - 1.5) { touchEdge = true; break; }
    }
    return { polygon: pts, touchEdge, source: 'manual' };
  };

  // =========================================================================
  // FREEHAND PEN RESHAPE (QGIS / CorelDRAW style):
  // Draw a freehand stroke across any existing polygon boundary.
  // Automatically UNIONS (fills concave dents / expands) when drawn outward,
  // or SUBTRACTS (trims bulges) when drawn inward, preserving the untouched
  // part of the rock 100% intact.
  // =========================================================================
  function reshapeSegIntersect(ax, ay, bx, by, cx, cy, dx, dy) {
    const rX = bx - ax, rY = by - ay;
    const sX = dx - cx, sY = dy - cy;
    const denom = rX * sY - rY * sX;
    if (Math.abs(denom) < 1e-9) return null;
    const qpX = cx - ax, qpY = cy - ay;
    const t = (qpX * sY - qpY * sX) / denom;
    const u = (qpX * rY - qpY * rX) / denom;
    if (t >= -1e-6 && t <= 1 + 1e-6 && u >= -1e-6 && u <= 1 + 1e-6) {
      const tc = Math.max(0, Math.min(1, t));
      const uc = Math.max(0, Math.min(1, u));
      return { t: tc, u: uc, x: ax + tc * rX, y: ay + tc * rY };
    }
    return null;
  }

  function closestPointOnPolyBoundary(poly, px, py) {
    const n = poly.length;
    let bestD2 = Infinity, bestEdge = 0, bestU = 0, bestX = poly[0][0], bestY = poly[0][1];
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const l2 = dx * dx + dy * dy;
      let u = l2 > 1e-9 ? ((px - a[0]) * dx + (py - a[1]) * dy) / l2 : 0;
      u = Math.max(0, Math.min(1, u));
      const cx = a[0] + u * dx, cy = a[1] + u * dy;
      const d2 = (px - cx) * (px - cx) + (py - cy) * (py - cy);
      if (d2 < bestD2) {
        bestD2 = d2; bestEdge = i; bestU = u; bestX = cx; bestY = cy;
      }
    }
    return { edgeIdx: bestEdge, u: bestU, x: bestX, y: bestY, dist: Math.sqrt(bestD2) };
  }

  function extractPolyForwardArc(poly, eFrom, uFrom, eTo, uTo) {
    const n = poly.length;
    const pts = [];
    if (eFrom === eTo) {
      if (uFrom <= uTo) return pts; // strictly on the same edge forward
      for (let step = 1; step <= n; step++) {
        pts.push(poly[(eFrom + step) % n]);
      }
      return pts;
    }
    let idx = (eFrom + 1) % n;
    for (let guard = 0; guard <= n; guard++) {
      pts.push(poly[idx]);
      if (idx === eTo) break;
      idx = (idx + 1) % n;
    }
    return pts;
  }

  function reshapePolyArea(pts) {
    if (!pts || pts.length < 3) return 0;
    let s = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      s += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
    }
    return Math.abs(s) * 0.5;
  }

  function cleanReshapePolygon(pts, w, h) {
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const x = Math.max(0, Math.min(w, pts[i][0]));
      const y = Math.max(0, Math.min(h, pts[i][1]));
      if (out.length === 0 || Math.hypot(x - out[out.length - 1][0], y - out[out.length - 1][1]) >= 0.7) {
        out.push([x, y]);
      }
    }
    if (out.length > 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) < 0.7) {
      out.pop();
    }
    return out;
  }

  function collectBoundaryCrossings(poly, strokePts) {
    const n = poly.length;
    const raw = [];
    for (let s = 0; s < strokePts.length - 1; s++) {
      const a = strokePts[s], b = strokePts[s + 1];
      for (let e = 0; e < n; e++) {
        const c = poly[e], d = poly[(e + 1) % n];
        const hit = reshapeSegIntersect(a[0], a[1], b[0], b[1], c[0], c[1], d[0], d[1]);
        if (hit) {
          raw.push({
            sPos: s + hit.t,
            sIdx: s,
            t: hit.t,
            edgeIdx: e,
            u: hit.u,
            x: hit.x,
            y: hit.y
          });
        }
      }
    }
    raw.sort((p, q) => p.sPos - q.sPos);
    const dedup = [];
    for (const c of raw) {
      if (dedup.length === 0 || Math.hypot(c.x - dedup[dedup.length - 1].x, c.y - dedup[dedup.length - 1].y) >= 0.6) {
        dedup.push(c);
      }
    }
    return dedup;
  }

  /**
   * Reshape a single polygon using a freehand pen stroke.
   * Handles all real-world stylus gestures:
   * - Crosses boundary at both ends (trims overshoots cleanly)
   * - Skims/grazes boundary at one end and stops ON the thick outline at the other end
   * - Starts and ends right ON/near the outline without crossing the centerline
   * Returns { polygon, touchEdge, oldArea, newArea, crossingsCount, anchorGap } or null.
   */
  GeoSeg.reshapePolygonWithStroke = function (poly, strokePts, w, h, snapDist) {
    if (!poly || poly.length < 3 || !strokePts || strokePts.length < 2) return null;
    const maxSnap = snapDist != null ? snapDist : 24;

    // Cumulative arc length along strokePts so we know where each crossing sits (0..1)
    const nS = strokePts.length;
    const sCum = new Float64Array(nS);
    for (let i = 1; i < nS; i++) {
      sCum[i] = sCum[i - 1] + Math.hypot(strokePts[i][0] - strokePts[i - 1][0], strokePts[i][1] - strokePts[i - 1][1]);
    }
    const totalStrokeLen = sCum[nS - 1];
    if (totalStrokeLen < 2.5) return null;

    const crossingArcFrac = (c) => {
      const segLen = Math.hypot(
        strokePts[c.sIdx + 1][0] - strokePts[c.sIdx][0],
        strokePts[c.sIdx + 1][1] - strokePts[c.sIdx][1]
      );
      return (sCum[c.sIdx] + c.t * segLen) / totalStrokeLen;
    };

    const crossings = collectBoundaryCrossings(poly, strokePts);
    const snapStart = closestPointOnPolyBoundary(poly, strokePts[0][0], strokePts[0][1]);
    const snapEnd = closestPointOnPolyBoundary(poly, strokePts[nS - 1][0], strokePts[nS - 1][1]);

    // Anchor START (near frac 0) and END (near frac 1) independently so grazing/micro-crossings
    // at one end NEVER discard the rest of the stroke!
    let first = null, last = null;
    let firstFromCross = false, lastFromCross = false;
    let startIdx = 0, endIdx = nS - 1;

    if (crossings.length >= 1 && crossingArcFrac(crossings[0]) <= 0.45) {
      first = crossings[0];
      firstFromCross = true;
      startIdx = first.sIdx + 1;
    } else if (snapStart.dist <= maxSnap) {
      first = snapStart;
      startIdx = 0;
    }

    if (crossings.length >= 1) {
      const cLast = crossings[crossings.length - 1];
      const fracLast = crossingArcFrac(cLast);
      if (fracLast >= 0.55 && (!firstFromCross || cLast !== crossings[0])) {
        last = cLast;
        lastFromCross = true;
        endIdx = last.sIdx;
      }
    }
    if (!last && snapEnd.dist <= maxSnap) {
      last = snapEnd;
      endIdx = nS - 1;
    }

    // Fallback for long-tail overshoots where both genuine crossings sit in the middle (0.45..0.55)
    if ((!first || !last) && crossings.length >= 2) {
      const c0 = crossings[0];
      const c1 = crossings[crossings.length - 1];
      if (Math.hypot(c0.x - c1.x, c0.y - c1.y) >= 2.5) {
        first = c0;
        last = c1;
        firstFromCross = true;
        lastFromCross = true;
        startIdx = first.sIdx + 1;
        endIdx = last.sIdx;
      }
    }

    if (!first || !last) return null;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 2.0) return null;

    const trimmedStroke = [[first.x, first.y]];
    for (let i = startIdx; i <= endIdx; i++) {
      trimmedStroke.push(strokePts[i]);
    }
    trimmedStroke.push([last.x, last.y]);

    const arcBtoA = extractPolyForwardArc(poly, last.edgeIdx, last.u, first.edgeIdx, first.u);
    const arcAtoB = extractPolyForwardArc(poly, first.edgeIdx, first.u, last.edgeIdx, last.u);

    const cand1 = cleanReshapePolygon([...trimmedStroke, ...arcBtoA], w, h);
    const cand2 = cleanReshapePolygon([...trimmedStroke.slice().reverse(), ...arcAtoB], w, h);

    const area1 = cand1.length >= 3 ? reshapePolyArea(cand1) : 0;
    const area2 = cand2.length >= 3 ? reshapePolyArea(cand2) : 0;
    const bestPoly = area1 >= area2 ? cand1 : cand2;
    const newArea = Math.max(area1, area2);
    if (!bestPoly || bestPoly.length < 3 || newArea < 4) return null;

    let touchEdge = false;
    for (const p of bestPoly) {
      if (p[0] <= 1.5 || p[0] >= w - 1.5 || p[1] <= 1.5 || p[1] >= h - 1.5) { touchEdge = true; break; }
    }
    const anchorGap = (firstFromCross ? 0 : snapStart.dist) + (lastFromCross ? 0 : snapEnd.dist);
    return {
      polygon: bestPoly,
      touchEdge,
      oldArea: reshapePolyArea(poly),
      newArea,
      crossingsCount: (firstFromCross ? 1 : 0) + (lastFromCross ? 1 : 0),
      anchorGap
    };
  };

  /**
   * Automatically find which fragment in `fragments` the user's reshape stroke targets,
   * and compute its reshaped polygon. Picks the polygon with the tightest anchor contact.
   */
  GeoSeg.findAndReshapeFragment = function (fragments, strokePts, w, h, snapDist) {
    if (!fragments || !fragments.length || !strokePts || strokePts.length < 2) return null;
    const margin = (snapDist != null ? snapDist : 24) + 8;
    let sMinX = Infinity, sMinY = Infinity, sMaxX = -Infinity, sMaxY = -Infinity;
    for (const p of strokePts) {
      if (p[0] < sMinX) sMinX = p[0];
      if (p[1] < sMinY) sMinY = p[1];
      if (p[0] > sMaxX) sMaxX = p[0];
      if (p[1] > sMaxY) sMaxY = p[1];
    }

    let best = null;
    for (let i = 0; i < fragments.length; i++) {
      const f = fragments[i];
      if (!f.polygon || f.polygon.length < 3) continue;
      let fMinX = Infinity, fMinY = Infinity, fMaxX = -Infinity, fMaxY = -Infinity;
      for (const p of f.polygon) {
        if (p[0] < fMinX) fMinX = p[0];
        if (p[1] < fMinY) fMinY = p[1];
        if (p[0] > fMaxX) fMaxX = p[0];
        if (p[1] > fMaxY) fMaxY = p[1];
      }
      if (fMaxX + margin < sMinX || fMinX - margin > sMaxX || fMaxY + margin < sMinY || fMinY - margin > sMaxY) {
        continue;
      }

      const res = GeoSeg.reshapePolygonWithStroke(f.polygon, strokePts, w, h, snapDist);
      if (!res) continue;

      // Tightest anchorGap wins (0 for genuine 2-crossing strokes, ~0-2 px for edge-to-edge strokes);
      // slight tie-break bonus for genuine boundary crossings.
      const score = -res.anchorGap + res.crossingsCount * 1.5;
      if (!best || score > best.score) {
        best = { index: i, fragment: f, result: res, score };
      }
    }
    return best;
  };

  global.GeoSeg = GeoSeg;
})(window);
