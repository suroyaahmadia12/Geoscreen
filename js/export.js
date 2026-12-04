/* ============================================================================
   GeoScreen — Export Engine (js/export.js)
   - High-res Original Photo + Smooth Vector Outlines (PNG & SVG)
   - Pure-JS ZIP Bundler (Zero Dependencies, Offline Compatible)
   - Multi-Sheet Excel (.xlsx) & CSV Exporter with STA Averages
   ============================================================================ */

(function (global) {
  'use strict';

  const GeoExport = {};

  /* ==================== 1. PURE-JS ZIP CREATOR ==================== */
  const crcTable = (function () {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) {
        c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let crc = 0xFFFFFFFF;
    for (let i = 0; i < bytes.length; i++) {
      crc = crcTable[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
    }
    return (crc ^ 0xFFFFFFFF) >>> 0;
  }

  function strToUint8(str) {
    return new TextEncoder().encode(str);
  }

  /**
   * Build a standard uncompressed (STORE) ZIP Uint8Array from [{ name, data: Uint8Array }]
   */
  GeoExport.createZip = function (files) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    const now = new Date();
    const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)) & 0xFFFF;
    const dosDate = ((((now.getFullYear() - 1980) & 0x7F) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xFFFF;

    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const nameBytes = strToUint8(f.name);
      const data = f.data instanceof Uint8Array ? f.data : strToUint8(String(f.data));
      const crc = crc32(data);
      const size = data.length;

      // Local File Header (30 bytes + name)
      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);          // version needed
      lv.setUint16(6, 0x0800, true);      // UTF-8 flag
      lv.setUint16(8, 0, true);           // method: STORE
      lv.setUint16(10, dosTime, true);
      lv.setUint16(12, dosDate, true);
      lv.setUint32(14, crc, true);
      lv.setUint32(18, size, true);
      lv.setUint32(22, size, true);
      lv.setUint16(26, nameBytes.length, true);
      lv.setUint16(28, 0, true);
      lh.set(nameBytes, 30);

      localParts.push(lh, data);

      // Central Directory Header (46 bytes + name)
      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, dosTime, true);
      cv.setUint16(14, dosDate, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint16(30, 0, true);
      cv.setUint16(32, 0, true);
      cv.setUint16(34, 0, true);
      cv.setUint16(36, 0, true);
      cv.setUint32(38, 0, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);

      centralParts.push(ch);
      offset += lh.length + size;
    }

    let centralSize = 0;
    for (let i = 0; i < centralParts.length; i++) centralSize += centralParts[i].length;

    // End of Central Directory (22 bytes)
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(4, 0, true);
    ev.setUint16(6, 0, true);
    ev.setUint16(8, files.length, true);
    ev.setUint16(10, files.length, true);
    ev.setUint32(12, centralSize, true);
    ev.setUint32(16, offset, true);
    ev.setUint16(20, 0, true);

    const totalLen = offset + centralSize + 22;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (let i = 0; i < localParts.length; i++) {
      out.set(localParts[i], pos);
      pos += localParts[i].length;
    }
    for (let i = 0; i < centralParts.length; i++) {
      out.set(centralParts[i], pos);
      pos += centralParts[i].length;
    }
    out.set(eocd, pos);
    return out;
  };

  /* ==================== 2. STA AGGREGATION ==================== */
  GeoExport.computeSTASummary = function (rows) {
    const groups = new Map();
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const key = (r.staName || 'Tanpa STA').trim();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(r);
    }

    const summary = [];
    for (const [staName, items] of groups.entries()) {
      const doneItems = items.filter((it) => it.processed);
      if (doneItems.length === 0) continue;

      const vals = doneItems.map((it) => it.fragPct);
      const n = vals.length;
      const meanFrag = vals.reduce((a, b) => a + b, 0) / n;
      const meanMat = 100.0 - meanFrag;
      const minFrag = Math.min(...vals);
      const maxFrag = Math.max(...vals);
      let stdFrag = 0;
      if (n > 1) {
        const variance = vals.reduce((s, v) => s + (v - meanFrag) * (v - meanFrag), 0) / (n - 1);
        stdFrag = Math.sqrt(variance);
      }
      const totalCount = doneItems.reduce((s, it) => s + (it.count || 0), 0);

      summary.push({
        staName,
        windowCount: n,
        meanFrag,
        meanMat,
        minFrag,
        maxFrag,
        stdFrag,
        totalCount
      });
    }
    return summary;
  };

  /* ==================== 3. HIGH-RES DELINEATED PHOTO RENDERER ==================== */
  /**
   * Renders the FULL UNCROP original outcrop photo with:
   * - The window screening boundary box in the SAME color as that photo/window's delineation line
   * - Smooth vector fragment outlines clipped neatly inside the window screening box
   * (Optionally supports cropped mode if style.exportFullPhoto === false)
   */
  GeoExport.renderDelineatedCanvas = function (photo, win, style) {
    const img = photo.img;
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    const fullMode = style.exportFullPhoto !== false;
    const color = win.lineColor || style.lineColor || '#FFE600';
    const winLineW = win.lineWidth || style.lineWidth || 3;

    const cropX = Math.max(0, Math.round(win.x));
    const cropY = Math.max(0, Math.round(win.y));
    const cropW = Math.max(1, Math.min(natW - cropX, Math.round(win.w)));
    const cropH = Math.max(1, Math.min(natH - cropY, Math.round(win.h)));

    const maxExport = fullMode ? 2800 : 2400;
    const srcW = fullMode ? natW : cropW;
    const srcH = fullMode ? natH : cropH;
    const scaleOut = Math.min(1, maxExport / Math.max(srcW, srcH));
    const outW = Math.max(1, Math.round(srcW * scaleOut));
    const outH = Math.max(1, Math.round(srcH * scaleOut));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');

    // 1. Draw original untouched photo (full uncropped by default)
    if (fullMode) {
      ctx.drawImage(img, 0, 0, natW, natH, 0, 0, outW, outH);
    } else {
      ctx.drawImage(img, cropX, cropY, cropW, cropH, 0, 0, outW, outH);
    }

    // Window rect in output canvas coordinates
    const wx = fullMode ? cropX * scaleOut : 0;
    const wy = fullMode ? cropY * scaleOut : 0;
    const ww = cropW * scaleOut;
    const wh = cropH * scaleOut;

    // 2. Draw smooth fragment outlines clipped neatly inside the window screening area
    const baseWidth = Math.max(1.4, winLineW * (Math.max(ww, wh) / 900));
    const fragments = win.fragments || [];
    if (fragments.length > 0 && win.workW && win.workH) {
      const sx = ww / win.workW;
      const sy = wh / win.workH;

      const fillAlpha = (style.fillOpacity || 0) / 100;

      ctx.save();
      ctx.beginPath();
      ctx.rect(wx, wy, ww, wh);
      ctx.clip();

      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.lineWidth = baseWidth;
      if (fillAlpha > 0) ctx.fillStyle = hexToRgba(color, fillAlpha);

      for (let i = 0; i < fragments.length; i++) {
        const pts = fragments[i].polygon;
        if (!pts || pts.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(wx + pts[0][0] * sx, wy + pts[0][1] * sy);
        for (let k = 1; k < pts.length; k++) {
          ctx.lineTo(wx + pts[k][0] * sx, wy + pts[k][1] * sy);
        }
        ctx.closePath();
        if (fillAlpha > 0) ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Draw the Window Screening boundary box with the EXACT same color and thickness as the delineation lines!
    if (fullMode) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = baseWidth;
      ctx.lineJoin = 'miter';
      ctx.strokeRect(wx, wy, ww, wh);
      ctx.restore();
    }

    // 4. Optional clean info badge
    if (style.showBadge && win.stats) {
      const pad = Math.round(outW * 0.016);
      const fontSize = Math.max(14, Math.round(outW * 0.018));
      ctx.save();
      ctx.font = `700 ${fontSize}px "Segoe UI", Arial, sans-serif`;
      const line1 = `${photo.staName} — ${win.label}  (${win.sizeM || 1}×${win.sizeM || 1} m)`;
      const line2 = `Fragmen: ${win.stats.fragPct.toFixed(2)}%   |   Matriks: ${win.stats.matrixPct.toFixed(2)}%   |   n = ${win.stats.count}`;

      const w1 = ctx.measureText(line1).width;
      const w2 = ctx.measureText(line2).width;
      const boxW = Math.max(w1, w2) + pad * 2.2;
      const boxH = fontSize * 2.75 + pad * 1.4;
      const bx = pad;
      const by = outH - boxH - pad;

      ctx.fillStyle = 'rgba(10, 14, 19, 0.82)';
      roundRect(ctx, bx, by, boxW, boxH, Math.max(6, Math.round(fontSize * 0.4)));
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1.5, outW * 0.002);
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.fillText(line1, bx + pad * 1.1, by + fontSize * 1.25 + pad * 0.35);
      ctx.fillStyle = color;
      ctx.fillText(line2, bx + pad * 1.1, by + fontSize * 2.45 + pad * 0.45);
      ctx.restore();
    }

    return canvas;
  };

  /**
   * Build an SVG string with embedded FULL uncropped original photo + window boundary box
   * + crisp vector <path> outlines clipped to the window area.
   */
  GeoExport.buildSVG = function (photo, win, style) {
    const img = photo.img;
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    const fullMode = style.exportFullPhoto !== false;
    const color = win.lineColor || style.lineColor || '#FFE600';
    const winLineW = win.lineWidth || style.lineWidth || 3;

    const cropX = Math.max(0, Math.round(win.x));
    const cropY = Math.max(0, Math.round(win.y));
    const cropW = Math.max(1, Math.min(natW - cropX, Math.round(win.w)));
    const cropH = Math.max(1, Math.min(natH - cropY, Math.round(win.h)));

    const maxExport = 2200;
    const srcW = fullMode ? natW : cropW;
    const srcH = fullMode ? natH : cropH;
    const scaleOut = Math.min(1, maxExport / Math.max(srcW, srcH));
    const outW = Math.max(1, Math.round(srcW * scaleOut));
    const outH = Math.max(1, Math.round(srcH * scaleOut));

    const c = document.createElement('canvas');
    c.width = outW;
    c.height = outH;
    if (fullMode) c.getContext('2d').drawImage(img, 0, 0, natW, natH, 0, 0, outW, outH);
    else c.getContext('2d').drawImage(img, cropX, cropY, cropW, cropH, 0, 0, outW, outH);
    const dataUrl = c.toDataURL('image/jpeg', 0.92);

    const wx = fullMode ? cropX * scaleOut : 0;
    const wy = fullMode ? cropY * scaleOut : 0;
    const ww = cropW * scaleOut;
    const wh = cropH * scaleOut;

    const sx = ww / win.workW;
    const sy = wh / win.workH;
    const strokeW = Math.max(1.4, winLineW * (Math.max(ww, wh) / 900)).toFixed(2);
    const frameW = strokeW;
    const fillAttr = (style.fillOpacity || 0) > 0
      ? `fill="${color}" fill-opacity="${((style.fillOpacity || 0) / 100).toFixed(2)}"`
      : 'fill="none"';

    const paths = [];
    const fragments = win.fragments || [];
    for (let i = 0; i < fragments.length; i++) {
      const pts = fragments[i].polygon;
      if (!pts || pts.length < 3) continue;
      let d = `M${(wx + pts[0][0] * sx).toFixed(1)},${(wy + pts[0][1] * sy).toFixed(1)}`;
      for (let k = 1; k < pts.length; k++) {
        d += ` L${(wx + pts[k][0] * sx).toFixed(1)},${(wy + pts[k][1] * sy).toFixed(1)}`;
      }
      d += ' Z';
      paths.push(`<path d="${d}" />`);
    }

    const frameRect = fullMode
      ? `  <rect x="${wx.toFixed(1)}" y="${wy.toFixed(1)}" width="${ww.toFixed(1)}" height="${wh.toFixed(1)}" fill="none" stroke="${color}" stroke-width="${frameW}" />`
      : '';

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${outW}" height="${outH}" viewBox="0 0 ${outW} ${outH}">
  <title>${escapeXml(photo.staName)} - ${escapeXml(win.label)} (Fragmen ${win.stats.fragPct.toFixed(2)}%, Matriks ${win.stats.matrixPct.toFixed(2)}%)</title>
  <defs>
    <clipPath id="winClip"><rect x="${wx.toFixed(1)}" y="${wy.toFixed(1)}" width="${ww.toFixed(1)}" height="${wh.toFixed(1)}" /></clipPath>
  </defs>
  <image href="${dataUrl}" x="0" y="0" width="${outW}" height="${outH}" />
  <g clip-path="url(#winClip)" stroke="${color}" stroke-width="${strokeW}" stroke-linejoin="round" stroke-linecap="round" ${fillAttr}>
    ${paths.join('\n    ')}
  </g>
${frameRect}
</svg>`;
  };

  /* ==================== 4. EXCEL (.XLSX) & CSV EXPORTERS ==================== */
  function escapeXml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function colLetter(idx) {
    let s = '';
    let n = idx + 1;
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function buildWorksheetXml(headers, rowsData) {
    const lines = [
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>',
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">',
      '<sheetData>'
    ];

    // Header row (style 1 = bold)
    let hRow = '<row r="1">';
    for (let c = 0; c < headers.length; c++) {
      const ref = colLetter(c) + '1';
      hRow += `<c r="${ref}" t="inlineStr" s="1"><is><t>${escapeXml(headers[c])}</t></is></c>`;
    }
    hRow += '</row>';
    lines.push(hRow);

    // Data rows
    for (let r = 0; r < rowsData.length; r++) {
      const rowNum = r + 2;
      let rXml = `<row r="${rowNum}">`;
      const row = rowsData[r];
      for (let c = 0; c < row.length; c++) {
        const ref = colLetter(c) + rowNum;
        const val = row[c];
        if (typeof val === 'number' && isFinite(val)) {
          rXml += `<c r="${ref}"><v>${val}</v></c>`;
        } else {
          rXml += `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(val == null ? '' : val)}</t></is></c>`;
        }
      }
      rXml += '</row>';
      lines.push(rXml);
    }

    lines.push('</sheetData></worksheet>');
    return lines.join('');
  }

  /**
   * Generate a genuine 2-sheet .xlsx workbook (Rata-Rata per STA + Detail per Window)
   */
  GeoExport.buildXLSX = function (detailRows, staSummary) {
    const sheet1Headers = [
      'Nama STA',
      'Jumlah Window',
      'Rata-Rata Fragmen (%)',
      'Rata-Rata Matriks (%)',
      'Min Fragmen (%)',
      'Max Fragmen (%)',
      'Std Dev Fragmen (%)',
      'Total Fragmen Terdeteksi'
    ];
    const sheet1Rows = staSummary.map((s) => [
      s.staName,
      s.windowCount,
      Number(s.meanFrag.toFixed(2)),
      Number(s.meanMat.toFixed(2)),
      Number(s.minFrag.toFixed(2)),
      Number(s.maxFrag.toFixed(2)),
      Number(s.stdFrag.toFixed(2)),
      s.totalCount
    ]);

    const sheet2Headers = [
      'Nama STA',
      'ID Window',
      'Nama File',
      'Ukuran Window (m)',
      'Skala (mm/px)',
      'Batas Wentworth (mm)',
      'Jumlah Fragmen',
      'Fragmen Terpotong Tepi',
      'Persentase Fragmen (%)',
      'Persentase Matriks (%)'
    ];
    const sheet2Rows = detailRows
      .filter((r) => r.processed)
      .map((r) => [
        r.staName,
        r.winLabel,
        r.fileName,
        `${r.sizeM}x${r.sizeM}`,
        Number(r.mmPerPx.toFixed(3)),
        Number(r.minDiamMm.toFixed(1)),
        r.count,
        r.edgeCount,
        Number(r.fragPct.toFixed(2)),
        Number(r.matrixPct.toFixed(2))
      ]);

    const files = [
      {
        name: '[Content_Types].xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`
      },
      {
        name: '_rels/.rels',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`
      },
      {
        name: 'xl/workbook.xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Rata-Rata per STA" sheetId="1" r:id="rId1"/>
    <sheet name="Detail per Window" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`
      },
      {
        name: 'xl/styles.xml',
        data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF111827"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFFEF3C7"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>`
      },
      {
        name: 'xl/worksheets/sheet1.xml',
        data: buildWorksheetXml(sheet1Headers, sheet1Rows)
      },
      {
        name: 'xl/worksheets/sheet2.xml',
        data: buildWorksheetXml(sheet2Headers, sheet2Rows)
      }
    ];

    return GeoExport.createZip(files);
  };

  /**
   * Build UTF-8 BOM CSV combining Detail per Window + Rata-Rata per STA
   */
  GeoExport.buildCSV = function (detailRows, staSummary) {
    const csvCell = (v) => {
      const s = String(v == null ? '' : v);
      return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };

    const lines = [];
    lines.push('=== REKAP RATA-RATA PER STA ===');
    lines.push([
      'Nama STA',
      'Jumlah Window',
      'Rata-Rata Fragmen (%)',
      'Rata-Rata Matriks (%)',
      'Min Fragmen (%)',
      'Max Fragmen (%)',
      'Std Dev Fragmen (%)',
      'Total Fragmen'
    ].map(csvCell).join(','));

    for (const s of staSummary) {
      lines.push([
        s.staName,
        s.windowCount,
        s.meanFrag.toFixed(2),
        s.meanMat.toFixed(2),
        s.minFrag.toFixed(2),
        s.maxFrag.toFixed(2),
        s.stdFrag.toFixed(2),
        s.totalCount
      ].map(csvCell).join(','));
    }

    lines.push('');
    lines.push('=== DETAIL PER WINDOW SCREENING ===');
    lines.push([
      'Nama STA',
      'ID Window',
      'Nama File',
      'Ukuran Window (m)',
      'Skala (mm/px)',
      'Batas Wentworth (mm)',
      'Jumlah Fragmen',
      'Fragmen Terpotong Tepi',
      'Persentase Fragmen (%)',
      'Persentase Matriks (%)'
    ].map(csvCell).join(','));

    for (const r of detailRows) {
      if (!r.processed) continue;
      lines.push([
        r.staName,
        r.winLabel,
        r.fileName,
        `${r.sizeM}x${r.sizeM}`,
        r.mmPerPx.toFixed(3),
        r.minDiamMm.toFixed(1),
        r.count,
        r.edgeCount,
        r.fragPct.toFixed(2),
        r.matrixPct.toFixed(2)
      ].map(csvCell).join(','));
    }

    return '\uFEFF' + lines.join('\r\n');
  };

  /* ==================== 5. IMAGEJ-COMPATIBLE 8-BIT BINARY MASK TIFF (.tif) ==================== */
  /**
   * Builds a genuine uncompressed 8-bit grayscale Baseline TIFF (.tif) matching ImageJ format:
   * - Exact window screening crop area (win.w x win.h)
   * - 0 = matrix (black), 255 = delineated rock fragment (white)
   * - PhotometricInterpretation = 1 (BlackIsZero), BitsPerSample = 8, SamplesPerPixel = 1
   */
  GeoExport.buildWindowMaskTIFF = function (photo, win) {
    const natW = photo.img.naturalWidth;
    const natH = photo.img.naturalHeight;
    const cropX = Math.max(0, Math.round(win.x));
    const cropY = Math.max(0, Math.round(win.y));
    const outW = Math.max(1, Math.min(natW - cropX, Math.round(win.w)));
    const outH = Math.max(1, Math.min(natH - cropY, Math.round(win.h)));

    // Rasterize filled delineated polygons cleanly at full window resolution
    const c = document.createElement('canvas');
    c.width = outW;
    c.height = outH;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, outW, outH);
    ctx.fillStyle = '#FFFFFF';

    const frags = win.fragments || [];
    if (frags.length > 0 && win.workW && win.workH) {
      const sx = outW / win.workW;
      const sy = outH / win.workH;
      for (let i = 0; i < frags.length; i++) {
        const pts = frags[i].polygon;
        if (!pts || pts.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0][0] * sx, pts[0][1] * sy);
        for (let k = 1; k < pts.length; k++) {
          ctx.lineTo(pts[k][0] * sx, pts[k][1] * sy);
        }
        ctx.closePath();
        ctx.fill();
      }
    }

    const rgba = ctx.getImageData(0, 0, outW, outH).data;
    const pixelCount = outW * outH;
    const numEntries = 10;
    const ifdOffset = 8;
    const pixelOffset = 8 + 2 + numEntries * 12 + 4 + 2; // 136 (4-byte aligned)

    const buf = new ArrayBuffer(pixelOffset + pixelCount);
    const view = new DataView(buf);
    const bytes = new Uint8Array(buf);

    // TIFF Header (Little-Endian "II", magic 42, IFD offset 8)
    view.setUint8(0, 0x49);
    view.setUint8(1, 0x49);
    view.setUint16(2, 42, true);
    view.setUint32(4, ifdOffset, true);

    // IFD Directory (tags strictly sorted ascending per TIFF 6.0 spec)
    let pos = ifdOffset;
    view.setUint16(pos, numEntries, true);
    pos += 2;

    const writeTag = (tag, type, count, val) => {
      view.setUint16(pos, tag, true);
      view.setUint16(pos + 2, type, true);
      view.setUint32(pos + 4, count, true);
      if (type === 3) {
        view.setUint16(pos + 8, val, true);
        view.setUint16(pos + 10, 0, true);
      } else {
        view.setUint32(pos + 8, val, true);
      }
      pos += 12;
    };

    writeTag(254, 4, 1, 0);            // NewSubfileType = 0
    writeTag(256, 4, 1, outW);         // ImageWidth
    writeTag(257, 4, 1, outH);         // ImageLength
    writeTag(258, 3, 1, 8);            // BitsPerSample = 8
    writeTag(259, 3, 1, 1);            // Compression = 1 (None)
    writeTag(262, 3, 1, 1);            // PhotometricInterpretation = 1 (BlackIsZero)
    writeTag(273, 4, 1, pixelOffset);  // StripOffsets
    writeTag(277, 3, 1, 1);            // SamplesPerPixel = 1
    writeTag(278, 4, 1, outH);         // RowsPerStrip = outH
    writeTag(279, 4, 1, pixelCount);   // StripByteCounts = W * H
    view.setUint32(pos, 0, true);      // Next IFD = 0

    // Write binary 0 / 255 pixels
    for (let i = 0; i < pixelCount; i++) {
      bytes[pixelOffset + i] = rgba[i * 4 + 3] > 127 ? 255 : 0;
    }

    return bytes;
  };

  /* ==================== HELPERS ==================== */
  GeoExport.canvasToUint8Png = function (canvas) {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result));
        reader.readAsArrayBuffer(blob);
      }, 'image/png');
    });
  };

  GeoExport.canvasToUint8Jpg = function (canvas, quality) {
    return new Promise((resolve) => {
      canvas.toBlob((blob) => {
        const reader = new FileReader();
        reader.onload = () => resolve(new Uint8Array(reader.result));
        reader.readAsArrayBuffer(blob);
      }, 'image/jpeg', quality != null ? quality : 0.94);
    });
  };

  function getSavePickerTypes(filename) {
    const ext = (filename || '').toLowerCase().split('.').pop();
    const map = {
      png: { description: 'PNG Image', accept: { 'image/png': ['.png'] } },
      jpg: { description: 'JPEG Image', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } },
      jpeg: { description: 'JPEG Image', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } },
      svg: { description: 'SVG Vector Image', accept: { 'image/svg+xml': ['.svg'] } },
      tif: { description: 'TIFF Image (ImageJ)', accept: { 'image/tiff': ['.tif', '.tiff'] } },
      tiff: { description: 'TIFF Image (ImageJ)', accept: { 'image/tiff': ['.tif', '.tiff'] } },
      xlsx: { description: 'Excel Workbook', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] } },
      csv: { description: 'CSV File', accept: { 'text/csv': ['.csv'] } },
      zip: { description: 'ZIP Archive', accept: { 'application/zip': ['.zip'] } }
    };
    return map[ext] ? [map[ext]] : undefined;
  }

  /**
   * Open the native OS "Save As" File Explorer dialog immediately on user click
   * (supported in Chrome/Edge on localhost/HTTPS). Avoids Edge's "What do you want to do" bar
   * and eliminates .crdownload temporary files completely!
   */
  GeoExport.pickSaveHandle = async function (filename) {
    if (typeof window.showSaveFilePicker !== 'function') {
      return { supported: false, handle: null, cancelled: false };
    }
    try {
      const opts = { suggestedName: filename };
      const types = getSavePickerTypes(filename);
      if (types) opts.types = types;
      const handle = await window.showSaveFilePicker(opts);
      return { supported: true, handle, cancelled: false };
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { supported: true, handle: null, cancelled: true };
      }
      // SecurityError or unsupported context -> fall back cleanly to <a download>
      return { supported: false, handle: null, cancelled: false };
    }
  };

  GeoExport.triggerDownload = async function (blob, filename, preHandle) {
    let handle = preHandle || null;
    if (!handle && typeof window.showSaveFilePicker === 'function') {
      const pick = await GeoExport.pickSaveHandle(filename);
      if (pick.cancelled) return { saved: false, cancelled: true, name: filename };
      handle = pick.handle;
    }

    if (handle && typeof handle.createWritable === 'function') {
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return { saved: true, cancelled: false, method: 'picker', name: handle.name || filename };
    }

    // Fallback for browsers without File System Access API (Firefox / file://)
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      if (a.parentNode) a.parentNode.removeChild(a);
    }, 1000);
    setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 180000);
    return { saved: true, cancelled: false, method: 'download', name: filename };
  };

  function hexToRgba(hex, alpha) {
    const clean = hex.replace('#', '');
    const bigint = parseInt(clean.length === 3
      ? clean.split('').map((c) => c + c).join('')
      : clean, 16);
    const r = (bigint >> 16) & 255;
    const g = (bigint >> 8) & 255;
    const b = bigint & 255;
    return `rgba(${r},${g},${b},${alpha})`;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  global.GeoExport = GeoExport;
})(window);
