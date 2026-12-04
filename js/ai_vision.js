/* ============================================================================
   GeoScreen — Semantic AI Vision Engine v2.3 (js/ai_vision.js)
   - Gemini 3.5 Flash-Lite semantic rock object detection + polygon contours
   - ZERO Teardrop Cusp Bug (deduplicates repeated start/end vertices!)
   - Constrained Polar Edge-Snap Refinement: snaps AI polygons to TRUE
     subangular/subrounded rock edges (NOT artificial circles!), while keeping
     amodal prediction behind hammer/tape/leaf occluders!
   - Anti-Sliver Deduplication (removes thin crescent duplicates on big rocks)
   - AI Scale Foreshortening Tilt Estimator (estimates cos(theta) tilt angle!)
   ============================================================================ */

(function (global) {
  'use strict';

  const GeoAI = {};

  const MODEL_CANDIDATES = ['gemini-3.5-flash-lite', 'gemini-3.5-flash'];
  const STORAGE_KEY = 'geoscreen_gemini_api_key';

  GeoAI.getSavedKey = function () {
    try { return localStorage.getItem(STORAGE_KEY) || ''; }
    catch (_) { return ''; }
  };

  GeoAI.saveKey = function (key) {
    try { localStorage.setItem(STORAGE_KEY, (key || '').trim()); }
    catch (_) {}
  };

  function buildPrompt(sizeM, minDiamMm, isTile) {
    const areaDesc = isTile
      ? `a zoomed quadrant of a ${sizeM}x${sizeM} m geological outcrop window`
      : `a ${sizeM}x${sizeM} m geological outcrop window`;
    return [
      `You are an expert field geologist delineating discrete rock clasts / fragments on ${areaDesc}.`,
      `Detect EVERY visible rock fragment (clast, pebble, cobble, boulder) larger than ${minDiamMm} mm in diameter.`,
      `CRITICAL GEOLOGICAL RULES:`,
      `1. Identify fragments by their TRUE 3D ROCK OBJECT SHAPE — NOT by color or brightness alone. Include darker weathered/shaded rims as part of the SAME single rock. NEVER split one large rock into multiple overlapping detections.`,
      `2. Follow the TRUE angular, subangular, or subrounded outline of each rock — do NOT output generic circles or ovals. Do NOT repeat the first point at the end of the polygon.`,
      `3. STRICTLY IGNORE non-rock objects: sandy/muddy matrix, flat soil patches, dry brown leaves, green leaves, grass, twigs, sticks, roots, geological hammer, measuring tape, and shadows.`,
      `4. AMODAL OCCLUSION PREDICTION: If a rock fragment is partially covered by a measuring tape, geological hammer, twig, or leaf, trace its complete predicted natural rock polygon extending underneath that covering object.`,
      `5. Keep distinct adjacent touching rocks as SEPARATE non-overlapping polygons.`,
      `Return JSON with key "fragments", each with:`,
      `- "box_2d": [ymin, xmin, ymax, xmax] integers normalized 0-1000`,
      `- "polygon": list of 10 to 18 distinct [x, y] integer vertices (0-1000) tracing the rock boundary clockwise (do NOT repeat the first vertex at the end)`,
      `- "label": "rock fragment"`
    ].join('\n');
  }

  const RESPONSE_SCHEMA = {
    type: 'OBJECT',
    properties: {
      fragments: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            box_2d: { type: 'ARRAY', items: { type: 'INTEGER' } },
            polygon: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'INTEGER' } } },
            label: { type: 'STRING' }
          },
          required: ['box_2d', 'polygon', 'label']
        }
      }
    },
    required: ['fragments']
  };

  function canvasToJpegBase64(canvas, maxDim, quality) {
    const s = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const w = Math.max(64, Math.round(canvas.width * s));
    const h = Math.max(64, Math.round(canvas.height * s));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(canvas, 0, 0, w, h);
    return c.toDataURL('image/jpeg', quality || 0.90).split(',')[1];
  }

  function parseFragmentsJson(rawText) {
    if (!rawText) return [];
    let txt = rawText.trim();
    const fenceMatch = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenceMatch) txt = fenceMatch[1].trim();

    try {
      const parsed = JSON.parse(txt);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.fragments)) return parsed.fragments;
      if (parsed && Array.isArray(parsed.elements)) return parsed.elements;
    } catch (_) {
      const recovered = [];
      const re = /\{\s*"box_2d"\s*:\s*\[[^\]]+\][\s\S]*?"polygon"\s*:\s*\[\[[\s\S]*?\]\][\s\S]*?\}/g;
      let m;
      while ((m = re.exec(txt)) !== null) {
        try { recovered.push(JSON.parse(m[0])); } catch (__) {}
      }
      if (recovered.length > 0) return recovered;
    }
    return [];
  }

  async function callSingleModel(modelName, apiKey, base64Jpeg, prompt, schema) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const body = {
      contents: [
        {
          parts: [
            { inline_data: { mime_type: 'image/jpeg', data: base64Jpeg } },
            { text: prompt }
          ]
        }
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: schema,
        maxOutputTokens: 16384
      }
    };

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });

    if (!resp.ok) {
      let errMsg = `HTTP ${resp.status}`;
      try {
        const errJson = await resp.json();
        if (errJson && errJson.error && errJson.error.message) errMsg = errJson.error.message;
      } catch (_) {}
      const err = new Error(errMsg);
      err.status = resp.status;
      throw err;
    }

    const data = await resp.json();
    const parts = (data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    return parts.map((p) => p.text || '').join('\n');
  }

  async function callGeminiWithFallback(apiKey, base64Jpeg, prompt, schema) {
    let lastErr = null;
    for (let i = 0; i < MODEL_CANDIDATES.length; i++) {
      try {
        return await callSingleModel(MODEL_CANDIDATES[i], apiKey, base64Jpeg, prompt, schema);
      } catch (err) {
        lastErr = err;
        const msg = String(err.message || '').toLowerCase();
        if (err.status === 401 || err.status === 403 || msg.includes('api key')) throw err;
      }
    }
    throw lastErr || new Error('Gagal menghubungi Gemini AI Vision.');
  }

  function polyArea(pts) {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
      const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
      a += p1[0] * p2[1] - p2[0] * p1[1];
    }
    return Math.abs(a) * 0.5;
  }

  /**
   * Clean polygon vertices: removes consecutive duplicates AND removes repeated closing vertex
   * (fixes the sharp "teardrop cusp" artifact caused when pts[0] == pts[last]!).
   */
  function cleanClosedVertices(pts) {
    if (!pts || pts.length < 3) return [];
    const out = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (out.length === 0 || Math.hypot(p[0] - out[out.length - 1][0], p[1] - out[out.length - 1][1]) >= 1.5) {
        out.push([p[0], p[1]]);
      }
    }
    // Remove duplicated closing vertex (the #1 cause of teardrop pinch cusps!)
    while (out.length > 3 && Math.hypot(out[out.length - 1][0] - out[0][0], out[out.length - 1][1] - out[0][1]) < 2.5) {
      out.pop();
    }
    return out;
  }

  /**
   * Ray-polygon intersection distance from (cx, cy) along unit vector (cosA, sinA)
   */
  function rayPolygonRadius(cx, cy, cosA, sinA, poly, fallbackR) {
    let bestT = -1;
    const n = poly.length;
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      const vx = b[0] - a[0], vy = b[1] - a[1];
      const denom = cosA * vy - sinA * vx;
      if (Math.abs(denom) < 1e-7) continue;
      const dx = a[0] - cx, dy = a[1] - cy;
      const t = (dx * vy - dy * vx) / denom;
      const u = (dx * sinA - dy * cosA) / denom;
      if (t > 1.0 && u >= -0.02 && u <= 1.02) {
        if (bestT < 0 || t > bestT) bestT = t;
      }
    }
    return bestT > 1.0 ? bestT : fallbackR;
  }

  /**
   * Constrained Polar Edge-Snap Refinement:
   * Takes a rock's semantic AI polygon & box_2d and snaps its 48-ray contour tightly to the
   * TRUE subangular/subrounded rock boundary in the real outcrop image (never overly round,
   * never teardrop!), while trusting the AI's amodal shape across any hammer/tape/leaf occluder!
   */
  function refineAiPolygonToRockEdge(aiPts, feat, excl, w, h, stabLevel) {
    if (!feat || !aiPts || aiPts.length < 3) return aiPts;

    // Centroid & average radius of AI rock
    let cx = 0, cy = 0, minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
    for (const p of aiPts) {
      cx += p[0]; cy += p[1];
      if (p[0] < minx) minx = p[0]; if (p[0] > maxx) maxx = p[0];
      if (p[1] < miny) miny = p[1]; if (p[1] > maxy) maxy = p[1];
    }
    cx /= aiPts.length; cy /= aiPts.length;
    const approxR = Math.max(5, 0.25 * ((maxx - minx) + (maxy - miny)));
    if (approxR < 6) return aiPts;

    const { lumGF, gx, gy, creviceBarrier } = feat;
    const numRays = 48;
    const rAi = new Float32Array(numRays);
    let maxR = 12;

    for (let k = 0; k < numRays; k++) {
      const ang = (k / numRays) * Math.PI * 2;
      const r = rayPolygonRadius(cx, cy, Math.cos(ang), Math.sin(ang), aiPts, approxR);
      rAi[k] = Math.max(4, Math.min(Math.max(w, h) * 0.28, r));
      if (rAi[k] * 1.28 > maxR) maxR = Math.ceil(rAi[k] * 1.28);
    }

    const minR = 3;
    maxR = Math.min(Math.round(Math.max(w, h) * 0.30), Math.max(12, maxR));
    const rSteps = maxR - minR + 1;
    const E = new Float32Array(numRays * rSteps);

    for (let k = 0; k < numRays; k++) {
      const ang = (k / numRays) * Math.PI * 2;
      const cosA = Math.cos(ang), sinA = Math.sin(ang);
      const targetR = rAi[k];
      const loR = Math.max(minR, Math.floor(targetR * 0.62));
      const hiR = Math.min(maxR, Math.ceil(targetR * 1.26));

      for (let ri = 0; ri < rSteps; ri++) {
        const r = minR + ri;
        if (r < loR || r > hiR) {
          E[k * rSteps + ri] = 95.0 + Math.abs(r - targetR) * 2.0;
          continue;
        }
        const px = Math.round(cx + cosA * r);
        const py = Math.round(cy + sinA * r);

        if (px <= 0 || px >= w - 1 || py <= 0 || py >= h - 1) {
          E[k * rSteps + ri] = -20.0;
          for (let r2 = ri + 1; r2 < rSteps; r2++) E[k * rSteps + r2] = 95.0;
          break;
        }

        const idx = py * w + px;
        // Soft quadratic anchor to the AI semantic polygon radius
        const relDiff = (r - targetR) / Math.max(6, targetR);
        const aiPrior = relDiff * relDiff * 38.0;

        // If this ray crosses an occluder (hammer, measuring tape, leaf), TRUST the AI amodal prediction!
        if (excl && excl[idx]) {
          E[k * rSteps + ri] = aiPrior * 2.5;
          continue;
        }

        // Physical edge attraction (subangular/subrounded true rock face boundary!)
        const radGrad = gx[idx] * cosA + gy[idx] * sinA;
        const edgeStrength = Math.abs(radGrad);
        const outwardDrop = Math.max(0, -radGrad);
        const inX = Math.max(0, Math.min(w - 1, Math.round(cx + cosA * Math.max(1, r - 2.5))));
        const inY = Math.max(0, Math.min(h - 1, Math.round(cy + sinA * Math.max(1, r - 2.5))));
        const outX = Math.max(0, Math.min(w - 1, Math.round(cx + cosA * (r + 2.5))));
        const outY = Math.max(0, Math.min(h - 1, Math.round(cy + sinA * (r + 2.5))));
        const valley = Math.max(0, 0.5 * (lumGF[inY * w + inX] + lumGF[outY * w + outX]) - lumGF[idx]) * 1.25;

        const rockEdge = edgeStrength * 1.15 + outwardDrop * 0.85 + creviceBarrier[idx] * 0.42 + valley;
        E[k * rSteps + ri] = aiPrior - rockEdge;
      }
    }

    // Circular Dynamic Programming (2-pass seamless loop — zero teardrop pinch!)
    const maxJump = Math.max(2, Math.round(approxR * 0.24));
    const smoothW = 1.35;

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
            const cost = dp[prevOff + pi] + smoothW * diff * diff;
            if (cost < bestVal) { bestVal = cost; bestP = pi; }
          }
          dp[curOff + ri] = bestVal + E[curOff + ri];
          prev[curOff + ri] = bestP;
        }
      }
      return { dp, prev };
    };

    const p1 = solveDP(null);
    const lastOff = (numRays - 1) * rSteps;
    let bestEnd = 0, bestCost = 1e9;
    for (let ri = 0; ri < rSteps; ri++) {
      if (p1.dp[lastOff + ri] < bestCost) { bestCost = p1.dp[lastOff + ri]; bestEnd = ri; }
    }

    const init2 = new Float32Array(rSteps);
    for (let ri = 0; ri < rSteps; ri++) {
      const diff = ri - bestEnd;
      init2[ri] = E[ri] + smoothW * diff * diff * 1.4;
    }
    const p2 = solveDP(init2);
    let endR = bestEnd;
    bestCost = 1e9;
    for (let ri = 0; ri < rSteps; ri++) {
      const diff = ri - bestEnd;
      const tot = p2.dp[lastOff + ri] + smoothW * diff * diff * 1.4;
      if (tot < bestCost) { bestCost = tot; endR = ri; }
    }

    const snapped = [];
    let curRi = endR;
    const radii = new Float32Array(numRays);
    for (let k = numRays - 1; k >= 0; k--) {
      radii[k] = minR + curRi;
      curRi = p2.prev[k * rSteps + curRi];
    }
    for (let k = 0; k < numRays; k++) {
      const ang = (k / numRays) * Math.PI * 2;
      snapped.push([
        Math.max(0, Math.min(w, cx + Math.cos(ang) * radii[k])),
        Math.max(0, Math.min(h, cy + Math.sin(ang) * radii[k]))
      ]);
    }

    // Gentle stabilizer keeps true subangular/subrounded facets smooth without turning them into round circles!
    const effStab = Math.max(25, Math.min(72, stabLevel != null ? stabLevel * 0.85 : 55));
    return GeoSeg.stabilizePolygon(snapped, w, h, effStab) || snapped;
  }

  function decodeItemToPolygon(item, tileX, tileY, tileW, tileH, workW, workH, minAreaPx, feat, excl, stabLevel) {
    if (!item || !Array.isArray(item.box_2d) || item.box_2d.length < 4) return null;

    const lbl = String(item.label || '').toLowerCase();
    if (/(hammer|palu|tape|meteran|leaf|daun|twig|ranting|grass|rumput|matrix|matriks|soil|tanah|shadow|bayangan|root|akar)/.test(lbl)) {
      return null;
    }

    const [y0n, x0n, y1n, x1n] = item.box_2d;
    const bx0 = Math.max(0, Math.min(workW, tileX + (x0n / 1000) * tileW));
    const by0 = Math.max(0, Math.min(workH, tileY + (y0n / 1000) * tileH));
    const bx1 = Math.max(bx0 + 1, Math.min(workW, tileX + (x1n / 1000) * tileW));
    const by1 = Math.max(by0 + 1, Math.min(workH, tileY + (y1n / 1000) * tileH));

    const bw = bx1 - bx0, bh = by1 - by0;
    if (bw < 3 || bh < 3 || (bw * bh) > workW * workH * 0.30) return null;

    const rawPoly = item.polygon || item.mask_polygon;
    let pts = null;

    if (Array.isArray(rawPoly) && rawPoly.length >= 3) {
      const validPairs = rawPoly.filter((p) => Array.isArray(p) && p.length >= 2 && isFinite(p[0]) && isFinite(p[1]));
      if (validPairs.length >= 3) {
        const errXY = validPairs.reduce((acc, p) => {
          const dx = p[0] < x0n ? x0n - p[0] : (p[0] > x1n ? p[0] - x1n : 0);
          const dy = p[1] < y0n ? y0n - p[1] : (p[1] > y1n ? p[1] - y1n : 0);
          return acc + dx + dy;
        }, 0);
        const errYX = validPairs.reduce((acc, p) => {
          const dy = p[0] < y0n ? y0n - p[0] : (p[0] > y1n ? p[0] - y1n : 0);
          const dx = p[1] < x0n ? x0n - p[1] : (p[1] > x1n ? p[1] - x1n : 0);
          return acc + dx + dy;
        }, 0);

        const swapped = errYX < errXY * 0.65;
        pts = cleanClosedVertices(validPairs.map((p) => {
          const xn = swapped ? p[1] : p[0];
          const yn = swapped ? p[0] : p[1];
          return [
            Math.max(0, Math.min(workW, tileX + (xn / 1000) * tileW)),
            Math.max(0, Math.min(workH, tileY + (yn / 1000) * tileH))
          ];
        }));
      }
    }

    // Fallback initial octadecagon inside box_2d ONLY as seed for edge-snap refinement
    if (!pts || pts.length < 3 || polyArea(pts) < minAreaPx * 0.4) {
      const rx = bw * 0.45, ry = bh * 0.45;
      const cx = bx0 + bw * 0.5, cy = by0 + bh * 0.5;
      pts = [];
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        pts.push([
          Math.max(0, Math.min(workW, cx + Math.cos(a) * rx)),
          Math.max(0, Math.min(workH, cy + Math.sin(a) * ry))
        ]);
      }
    }

    // Snap AI semantic rock outline tightly to real subangular/subrounded rock boundary!
    const refined = refineAiPolygonToRockEdge(pts, feat, excl, workW, workH, stabLevel);
    const area = polyArea(refined);
    if (area < minAreaPx || area > workW * workH * 0.25) return null;

    let touchEdge = false;
    for (const p of refined) {
      if (p[0] <= 1.5 || p[0] >= workW - 1.5 || p[1] <= 1.5 || p[1] >= workH - 1.5) { touchEdge = true; break; }
    }
    return { polygon: refined, area, touchEdge };
  }

  /**
   * Run Semantic AI Vision Rock Fragment Segmentation + True Rock-Edge Refinement!
   */
  GeoAI.segmentWindow = async function (sourceCanvas, win, params, onStatus) {
    const apiKey = GeoAI.getSavedKey();
    if (!apiKey) {
      throw new Error('Masukkan Gemini API Key terlebih dahulu (gratis di aistudio.google.com/apikey).');
    }

    const workW = win.workW;
    const workH = win.workH;
    const sizeM = win.sizeM || 1;
    const minDiamMm = params.minDiamMm != null ? params.minDiamMm : 2.0;
    const mmPerPx = win.mmPerPx || ((sizeM * 1000) / Math.max(workW, workH));
    const minAreaPx = Math.max(8, Math.PI * Math.pow((minDiamMm / mmPerPx) / 2, 2));
    const stabLevel = params.stabilizer != null ? params.stabilizer : 68;
    const highDetail = !!params.aiHighDetail;
    const feat = win.features;
    const excl = feat ? GeoSeg.buildExcludeMask(feat, params, win.manualExclude) : null;

    const allDecoded = [];

    if (onStatus) onStatus('Gemini 3.5 Flash menganalisis objek fragmen 1×1 m...');
    const fullB64 = canvasToJpegBase64(sourceCanvas, 1024, 0.90);
    const fullText = await callGeminiWithFallback(apiKey, fullB64, buildPrompt(sizeM, minDiamMm, false), RESPONSE_SCHEMA);
    const fullItems = parseFragmentsJson(fullText);
    for (const item of fullItems) {
      const dec = decodeItemToPolygon(item, 0, 0, workW, workH, workW, workH, minAreaPx, feat, excl, stabLevel);
      if (dec) allDecoded.push(dec);
    }

    if (highDetail) {
      const halfW = Math.round(workW * 0.55);
      const halfH = Math.round(workH * 0.55);
      const tiles = [
        { x: 0, y: 0, w: halfW, h: halfH, name: 'Kuadran 1/4' },
        { x: workW - halfW, y: 0, w: halfW, h: halfH, name: 'Kuadran 2/4' },
        { x: 0, y: workH - halfH, w: halfW, h: halfH, name: 'Kuadran 3/4' },
        { x: workW - halfW, y: workH - halfH, w: halfW, h: halfH, name: 'Kuadran 4/4' }
      ];
      const tc = document.createElement('canvas');
      for (let t = 0; t < tiles.length; t++) {
        const tl = tiles[t];
        if (onStatus) onStatus(`Gemini 3.5 detail tinggi (${tl.name})...`);
        tc.width = tl.w; tc.height = tl.h;
        tc.getContext('2d').drawImage(sourceCanvas, tl.x, tl.y, tl.w, tl.h, 0, 0, tl.w, tl.h);
        const tileB64 = canvasToJpegBase64(tc, 896, 0.90);
        const tileText = await callGeminiWithFallback(apiKey, tileB64, buildPrompt(sizeM, minDiamMm, true), RESPONSE_SCHEMA);
        const tileItems = parseFragmentsJson(tileText);
        for (const item of tileItems) {
          const dec = decodeItemToPolygon(item, tl.x, tl.y, tl.w, tl.h, workW, workH, minAreaPx, feat, excl, stabLevel);
          if (dec) allDecoded.push(dec);
        }
      }
    }

    // Sort larger rocks first, reject duplicate/sliver overlaps cleanly!
    allDecoded.sort((a, b) => b.area - a.area);
    const fragments = [];
    let nextId = 1;
    for (const dec of allDecoded) {
      let cx = 0, cy = 0;
      for (const p of dec.polygon) { cx += p[0]; cy += p[1]; }
      cx /= dec.polygon.length; cy /= dec.polygon.length;

      const origArea = dec.area;
      const clipped = GeoSeg.clipNewFragmentAgainstLocked(dec.polygon, fragments, workW, workH, cx, cy, Math.min(60, stabLevel));
      if (!clipped || clipped.length < 3) continue;

      // Anti-Sliver Check: if > 38% of this detection was inside a bigger already-locked rock,
      // OR the clipped remnant became a thin crescent sliver -> discard duplicate!
      const remArea = polyArea(clipped);
      if (remArea < minAreaPx) continue;
      if (remArea < origArea * 0.62) continue;

      // Reject ultra-thin crescent slivers (perimeter^2 / (4*pi*area) > 3.2)
      let perim = 0;
      for (let i = 0; i < clipped.length; i++) {
        const a = clipped[i], b = clipped[(i + 1) % clipped.length];
        perim += Math.hypot(b[0] - a[0], b[1] - a[1]);
      }
      const circularity = (4 * Math.PI * remArea) / Math.max(1, perim * perim);
      if (circularity < 0.24 && remArea < origArea * 0.92) continue;

      fragments.push({
        id: 'ai_' + (nextId++),
        polygon: clipped,
        touchEdge: dec.touchEdge,
        source: 'ai'
      });
    }

    return fragments;
  };

  /**
   * AI Perspective / Out-of-Plane Depth Foreshortening Estimator:
   * Strictly measures ONLY the 3D out-of-plane angle between the scale object and the camera lens plane
   * (NOT the 2D diagonal roll/rotation of the object inside the photo!).
   */
  GeoAI.estimateScaleTilt = async function (photo, scaleLine) {
    const apiKey = GeoAI.getSavedKey();
    if (!apiKey) {
      throw new Error('Masukkan Gemini API Key dulu untuk koreksi skala otomatis, atau atur slider manual.');
    }

    const img = photo.img;
    const maxDim = 1024;
    const s = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(64, Math.round(img.naturalWidth * s));
    c.height = Math.max(64, Math.round(img.naturalHeight * s));
    const cctx = c.getContext('2d');
    cctx.drawImage(img, 0, 0, c.width, c.height);

    // Draw the user's bright cyan scale line clearly so AI sees which scale object is being calibrated!
    if (scaleLine) {
      cctx.strokeStyle = '#00F0FF';
      cctx.lineWidth = 4;
      cctx.beginPath();
      cctx.moveTo(scaleLine.x1 * s, scaleLine.y1 * s);
      cctx.lineTo(scaleLine.x2 * s, scaleLine.y2 * s);
      cctx.stroke();
    }

    const b64 = c.toDataURL('image/jpeg', 0.88).split(',')[1];
    const prompt = [
      `You are a photogrammetry & field geology expert.`,
      `A bright CYAN line marks a reference scale object (such as a geological hammer or measuring tape of true length ${scaleLine ? scaleLine.cm : 30} cm) on this rock outcrop photo.`,
      ``,
      `CRITICAL GEOMETRY RULE — DO NOT CONFUSE 2D ROTATION WITH 3D FORESHORTENING:`,
      `1. "in_plane_2d_deg" (0..90): How tilted/diagonal the cyan line looks inside the 2D image frame (e.g., a hammer resting diagonally at 40° on a flat outcrop wall). This 2D rotation DOES NOT cause foreshortening and MUST NEVER be added to depth_tilt_deg!`,
      `2. "depth_tilt_deg" (integer 0..55): ONLY the 3D OUT-OF-PLANE inclination angle between the scale object's 3D axis and the camera's flat sensor plane (how strongly one end of the hammer/tape points TOWARD or AWAY FROM the camera lens along the Z-depth axis).`,
      ``,
      `GUIDELINES FOR "depth_tilt_deg":`,
      `- 0 degrees: Even if the hammer/tape lies diagonally (slanted 30° or 45°) in the 2D photo, if the camera is facing the outcrop wall squarely so BOTH ends of the hammer/tape are at roughly the SAME distance from the camera lens (parallel to the lens plane, no visible perspective compression/tapering), then depth_tilt_deg MUST BE 0 (or 0-5).`,
      `- 10-20 degrees: Mild oblique camera shooting angle or gentle slope where one end of the hammer/tape is noticeably slightly farther from the camera lens than the other.`,
      `- 25-40 degrees: Strong oblique camera angle (shooting steeply from above/below/side) where perspective foreshortening clearly makes the object look stubby/compressed and the near end looks visibly wider/larger than the far end.`,
      `- 45-55 degrees: Extreme depth inclination pointing sharply toward/away from the camera.`,
      `Be conservative: do NOT overestimate depth_tilt_deg when the object is merely rotated diagonally in 2D!`
    ].join('\n');

    const tiltSchema = {
      type: 'OBJECT',
      properties: {
        in_plane_2d_deg: { type: 'INTEGER' },
        depth_tilt_deg: { type: 'INTEGER' },
        reason: { type: 'STRING' }
      },
      required: ['in_plane_2d_deg', 'depth_tilt_deg', 'reason']
    };

    const rawText = await callGeminiWithFallback(apiKey, b64, prompt, tiltSchema);
    let parsed = null;
    try {
      let t = rawText.trim();
      const fm = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
      if (fm) t = fm[1].trim();
      parsed = JSON.parse(t);
    } catch (_) {
      throw new Error('Gagal membaca koreksi kemiringan skala.');
    }

    let tiltDeg = Math.max(0, Math.min(55, Math.round(Number(parsed.depth_tilt_deg) || 0)));
    // Deadzone: tiny <= 4 deg perspective noise is effectively parallel to camera lens -> snap to 0°!
    if (tiltDeg <= 4) tiltDeg = 0;
    return {
      tiltDeg,
      reason: parsed.reason || `Sudut perspektif terhadap lensa kamera: ${tiltDeg}°.`
    };
  };

  global.GeoAI = GeoAI;
})(window);
