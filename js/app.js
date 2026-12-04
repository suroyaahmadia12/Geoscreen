/* ============================================================================
   GeoScreen v2 — Main Application Controller (js/app.js)
   - Per-Window Independent Line Color (preserved across batch!)
   - Full Uncropped Export with Matching-Color Window Frame Box
   - Object-Centric Independent Fragment Polygons (Touching Clasts Stay Separate!)
   - Stabilized Freehand Outline Pen (Line-Only, No Color Blocking!)
   - Live Real-Scale Circular Cursor Indicators for Pen, Eraser & Exclude Brush
   - 4-Class Object-Level Few-Shot Trainer (Fragmen / Matriks / Daun-Ranting / Alat)
   - Polar Active Contour Boundary-Snapping Magic Klik Batu
   ============================================================================ */

(function () {
  'use strict';

  /* ==================== GLOBAL STATE ==================== */
  const state = {
    step: 'setup',           // 'setup' | 'delineate' | 'results'
    photos: [],              // [{ id, fileName, staName, img, thumbUrl, scaleLine, pxPerM, windows: [] }]
    activePhotoId: null,
    activeWindowId: null,

    // Tools
    setupTool: 'scale',      // 'scale' | 'window' | 'pan'
    delTool: 'pan',          // 'pan' | 'magic' | 'samBox' | 'penOutline' | 'brushErase' | 'deleteClast' | 'brushExclude' | 'sample...'
    showOutline: true,

    // Live Interactive SAM Draft (Multi-Point +/- and Box Prompt!)
    samDraft: null,          // { winId, posPoints: [], negPoints: [], box: null, history: [], polygon, touchEdge, iou }
    samClickMode: 'pos',     // 'pos' (+Tambah) | 'neg' (-Buang, touch/stylus friendly!)
    samBoxDrag: null,        // { x0, y0, x1, y1 } while dragging SAM Kotak

    // Viewport transform
    zoom: 1,
    panX: 0,
    panY: 0,
    spaceDown: false,

    // Live cursor tracker for circular brush/pen indicator
    cursorScreen: { x: 0, y: 0, inside: false },

    // Interaction tracking
    dragging: false,
    dragMode: null,
    dragStartScreen: null,
    dragStartImg: null,
    dragWinOrig: null,
    resizeCorner: null,
    activeStrokePts: [],     // used by penOutline, editShape & brushErase
    lastBrushPt: null,
    copiedWindow: null,      // clipboard for Ctrl+C / Ctrl+V window in Tab 1
    pendingSetupSnap: null,  // deferred Tab 1 undo snapshot for drag/resize/scale

    // Segmentation parameters
    params: {
      mode: 'yolo',          // 'yolo' | 'sam'
      yoloHighDetail: true,
      yoloTightness: 74,     // 15..95 (default 74 -> tight crisp rock boundary, zero halo!)
      samScalePref: 'auto',  // 'auto' | 'small' | 'medium' | 'large'
      samHighDetail: false,
      sensitivity: 50,
      minDiamMm: 2.0,        // Wentworth > 2 mm
      stabilizer: 68,        // Smooth geological stabilizer 0..100
      penStabilizer: 30,     // Real-time WYSIWYG pen stabilizer 0..85 (0 = raw 1:1!)
      keepExisting: true,    // Protect existing delineations when re-running!
      brushSize: 18
    },

    // Full-size export preview modal state
    previewItems: [],
    previewIdx: 0,

    // 4-Class Few-Shot Object Samples & Model
    fewShotSourceWinId: null,
    fewShotSamples: [],      // [{ nx, ny, cls: 1(Frag)|0(Mat)|2(Daun/Ranting)|3(Alat) }]
    fewShotModel: null,

    // Global default style (each window can override lineColor independently!)
    style: {
      lineColor: '#FFE600',
      lineWidth: 3,
      fillOpacity: 0,
      exportFullPhoto: true,
      showBadge: false
    },

    workPreviewCanvas: null,
    workPreviewWinId: null,
    nextId: 1
  };

  /* ==================== DOM REFERENCES ==================== */
  const $ = (id) => document.getElementById(id);

  const el = {
    tabSetup: $('tabSetup'),
    tabDelineate: $('tabDelineate'),
    tabResults: $('tabResults'),
    btnThemeToggle: $('btnThemeToggle'),

    photoCount: $('photoCount'),
    btnClearAll: $('btnClearAll'),
    uploadZone: $('uploadZone'),
    fileInput: $('fileInput'),
    btnEmptyUpload: $('btnEmptyUpload'),
    photoList: $('photoList'),

    canvasWorkspace: $('canvasWorkspace'),
    rightSidebar: $('rightSidebar'),
    resultsView: $('resultsView'),

    toolbarSetup: $('toolbarSetup'),
    toolbarDelineate: $('toolbarDelineate'),
    panelSetup: $('panelSetup'),
    panelDelineate: $('panelDelineate'),

    canvasStage: $('canvasStage'),
    mainCanvas: $('mainCanvas'),
    emptyState: $('emptyState'),
    statusText: $('statusText'),

    // Setup tools
    toolScale: $('toolScale'),
    toolWindow: $('toolWindow'),
    toolPanSetup: $('toolPanSetup'),
    btnAddWindow: $('btnAddWindow'),
    btnDeleteWindowTop: $('btnDeleteWindowTop'),
    btnFullCrop: $('btnFullCrop'),
    btnUndoSetup: $('btnUndoSetup'),
    btnRedoSetup: $('btnRedoSetup'),
    btnAllFullCrop: $('btnAllFullCrop'),
    btnDeleteWindow: $('btnDeleteWindow'),
    btnGoDelineate: $('btnGoDelineate'),
    inputStaName: $('inputStaName'),
    inputScaleCm: $('inputScaleCm'),
    inputWindowM: $('inputWindowM'),
    inputScaleTilt: $('inputScaleTilt'),
    valScaleTilt: $('valScaleTilt'),
    btnEstimateTilt: $('btnEstimateTilt'),
    btnLockBoxAs1m: $('btnLockBoxAs1m'),
    inputGeminiKeyTab1: $('inputGeminiKeyTab1'),
    scaleInfoBox: $('scaleInfoBox'),
    setupWindowList: $('setupWindowList'),
    zoomLabelSetup: $('zoomLabelSetup'),
    btnZoomInSetup: $('btnZoomInSetup'),
    btnZoomOutSetup: $('btnZoomOutSetup'),
    btnZoomFitSetup: $('btnZoomFitSetup'),

    // Delineate tools
    toolPanDel: $('toolPanDel'),
    toolMagic: $('toolMagic'),
    toolPenOutline: $('toolPenOutline'),
    toolEditShape: $('toolEditShape'),
    toolBrushErase: $('toolBrushErase'),
    toolDeleteClast: $('toolDeleteClast'),
    btnUndo: $('btnUndo'),
    btnRedo: $('btnRedo'),
    btnToggleOutline: $('btnToggleOutline'),
    zoomLabelDel: $('zoomLabelDel'),
    btnZoomInDel: $('btnZoomInDel'),
    btnZoomOutDel: $('btnZoomOutDel'),
    btnZoomFitDel: $('btnZoomFitDel'),

    delWinTitle: $('delWinTitle'),
    delScaleBadge: $('delScaleBadge'),
    kpiMinMm: $('kpiMinMm'),
    kpiFragPct: $('kpiFragPct'),
    kpiMatPct: $('kpiMatPct'),
    resWarning: $('resWarning'),

    yoloPanel: $('yoloPanel'),
    paramYoloHighDetail: $('paramYoloHighDetail'),
    paramYoloTightness: $('paramYoloTightness'),
    valYoloTightness: $('valYoloTightness'),
    btnLoadYoloDefault: $('btnLoadYoloDefault'),
    btnLoadYoloFile: $('btnLoadYoloFile'),
    yoloFileInput: $('yoloFileInput'),

    paramSens: $('paramSens'),
    valSens: $('valSens'),
    paramMinMm: $('paramMinMm'),
    valMinMm: $('valMinMm'),
    paramStab: $('paramStab'),
    valStab: $('valStab'),
    paramKeepExisting: $('paramKeepExisting'),
    btnRunOne: $('btnRunOne'),
    btnRunAll: $('btnRunAll'),

    paramPenStab: $('paramPenStab'),
    valPenStab: $('valPenStab'),
    paramBrush: $('paramBrush'),
    valBrush: $('valBrush'),
    btnClearMask: $('btnClearMask'),

    colorSwatches: $('colorSwatches'),
    customLineColor: $('customLineColor'),
    btnApplyColorAll: $('btnApplyColorAll'),
    paramLineWidth: $('paramLineWidth'),
    valLineWidth: $('valLineWidth'),
    paramFillOp: $('paramFillOp'),
    valFillOp: $('valFillOp'),
    paramExportFull: $('paramExportFull'),
    paramShowBadge: $('paramShowBadge'),

    // Results tab
    btnPreviewAll: $('btnPreviewAll'),
    btnExportZip: $('btnExportZip'),
    btnExportXlsx: $('btnExportXlsx'),
    btnExportCsv: $('btnExportCsv'),
    staSummaryCount: $('staSummaryCount'),
    winDetailCount: $('winDetailCount'),
    tableSTASummary: $('tableSTASummary'),
    tableWinDetail: $('tableWinDetail'),
    resultsGallery: $('resultsGallery'),

    // Preview Lightbox Modal
    previewModal: $('previewModal'),
    previewViewport: $('previewViewport'),
    previewTitle: $('previewTitle'),
    previewStats: $('previewStats'),
    previewCounter: $('previewCounter'),
    previewImg: $('previewImg'),
    previewDimInfo: $('previewDimInfo'),
    btnPreviewZoomOut: $('btnPreviewZoomOut'),
    previewZoomLabel: $('previewZoomLabel'),
    btnPreviewZoomIn: $('btnPreviewZoomIn'),
    btnPreviewZoomFit: $('btnPreviewZoomFit'),
    btnPreviewPrev: $('btnPreviewPrev'),
    btnPreviewNext: $('btnPreviewNext'),
    btnPreviewEdit: $('btnPreviewEdit'),
    btnPreviewSave: $('btnPreviewSave'),
    btnPreviewClose: $('btnPreviewClose'),

    // Save Format Modal
    saveModal: $('saveModal'),
    saveModalSub: $('saveModalSub'),
    btnSaveModalClose: $('btnSaveModalClose'),
    btnSaveFmtPng: $('btnSaveFmtPng'),
    btnSaveFmtJpg: $('btnSaveFmtJpg'),
    btnSaveFmtSvg: $('btnSaveFmtSvg'),
    btnSaveFmtTif: $('btnSaveFmtTif'),

    // Modals
    progressOverlay: $('progressOverlay'),
    progressFill: $('progressFill'),
    progressPct: $('progressPct'),
    dropOverlay: $('dropOverlay'),
    toast: $('toast')
  };

  const ctx = el.mainCanvas.getContext('2d');

  /* ==================== HELPERS ==================== */
  function uid() {
    return 'id_' + (state.nextId++);
  }

  function parseStaName(fileName) {
    const base = fileName.replace(/\.[^/.]+$/, '').trim();
    const m = base.match(/^(STA[\s_-]*\d+[A-Za-z]?)/i);
    if (m) {
      return m[1].replace(/[_-]+/g, ' ').replace(/^(STA)(\d)/i, '$1 $2').toUpperCase().trim();
    }
    return base.replace(/\s*\(\d+\)\s*$/, '').replace(/[_-]W\d+$/i, '').trim() || 'STA 1';
  }

  function getActivePhoto() {
    return state.photos.find((p) => p.id === state.activePhotoId) || null;
  }

  function getActiveWindow() {
    const p = getActivePhoto();
    if (!p) return null;
    return p.windows.find((w) => w.id === state.activeWindowId) || p.windows[0] || null;
  }

  function getWindowColor(win) {
    return (win && win.lineColor) ? win.lineColor : state.style.lineColor;
  }

  function getWindowLineWidth(win) {
    return (win && win.lineWidth) ? win.lineWidth : state.style.lineWidth;
  }

  function getAllWindowsFlat() {
    const out = [];
    for (const p of state.photos) {
      for (const w of p.windows) out.push({ photo: p, win: w });
    }
    return out;
  }

  let toastTimer = null;
  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.toast.classList.remove('show'), 2800);
  }

  function setStatus(msg) {
    el.statusText.textContent = msg;
  }

  function showProgress(_title, _sub, pct) {
    const p = Math.max(0, Math.min(100, Math.round(pct)));
    el.progressFill.style.width = p + '%';
    el.progressPct.textContent = p + '%';
    el.progressOverlay.classList.add('show');
  }

  function hideProgress() {
    el.progressOverlay.classList.remove('show');
  }

  function nextTick() {
    return new Promise((r) => setTimeout(r, 18));
  }

  /* ==================== PHOTO LOADING ==================== */
  async function handleFiles(fileList) {
    const files = Array.from(fileList).filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(f.name));
    if (files.length === 0) {
      showToast('Tidak ada file gambar (JPG/PNG) yang valid.');
      return;
    }

    showProgress('Memuat Foto Singkapan...', `0 / ${files.length}`, 0);

    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      showProgress('Memuat Foto Singkapan...', `${file.name} (${i + 1}/${files.length})`, ((i + 1) / files.length) * 100);
      try {
        const img = await loadImageFile(file);
        const thumbUrl = createThumbnail(img, 120);
        const photo = {
          id: uid(),
          fileName: file.name,
          staName: parseStaName(file.name),
          img,
          thumbUrl,
          scaleLine: null,
          scaleTiltDeg: 0,
          tiltReason: '',
          pxPerM: null,
          windows: []
        };
        state.photos.push(photo);
        if (!state.activePhotoId) state.activePhotoId = photo.id;
      } catch (err) {
        console.error('Gagal memuat', file.name, err);
      }
      await nextTick();
    }

    hideProgress();
    if (state.step === 'results' && state.photos.length > 0) {
      switchStep('setup');
    } else {
      updateUI();
      fitCanvasToStage();
      renderCanvas();
    }
    showToast(`${files.length} foto berhasil dimuat!`);
  }

  function loadImageFile(file) {
    return new Promise((resolve, reject) => {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = (e) => reject(e);
      img.src = url;
    });
  }

  function createThumbnail(img, maxDim) {
    const s = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.naturalWidth * s));
    c.height = Math.max(1, Math.round(img.naturalHeight * s));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.72);
  }

  /* ==================== WINDOW CREATION & CALIBRATION ==================== */
  function createWindowObj(photo, x, y, w, h, sizeM) {
    const idx = photo.windows.length + 1;
    return {
      id: uid(),
      label: `W${idx}`,
      x: Math.max(0, Math.min(photo.img.naturalWidth - 20, x)),
      y: Math.max(0, Math.min(photo.img.naturalHeight - 20, y)),
      w: Math.max(20, Math.min(photo.img.naturalWidth, w)),
      h: Math.max(20, Math.min(photo.img.naturalHeight, h)),
      sizeM: sizeM || Number(el.inputWindowM.value) || 1,
      lineColor: null,       // Per-window color override (null = follow default)
      lineWidth: null,       // Per-window line thickness override (null = follow default)
      processed: false,
      workW: 0,
      workH: 0,
      mmPerPx: 1,
      workRgba: null,
      features: null,
      fragments: [],         // Independent smoothed fragment polygon instances!
      manualExclude: null,
      hasManualExclude: false,
      excludeDirty: false,
      excludeCanvas: null,
      stats: null,
      undoStack: [],
      redoStack: []
    };
  }

  function invalidateWindowProcessing(win) {
    win.processed = false;
    win.workRgba = null;
    win.features = null;
    win.fragments = [];
    win.manualExclude = null;
    win.hasManualExclude = false;
    win.excludeDirty = false;
    win.excludeCanvas = null;
    win.stats = null;
    win.undoStack = [];
    win.redoStack = [];
    if (state.workPreviewWinId === win.id) {
      state.workPreviewCanvas = null;
      state.workPreviewWinId = null;
    }
    if (window.GeoYOLO) window.GeoYOLO.clearCache(win.id);
  }

  function setFullImageAsWindow(photo) {
    const sizeM = Number(el.inputWindowM.value) || 1;
    const w = photo.img.naturalWidth;
    const h = photo.img.naturalHeight;
    // Always form a true 1:1 square matching the shortest side of the photo, centered
    const side = Math.min(w, h);
    const wx = Math.round((w - side) / 2);
    const wy = Math.round((h - side) / 2);
    photo.pxPerM = side / sizeM;
    photo.scaleLine = null;
    const existingColor = photo.windows[0] ? photo.windows[0].lineColor : null;
    const existingWidth = photo.windows[0] ? photo.windows[0].lineWidth : null;
    const win = createWindowObj(photo, wx, wy, side, side, sizeM);
    win.lineColor = existingColor;
    win.lineWidth = existingWidth;
    photo.windows = [win];
    if (photo.id === state.activePhotoId) state.activeWindowId = win.id;
  }

  function applyScaleLine(photo, x1, y1, x2, y2, cm, tiltDegOpt) {
    const distPx = Math.hypot(x2 - x1, y2 - y1);
    if (distPx < 10) return;
    const tiltDeg = tiltDegOpt != null ? tiltDegOpt : (photo.scaleTiltDeg || 0);
    photo.scaleTiltDeg = Math.max(0, Math.min(55, tiltDeg));
    photo.scaleLine = { x1, y1, x2, y2, cm };

    // Trigonometric foreshortening correction: L_apparent = L_true * cos(tilt)
    const cosT = Math.max(0.5, Math.cos((photo.scaleTiltDeg * Math.PI) / 180));
    const rawPxPerM = distPx / (cm / 100);
    photo.pxPerM = rawPxPerM / cosT;

    const sizeM = Number(el.inputWindowM.value) || 1;
    let winPx = Math.round(photo.pxPerM * sizeM);
    const maxDim = Math.min(photo.img.naturalWidth, photo.img.naturalHeight);
    if (winPx > maxDim) {
      winPx = maxDim;
      showToast('Ukuran 1×1 m melebihi sisi terpendek foto — disesuaikan ke batas foto.');
    }

    const midX = (x1 + x2) / 2;
    const midY = (y1 + y2) / 2;
    const wx = Math.max(0, Math.min(photo.img.naturalWidth - winPx, Math.round(midX - winPx / 2)));
    const wy = Math.max(0, Math.min(photo.img.naturalHeight - winPx, Math.round(midY - winPx / 2)));

    if (photo.windows.length === 0) {
      const win = createWindowObj(photo, wx, wy, winPx, winPx, sizeM);
      photo.windows.push(win);
      state.activeWindowId = win.id;
    } else {
      const cur = getActiveWindow();
      if (cur) {
        // Keep window centered around its previous center when adjusting tilt!
        const oldCx = cur.x + cur.w / 2;
        const oldCy = cur.y + cur.h / 2;
        cur.w = winPx;
        cur.h = winPx;
        cur.sizeM = sizeM;
        cur.x = Math.max(0, Math.min(photo.img.naturalWidth - winPx, Math.round(oldCx - winPx / 2)));
        cur.y = Math.max(0, Math.min(photo.img.naturalHeight - winPx, Math.round(oldCy - winPx / 2)));
        invalidateWindowProcessing(cur);
      }
    }

    setSetupTool('window');
    updateUI();
    renderCanvas();
    if (tiltDegOpt == null) {
      showToast(`Skala terkalibrasi (${(1000 / photo.pxPerM).toFixed(2)} mm/px). Geser kotak ${sizeM}×${sizeM} m ke area singkapan!`);
    }
  }

  function addExtraWindow(photo) {
    const sizeM = Number(el.inputWindowM.value) || 1;
    const winPx = photo.pxPerM
      ? Math.min(Math.min(photo.img.naturalWidth, photo.img.naturalHeight), Math.round(photo.pxPerM * sizeM))
      : Math.round(Math.min(photo.img.naturalWidth, photo.img.naturalHeight) * 0.45);

    const offset = photo.windows.length * 45;
    const wx = Math.max(0, Math.min(photo.img.naturalWidth - winPx, Math.round((photo.img.naturalWidth - winPx) / 2) + offset));
    const wy = Math.max(0, Math.min(photo.img.naturalHeight - winPx, Math.round((photo.img.naturalHeight - winPx) / 2) + offset));

    const win = createWindowObj(photo, wx, wy, winPx, winPx, sizeM);
    photo.windows.push(win);
    state.activeWindowId = win.id;
    setSetupTool('window');
    updateUI();
    renderCanvas();
    showToast(`Window ${win.label} ditambahkan pada ${photo.staName}.`);
  }

  /* ==================== SEGMENTATION WORKER LOGIC ==================== */
  function prepareWindowWorkData(photo, win) {
    const cropX = Math.max(0, Math.round(win.x));
    const cropY = Math.max(0, Math.round(win.y));
    const cropW = Math.max(1, Math.min(photo.img.naturalWidth - cropX, Math.round(win.w)));
    const cropH = Math.max(1, Math.min(photo.img.naturalHeight - cropY, Math.round(win.h)));

    // Working resolution up to 960px (fast Guided Filter + Watershed + crisp >2mm Wentworth accuracy)
    const maxWork = 960;
    const scale = Math.min(1, maxWork / Math.max(cropW, cropH));
    const workW = Math.max(64, Math.round(cropW * scale));
    const workH = Math.max(64, Math.round(cropH * scale));

    const off = document.createElement('canvas');
    off.width = workW;
    off.height = workH;
    const octx = off.getContext('2d');
    octx.drawImage(photo.img, cropX, cropY, cropW, cropH, 0, 0, workW, workH);
    const imgData = octx.getImageData(0, 0, workW, workH);

    const sizeMm = (win.sizeM || 1) * 1000.0;
    const mmPerPx = sizeMm / Math.max(workW, workH);

    if (!win.manualExclude || win.manualExclude.length !== workW * workH) {
      win.manualExclude = new Uint8Array(workW * workH);
    }

    win.workW = workW;
    win.workH = workH;
    win.mmPerPx = mmPerPx;
    win.workRgba = imgData.data;
    win.features = GeoSeg.computeFeatures(imgData.data, workW, workH, mmPerPx);

    if (win.id === state.activeWindowId) {
      state.workPreviewCanvas = off;
      state.workPreviewWinId = win.id;
    }
  }

  function ensureWorkPreviewCanvas(photo, win) {
    if (state.workPreviewCanvas && state.workPreviewWinId === win.id) {
      return state.workPreviewCanvas;
    }
    const cropX = Math.max(0, Math.round(win.x));
    const cropY = Math.max(0, Math.round(win.y));
    const cropW = Math.max(1, Math.min(photo.img.naturalWidth - cropX, Math.round(win.w)));
    const cropH = Math.max(1, Math.min(photo.img.naturalHeight - cropY, Math.round(win.h)));
    const maxWork = 960;
    const scale = Math.min(1, maxWork / Math.max(cropW, cropH));
    const w = win.workW || Math.max(64, Math.round(cropW * scale));
    const h = win.workH || Math.max(64, Math.round(cropH * scale));

    const off = document.createElement('canvas');
    off.width = w;
    off.height = h;
    off.getContext('2d').drawImage(photo.img, cropX, cropY, cropW, cropH, 0, 0, w, h);
    state.workPreviewCanvas = off;
    state.workPreviewWinId = win.id;
    return off;
  }

  function finalizeWindowFragments(win) {
    win.stats = GeoSeg.computeStatsFromFragments(win.fragments || [], win.workW, win.workH);
    win.processed = true;
  }

  function mergeFragmentsPreservingLocked(existingFrags, newFrags, w, h, stabLevel) {
    const locked = cloneFragments(existingFrags);
    if (!locked || locked.length === 0) return newFrags;

    const polyArea = (pts) => {
      let a = 0;
      for (let i = 0; i < pts.length; i++) {
        const p1 = pts[i], p2 = pts[(i + 1) % pts.length];
        a += p1[0] * p2[1] - p2[0] * p1[1];
      }
      return Math.abs(a) * 0.5;
    };

    for (let i = 0; i < newFrags.length; i++) {
      const nf = newFrags[i];
      if (!nf || !nf.polygon || nf.polygon.length < 3) continue;
      let cx = 0, cy = 0;
      for (const p of nf.polygon) { cx += p[0]; cy += p[1]; }
      cx /= nf.polygon.length; cy /= nf.polygon.length;

      const origA = polyArea(nf.polygon);
      const clipped = GeoSeg.clipNewFragmentAgainstLocked(nf.polygon, locked, w, h, cx, cy, stabLevel);
      if (!clipped || clipped.length < 3) continue;
      // Reject tiny duplicate slivers that overlapped an already-locked AI/manual fragment
      if (polyArea(clipped) < origA * 0.62) continue;

      locked.push({
        id: uid(),
        polygon: clipped,
        touchEdge: nf.touchEdge,
        source: nf.source
      });
    }
    return locked;
  }

  function buildWindowCropCanvas(photo, win) {
    const off = document.createElement('canvas');
    off.width = win.workW;
    off.height = win.workH;
    const cropX = Math.max(0, Math.round(win.x));
    const cropY = Math.max(0, Math.round(win.y));
    const cropW = Math.max(1, Math.min(photo.img.naturalWidth - cropX, Math.round(win.w)));
    const cropH = Math.max(1, Math.min(photo.img.naturalHeight - cropY, Math.round(win.h)));
    off.getContext('2d').drawImage(photo.img, cropX, cropY, cropW, cropH, 0, 0, win.workW, win.workH);
    return off;
  }

  function updateYoloStatusUI() {
    if (window.GeoYOLO && window.GeoYOLO.isReady()) {
      el.btnLoadYoloDefault.textContent = 'Model Aktif';
    } else {
      el.btnLoadYoloDefault.textContent = 'Muat Default';
    }
  }

  async function runSegmentationOnWindow(photo, win, onStatus) {
    // Preserves win.lineColor & win.lineWidth untouched!
    if (!win.features || !win.workRgba) {
      prepareWindowWorkData(photo, win);
    }

    const keepOld = state.params.keepExisting && win.fragments && win.fragments.length > 0;
    if (!window.GeoYOLO) throw new Error('Modul YOLO belum dimuat.');
    const off = buildWindowCropCanvas(photo, win);
    const newFrags = await window.GeoYOLO.segmentWindow(off, win, state.params, (msg, pct) => {
      if (onStatus) onStatus(msg, pct);
    });
    updateYoloStatusUI();

    if (keepOld) {
      pushUndo(win);
      win.fragments = mergeFragmentsPreservingLocked(win.fragments, newFrags, win.workW, win.workH, state.params.stabilizer);
    } else {
      win.fragments = newFrags;
      win.undoStack = [];
      win.redoStack = [];
    }
    finalizeWindowFragments(win);
  }

  async function runBatchAllWindows() {
    const list = getAllWindowsFlat();
    if (list.length === 0) {
      showToast('Belum ada window 1×1 m. Tarik skala atau klik "Penuh 1×1 m" dulu.');
      return;
    }

    const modeTitle = 'YOLO Mendelineasi...';
    showProgress(modeTitle, `0 / ${list.length} window`, 0);
    await nextTick();

    let errCount = 0;
    let lastErr = '';
    for (let i = 0; i < list.length; i++) {
      const { photo, win } = list[i];
      showProgress(
        modeTitle,
        `${photo.staName} — ${win.label} (${i + 1} / ${list.length})`,
        ((i + 1) / list.length) * 100
      );
      await nextTick();
      try {
        await runSegmentationOnWindow(photo, win, (subMsg) => {
          showProgress(modeTitle, `${photo.staName} ${win.label}: ${subMsg}`, ((i + 0.5) / list.length) * 100);
        });
      } catch (err) {
        console.error('Segmentation error:', err);
        errCount++;
        lastErr = err.message || String(err);
      }
    }

    hideProgress();
    if (errCount > 0) {
      showToast(`Ada ${errCount} window gagal diproses: ${lastErr}`);
    } else {
      const skipped = state.photos.filter((p) => p.windows.length === 0).length;
      showToast(skipped > 0
        ? `Selesai ${list.length} window! (${skipped} foto belum dipasang window 1×1 m).`
        : `Selesai mendelineasi ${list.length} window sekaligus!`);
    }

    if (state.step === 'setup') {
      switchStep('delineate');
    } else {
      updateUI();
      if (state.step === 'results') renderResultsView();
      else renderCanvas();
    }
  }

  function trainFewShotModel() {
    const p = state.photos.find((ph) => ph.windows.some((w) => w.id === state.fewShotSourceWinId)) || getActivePhoto();
    const w = p ? (p.windows.find((win) => win.id === state.fewShotSourceWinId) || getActiveWindow()) : null;
    if (!p || !w) return false;
    if (!w.features) prepareWindowWorkData(p, w);

    const model = GeoSeg.extractObjectModel(w.features, state.params, w.manualExclude, state.fewShotSamples);
    if (!model) {
      showToast('Tandai minimal 1 contoh Fragmen (hijau) dan 1 contoh bukan-fragmen (Matriks / Daun / Alat).');
      return false;
    }
    state.fewShotModel = model;
    return true;
  }

  /* ==================== TAB 1 SETUP UNDO / REDO / COPY / PASTE / DELETE ==================== */
  function cloneWindowState(w) {
    return {
      id: w.id,
      label: w.label,
      x: w.x,
      y: w.y,
      w: w.w,
      h: w.h,
      sizeM: w.sizeM,
      lineColor: w.lineColor,
      lineWidth: w.lineWidth,
      processed: w.processed,
      workW: w.workW,
      workH: w.workH,
      mmPerPx: w.mmPerPx,
      fragments: cloneFragments(w.fragments),
      stats: w.stats ? { ...w.stats } : null
    };
  }

  function captureSetupSnapshot(photo) {
    if (!photo) return null;
    return {
      scaleLine: photo.scaleLine ? { ...photo.scaleLine } : null,
      pxPerM: photo.pxPerM,
      scaleTiltDeg: photo.scaleTiltDeg || 0,
      activeWindowId: photo.id === state.activePhotoId ? state.activeWindowId : null,
      windows: (photo.windows || []).map(cloneWindowState)
    };
  }

  function commitSetupUndoSnap(photo, snap) {
    if (!photo || !snap) return;
    if (!photo.setupUndoStack) photo.setupUndoStack = [];
    photo.setupUndoStack.push(snap);
    if (photo.setupUndoStack.length > 30) photo.setupUndoStack.shift();
    photo.setupRedoStack = [];
  }

  function pushSetupUndo(photo) {
    if (!photo) return;
    commitSetupUndoSnap(photo, captureSetupSnapshot(photo));
  }

  function restoreSetupSnapshot(photo, snap) {
    if (!photo || !snap) return;
    photo.scaleLine = snap.scaleLine ? { ...snap.scaleLine } : null;
    photo.pxPerM = snap.pxPerM;
    photo.scaleTiltDeg = snap.scaleTiltDeg || 0;
    photo.windows = snap.windows.map((sw) => ({
      ...createWindowObj(photo, sw.x, sw.y, sw.w, sw.h, sw.sizeM),
      id: sw.id,
      label: sw.label,
      lineColor: sw.lineColor,
      lineWidth: sw.lineWidth,
      processed: sw.processed,
      workW: sw.workW,
      workH: sw.workH,
      mmPerPx: sw.mmPerPx,
      fragments: cloneFragments(sw.fragments),
      stats: sw.stats ? { ...sw.stats } : null
    }));
    const validActive = photo.windows.some((w) => w.id === snap.activeWindowId)
      ? snap.activeWindowId
      : (photo.windows[0] ? photo.windows[0].id : null);
    if (photo.id === state.activePhotoId) {
      state.activeWindowId = validActive;
      state.workPreviewCanvas = null;
      state.workPreviewWinId = null;
    }
    if (window.GeoYOLO) window.GeoYOLO.clearCache();
    updateUI();
    renderCanvas();
  }

  function performSetupUndo() {
    const p = getActivePhoto();
    if (!p || !p.setupUndoStack || p.setupUndoStack.length === 0) return;
    if (!p.setupRedoStack) p.setupRedoStack = [];
    p.setupRedoStack.push(captureSetupSnapshot(p));
    if (p.setupRedoStack.length > 30) p.setupRedoStack.shift();
    const prev = p.setupUndoStack.pop();
    restoreSetupSnapshot(p, prev);
    showToast('Undo (Skala & Window).');
  }

  function performSetupRedo() {
    const p = getActivePhoto();
    if (!p || !p.setupRedoStack || p.setupRedoStack.length === 0) return;
    if (!p.setupUndoStack) p.setupUndoStack = [];
    p.setupUndoStack.push(captureSetupSnapshot(p));
    if (p.setupUndoStack.length > 30) p.setupUndoStack.shift();
    const next = p.setupRedoStack.pop();
    restoreSetupSnapshot(p, next);
    showToast('Redo (Skala & Window).');
  }

  function deleteActiveWindow() {
    const p = getActivePhoto();
    const w = getActiveWindow();
    if (!p || !w) return;
    pushSetupUndo(p);
    if (window.GeoYOLO) window.GeoYOLO.clearCache(w.id);
    p.windows = p.windows.filter((it) => it.id !== w.id);
    p.windows.forEach((it, idx) => { it.label = `W${idx + 1}`; });
    state.activeWindowId = p.windows[0] ? p.windows[0].id : null;
    state.workPreviewCanvas = null;
    state.workPreviewWinId = null;
    updateUI();
    renderCanvas();
    showToast(`Window ${w.label} dihapus (Ctrl+Z untuk batal).`);
  }

  function copyActiveWindow() {
    const p = getActivePhoto();
    const w = getActiveWindow();
    if (!p || !w) {
      showToast('Pilih window terlebih dahulu untuk disalin.');
      return;
    }
    state.copiedWindow = {
      sourcePhotoId: p.id,
      x: w.x,
      y: w.y,
      w: w.w,
      h: w.h,
      sizeM: w.sizeM,
      pxPerM: p.pxPerM,
      lineColor: w.lineColor,
      lineWidth: w.lineWidth
    };
    showToast(`Window ${w.label} disalin (Ctrl+V untuk tempel).`);
  }

  function pasteCopiedWindow() {
    const p = getActivePhoto();
    const c = state.copiedWindow;
    if (!p) return;
    if (!c) {
      showToast('Belum ada window yang disalin (gunakan Ctrl+C dulu).');
      return;
    }
    pushSetupUndo(p);

    const imgW = p.img.naturalWidth;
    const imgH = p.img.naturalHeight;
    const nw = Math.max(20, Math.min(imgW, Math.round(c.w)));
    const nh = Math.max(20, Math.min(imgH, Math.round(c.h)));

    let nx = Math.round(c.x);
    let ny = Math.round(c.y);
    if (c.sourcePhotoId === p.id) {
      const shift = Math.max(28, Math.round(Math.min(imgW, imgH) * 0.03)) * (p.windows.length % 6 + 1);
      nx = nx + shift;
      ny = ny + shift;
      if (nx + nw > imgW) nx = Math.max(0, imgW - nw);
      if (ny + nh > imgH) ny = Math.max(0, imgH - nh);
    } else {
      nx = Math.max(0, Math.min(imgW - nw, nx));
      ny = Math.max(0, Math.min(imgH - nh, ny));
      if (!p.pxPerM && c.pxPerM) p.pxPerM = c.pxPerM;
    }

    const win = createWindowObj(p, nx, ny, nw, nh, c.sizeM);
    win.lineColor = c.lineColor;
    win.lineWidth = c.lineWidth;
    p.windows.push(win);
    state.activeWindowId = win.id;
    setSetupTool('window');
    updateUI();
    renderCanvas();
    showToast(`Window ${win.label} ditempel.`);
  }

  /* ==================== TAB 2 UNDO / REDO & MANUAL QC ==================== */
  function cloneFragments(frags) {
    return (frags || []).map((f) => ({
      id: f.id,
      touchEdge: f.touchEdge,
      source: f.source,
      polygon: f.polygon.map((pt) => [pt[0], pt[1]])
    }));
  }

  function pushUndo(win) {
    if (!win) return;
    if (!win.undoStack) win.undoStack = [];
    win.undoStack.push(cloneFragments(win.fragments));
    if (win.undoStack.length > 25) win.undoStack.shift();
    win.redoStack = [];
    el.btnUndo.disabled = win.undoStack.length === 0;
    el.btnRedo.disabled = true;
  }

  function performUndo() {
    const win = getActiveWindow();
    if (!win || !win.undoStack || win.undoStack.length === 0) return;
    if (!win.redoStack) win.redoStack = [];
    win.redoStack.push(cloneFragments(win.fragments));
    if (win.redoStack.length > 25) win.redoStack.shift();
    win.fragments = win.undoStack.pop();
    finalizeWindowFragments(win);
    updateUI();
    renderCanvas();
    showToast('Undo berhasil.');
  }

  function performRedo() {
    const win = getActiveWindow();
    if (!win || !win.redoStack || win.redoStack.length === 0) return;
    if (!win.undoStack) win.undoStack = [];
    win.undoStack.push(cloneFragments(win.fragments));
    if (win.undoStack.length > 25) win.undoStack.shift();
    win.fragments = win.redoStack.pop();
    finalizeWindowFragments(win);
    updateUI();
    renderCanvas();
    showToast('Redo berhasil.');
  }

  function paintExcludeLine(win, x0, y0, x1, y1) {
    const w = win.workW, h = win.workH;
    const rad = Math.max(2, state.params.brushSize);
    const rad2 = rad * rad;
    const dist = Math.hypot(x1 - x0, y1 - y0);
    const steps = Math.max(1, Math.ceil(dist / Math.max(1, rad * 0.35)));
    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const cx = Math.round(x0 + (x1 - x0) * t);
      const cy = Math.round(y0 + (y1 - y0) * t);
      for (let y = Math.max(0, cy - rad); y <= Math.min(h - 1, cy + rad); y++) {
        const dy = y - cy, row = y * w;
        for (let x = Math.max(0, cx - rad); x <= Math.min(w - 1, cx + rad); x++) {
          const dx = x - cx;
          if (dx * dx + dy * dy <= rad2) win.manualExclude[row + x] = 1;
        }
      }
    }
    win.hasManualExclude = true;
    win.excludeDirty = true;
  }

  /* ==================== NAVIGATION & TOOL MODES ==================== */
  function switchStep(step) {
    if (step === 'delineate' && getAllWindowsFlat().length === 0) {
      showToast('Pasang minimal 1 window 1×1 m terlebih dahulu di Langkah 1.');
      return;
    }

    state.step = step;
    [el.tabSetup, el.tabDelineate, el.tabResults].forEach((t) => {
      t.classList.toggle('active', t.dataset.step === step);
    });

    const isResults = step === 'results';
    el.canvasWorkspace.classList.toggle('hidden', isResults);
    el.rightSidebar.classList.toggle('hidden', isResults);
    el.resultsView.classList.toggle('active', isResults);

    el.toolbarSetup.classList.toggle('hidden', step !== 'setup');
    el.toolbarDelineate.classList.toggle('hidden', step !== 'delineate');
    el.panelSetup.classList.toggle('hidden', step !== 'setup');
    el.panelDelineate.classList.toggle('hidden', step !== 'delineate');

    if (step === 'delineate') {
      let win = getActiveWindow();
      if (!win) {
        const first = getAllWindowsFlat()[0];
        if (first) {
          state.activePhotoId = first.photo.id;
          state.activeWindowId = first.win.id;
          win = first.win;
        }
      }
      if (win && !win.features) {
        prepareWindowWorkData(getActivePhoto(), win);
      }
      if (win && !win.processed) {
        finalizeWindowFragments(win);
      }
      state.workPreviewCanvas = null;
      state.workPreviewWinId = null;
      fitCanvasToStage();
      renderCanvas();
    } else if (step === 'setup') {
      fitCanvasToStage();
      renderCanvas();
    } else if (step === 'results') {
      renderResultsView();
    }

    updateUI();
  }

  function setSetupTool(tool) {
    state.setupTool = tool;
    [el.toolScale, el.toolWindow, el.toolPanSetup].forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    updateCursor();
  }

  function setDelTool(tool) {
    state.delTool = tool;
    [
      el.toolPanDel, el.toolMagic, el.toolPenOutline, el.toolEditShape,
      el.toolBrushErase, el.toolDeleteClast
    ].forEach((b) => {
      b.classList.toggle('active', b.dataset.tool === tool);
    });
    updateCursor();
    renderCanvas();
  }

  function usesCustomCircleCursor() {
    if (state.step !== 'delineate' || state.spaceDown) return false;
    return state.delTool === 'brushErase' || state.delTool === 'penOutline' || state.delTool === 'editShape';
  }

  function updateCursor() {
    if (state.spaceDown) {
      el.mainCanvas.style.cursor = 'grab';
      return;
    }
    if (state.step === 'setup') {
      el.mainCanvas.style.cursor = state.setupTool === 'pan' ? 'grab' : (state.setupTool === 'window' ? 'move' : 'crosshair');
    } else {
      if (usesCustomCircleCursor()) {
        el.mainCanvas.style.cursor = 'none';
      } else {
        el.mainCanvas.style.cursor = state.delTool === 'pan' ? 'grab' : 'crosshair';
      }
    }
  }

  /* ==================== CANVAS COORDINATES & RENDERING ==================== */
  function resizeCanvasElement() {
    const rect = el.canvasStage.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    el.mainCanvas.width = Math.max(1, Math.round(rect.width * dpr));
    el.mainCanvas.height = Math.max(1, Math.round(rect.height * dpr));
    el.mainCanvas.style.width = rect.width + 'px';
    el.mainCanvas.style.height = rect.height + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function getContentDimensions() {
    const p = getActivePhoto();
    if (!p) return null;
    if (state.step === 'setup') return { w: p.img.naturalWidth, h: p.img.naturalHeight };
    const win = getActiveWindow();
    if (!win) return { w: p.img.naturalWidth, h: p.img.naturalHeight };
    const off = ensureWorkPreviewCanvas(p, win);
    return { w: off.width, h: off.height };
  }

  function fitCanvasToStage() {
    resizeCanvasElement();
    const dim = getContentDimensions();
    if (!dim) return;
    const rect = el.canvasStage.getBoundingClientRect();
    const pad = 42;
    const scaleX = (rect.width - pad) / dim.w;
    const scaleY = (rect.height - pad) / dim.h;
    state.zoom = Math.max(0.05, Math.min(4, Math.min(scaleX, scaleY)));
    state.panX = (rect.width - dim.w * state.zoom) / 2;
    state.panY = (rect.height - dim.h * state.zoom) / 2;
    updateZoomLabels();
  }

  function updateZoomLabels() {
    const txt = Math.round(state.zoom * 100) + '%';
    el.zoomLabelSetup.textContent = txt;
    el.zoomLabelDel.textContent = txt;
  }

  function screenToContent(sx, sy) {
    return { x: (sx - state.panX) / state.zoom, y: (sy - state.panY) / state.zoom };
  }

  function renderCanvas() {
    const p = getActivePhoto();
    if (!p) {
      el.mainCanvas.classList.add('hidden');
      el.emptyState.classList.remove('hidden');
      return;
    }

    el.emptyState.classList.add('hidden');
    el.mainCanvas.classList.remove('hidden');
    resizeCanvasElement();

    const rect = el.canvasStage.getBoundingClientRect();
    ctx.clearRect(0, 0, rect.width, rect.height);

    ctx.save();
    ctx.translate(state.panX, state.panY);
    ctx.scale(state.zoom, state.zoom);

    if (state.step === 'setup') {
      renderSetupLayer(p);
    } else if (state.step === 'delineate') {
      renderDelineateLayer(p, getActiveWindow());
    }

    ctx.restore();

    // Draw custom real-scale circular cursor overlay in crisp screen coordinates!
    if (usesCustomCircleCursor() && state.cursorScreen.inside) {
      renderCustomCursor(state.cursorScreen.x, state.cursorScreen.y);
    }
  }

  function renderCustomCursor(sx, sy) {
    const win = getActiveWindow();
    const winColor = getWindowColor(win);
    ctx.save();

    if (state.delTool === 'brushErase') {
      const screenRad = Math.max(3, state.params.brushSize * state.zoom);

      ctx.beginPath();
      ctx.arc(sx, sy, screenRad, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(200, 82, 82, 0.14)';
      ctx.fill();

      ctx.lineWidth = 2.4;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.stroke();

      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#d96b6b';
      ctx.setLineDash([5, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Tiny center dot
      ctx.beginPath();
      ctx.arc(sx, sy, 1.8, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF';
      ctx.fill();
    } else if (state.delTool === 'penOutline' || state.delTool === 'editShape') {
      // Pen outline / Reshape pen tip cursor reflecting THIS window's line thickness!
      const isReshape = state.delTool === 'editShape';
      const tipColor = isReshape ? '#ffa51f' : winColor;
      const offW = win && win.workW ? win.workW : 900;
      const strokePxImg = Math.max(1.2, getWindowLineWidth(win) * (offW / 900));
      const tipRad = Math.max(4.5, (strokePxImg * state.zoom) * 0.5 + 3);

      // Outer black halo ring
      ctx.beginPath();
      ctx.arc(sx, sy, tipRad, 0, Math.PI * 2);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
      ctx.stroke();

      // Colored ring (orange for Reshape Pen, line color for normal Pen)
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = tipColor;
      ctx.stroke();

      // Crisp inner dot showing exact line thickness
      const dotR = Math.max(1.5, (strokePxImg * state.zoom) * 0.5);
      ctx.beginPath();
      ctx.arc(sx, sy, dotR, 0, Math.PI * 2);
      ctx.fillStyle = tipColor;
      ctx.fill();
    }

    ctx.restore();
  }

  function renderSetupLayer(p) {
    ctx.drawImage(p.img, 0, 0);
    const invZ = 1 / state.zoom;

    if (p.scaleLine) {
      const s = p.scaleLine;
      ctx.save();
      ctx.strokeStyle = '#00F0FF';
      ctx.lineWidth = 3 * invZ;
      ctx.beginPath();
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
      ctx.stroke();

      const r = 6 * invZ;
      ctx.fillStyle = '#00F0FF';
      ctx.beginPath(); ctx.arc(s.x1, s.y1, r, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(s.x2, s.y2, r, 0, Math.PI * 2); ctx.fill();

      const mx = (s.x1 + s.x2) / 2;
      const my = (s.y1 + s.y2) / 2 - 14 * invZ;
      const txt = `${s.cm} cm (${Math.round(Math.hypot(s.x2 - s.x1, s.y2 - s.y1))} px)`;
      drawLabelPill(ctx, txt, mx, my, invZ, '#062825', '#00F0FF');
      ctx.restore();
    }

    for (const win of p.windows) {
      const isAct = win.id === state.activeWindowId;
      const wColor = getWindowColor(win);
      ctx.save();
      ctx.fillStyle = hexToRgba(wColor, isAct ? 0.12 : 0.06);
      ctx.fillRect(win.x, win.y, win.w, win.h);

      ctx.strokeStyle = wColor;
      ctx.lineWidth = (isAct ? 3.2 : 2) * invZ;
      ctx.strokeRect(win.x, win.y, win.w, win.h);

      ctx.strokeStyle = hexToRgba(wColor, 0.25);
      ctx.lineWidth = 1 * invZ;
      ctx.beginPath();
      ctx.moveTo(win.x + win.w / 2, win.y);
      ctx.lineTo(win.x + win.w / 2, win.y + win.h);
      ctx.moveTo(win.x, win.y + win.h / 2);
      ctx.lineTo(win.x + win.w, win.y + win.h / 2);
      ctx.stroke();

      if (isAct) {
        const hs = 9 * invZ;
        ctx.fillStyle = wColor;
        ctx.strokeStyle = '#111';
        ctx.lineWidth = 1.5 * invZ;
        for (const [cx, cy] of [
          [win.x, win.y], [win.x + win.w, win.y],
          [win.x, win.y + win.h], [win.x + win.w, win.y + win.h]
        ]) {
          ctx.fillRect(cx - hs / 2, cy - hs / 2, hs, hs);
          ctx.strokeRect(cx - hs / 2, cy - hs / 2, hs, hs);
        }
      }

      const pctTxt = win.processed ? ` · ${win.stats.fragPct.toFixed(1)}%` : '';
      const label = `${p.staName} ${win.label} (${win.sizeM}×${win.sizeM}m)${pctTxt}`;
      drawLabelPill(ctx, label, win.x + win.w / 2, win.y - 12 * invZ, invZ, '#111827', wColor);
      ctx.restore();
    }
  }

  function renderDelineateLayer(p, win) {
    if (!win) return;
    const off = ensureWorkPreviewCanvas(p, win);
    ctx.drawImage(off, 0, 0);

    const invZ = 1 / state.zoom;
    const winColor = getWindowColor(win);
    const strokeW = Math.max(1.2, getWindowLineWidth(win) * (Math.max(off.width, off.height) / 900));

    // Show manual exclude areas in translucent red tint (cached offscreen so hover cursor stays 60fps!)
    if (win.hasManualExclude && win.manualExclude && win.workW === off.width) {
      if (!win.excludeCanvas || win.excludeDirty) {
        win.excludeCanvas = buildMaskOverlayCanvas(win.manualExclude, win.workW, win.workH, 239, 68, 68, 95);
        win.excludeDirty = false;
      }
      ctx.drawImage(win.excludeCanvas, 0, 0);
    }

    // Draw independent smooth vector polygons (touching clasts stay separate!)
    if (state.showOutline && win.fragments && win.fragments.length > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, off.width, off.height);
      ctx.clip();

      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = winColor;
      ctx.lineWidth = strokeW;

      const fillOp = state.style.fillOpacity / 100;
      if (fillOp > 0) ctx.fillStyle = hexToRgba(winColor, fillOp);

      for (let i = 0; i < win.fragments.length; i++) {
        const pts = win.fragments[i].polygon;
        if (!pts || pts.length < 3) continue;
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
        ctx.closePath();
        if (fillOp > 0) ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Live freehand OUTLINE PEN stroke preview (ONLY the stroke being drawn — NO premature auto-close line!)
    if (state.dragging && state.dragMode === 'penOutline' && state.activeStrokePts.length >= 2) {
      const pts = state.activeStrokePts;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = winColor;
      ctx.lineWidth = strokeW;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.stroke();
      ctx.restore();
    }

    // Live eraser stroke preview while dragging
    if (state.dragging && state.dragMode === 'brushErase' && state.activeStrokePts.length >= 1) {
      const pts = state.activeStrokePts;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(239, 68, 68, 0.42)';
      ctx.lineWidth = state.params.brushSize * 2;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      if (pts.length === 1) ctx.lineTo(pts[0][0] + 0.1, pts[0][1]);
      ctx.stroke();
      ctx.restore();
    }

    // Live Freehand PEN RESHAPE preview: shows live resulting shape fill + orange stroke!
    if (state.dragging && state.dragMode === 'editShape' && state.activeStrokePts.length >= 2) {
      const pts = state.activeStrokePts;
      ctx.save();
      // Live preview of resulting reshaped polygon so user immediately sees add/cut before lifting pen!
      if (win.fragments && win.fragments.length > 0 && typeof GeoSeg.findAndReshapeFragment === 'function') {
        const snapTol = Math.max(16, Math.min(34, 22 / Math.max(0.25, state.zoom)));
        const prevHit = GeoSeg.findAndReshapeFragment(win.fragments, pts, win.workW, win.workH, snapTol);
        if (prevHit && prevHit.result && prevHit.result.polygon && prevHit.result.polygon.length >= 3) {
          const pp = prevHit.result.polygon;
          ctx.beginPath();
          ctx.moveTo(pp[0][0], pp[0][1]);
          for (let k = 1; k < pp.length; k++) ctx.lineTo(pp[k][0], pp[k][1]);
          ctx.closePath();
          ctx.fillStyle = 'rgba(255, 165, 31, 0.22)';
          ctx.fill();
          ctx.lineWidth = Math.max(1.2, strokeW * 0.85);
          ctx.strokeStyle = '#ffa51f';
          ctx.setLineDash([4 / Math.max(0.25, state.zoom), 3 / Math.max(0.25, state.zoom)]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
      }
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.lineWidth = strokeW + 2 / Math.max(0.2, state.zoom);
      ctx.stroke();
      ctx.strokeStyle = '#ffa51f';
      ctx.lineWidth = strokeW;
      ctx.stroke();
      ctx.restore();
    }

    // Outer 1x1 m window frame border in this window's own delineation color & exact same thickness!
    ctx.save();
    ctx.strokeStyle = winColor;
    ctx.lineWidth = strokeW;
    ctx.strokeRect(0, 0, off.width, off.height);
    ctx.restore();
  }

  function buildMaskOverlayCanvas(mask, w, h, r, g, b, a) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const tctx = c.getContext('2d');
    const imgData = tctx.createImageData(w, h);
    const d = imgData.data;
    for (let i = 0; i < mask.length; i++) {
      if (mask[i]) {
        const idx = i * 4;
        d[idx] = r; d[idx + 1] = g; d[idx + 2] = b; d[idx + 3] = a;
      }
    }
    tctx.putImageData(imgData, 0, 0);
    return c;
  }

  function drawLabelPill(c, text, cx, cy, invZ, bg, fg) {
    const fs = 12 * invZ;
    c.font = `700 ${fs}px "Segoe UI", sans-serif`;
    const tw = c.measureText(text).width;
    const ph = 20 * invZ;
    const pw = tw + 14 * invZ;
    c.fillStyle = bg;
    c.fillRect(cx - pw / 2, cy - ph / 2, pw, ph);
    c.strokeStyle = fg;
    c.lineWidth = 1.2 * invZ;
    c.strokeRect(cx - pw / 2, cy - ph / 2, pw, ph);
    c.fillStyle = fg;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(text, cx, cy);
  }

  function hexToRgba(hex, alpha) {
    const clean = (hex || '#FFE600').replace('#', '');
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const v = parseInt(full, 16);
    return `rgba(${(v >> 16) & 255},${(v >> 8) & 255},${v & 255},${alpha})`;
  }

  /* ==================== CANVAS POINTER EVENTS ==================== */
  function hitTestWindowCorner(win, ix, iy) {
    const tol = 14 / state.zoom;
    for (const c of [
      { id: 'tl', x: win.x, y: win.y },
      { id: 'tr', x: win.x + win.w, y: win.y },
      { id: 'bl', x: win.x, y: win.y + win.h },
      { id: 'br', x: win.x + win.w, y: win.y + win.h }
    ]) {
      if (Math.hypot(ix - c.x, iy - c.y) <= tol) return c.id;
    }
    return null;
  }

  el.mainCanvas.addEventListener('contextmenu', (e) => {
    if (state.step === 'delineate' && (state.delTool === 'magic' || state.delTool === 'samBox')) {
      e.preventDefault();
    }
  });

  el.mainCanvas.addEventListener('pointerleave', () => {
    state.cursorScreen.inside = false;
    if (usesCustomCircleCursor()) renderCanvas();
  });

  el.mainCanvas.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return;
    const p = getActivePhoto();
    if (!p) return;
    el.mainCanvas.setPointerCapture(e.pointerId);

    const rect = el.mainCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const pt = screenToContent(sx, sy);

    state.cursorScreen = { x: sx, y: sy, inside: true };
    state.dragging = true;
    state.dragStartScreen = { x: sx, y: sy };
    state.dragStartImg = pt;

    if (e.button === 1 || state.spaceDown || (state.step === 'setup' && state.setupTool === 'pan') || (state.step === 'delineate' && state.delTool === 'pan')) {
      state.dragMode = 'pan';
      state.dragWinOrig = { panX: state.panX, panY: state.panY };
      return;
    }

    if (state.step === 'setup') {
      if (state.setupTool === 'scale') {
        state.pendingSetupSnap = captureSetupSnapshot(p);
        state.dragMode = 'scale';
        p.scaleLine = { x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y, cm: Number(el.inputScaleCm.value) || 100 };
        renderCanvas();
        return;
      }

      if (state.setupTool === 'window') {
        const activeWin = getActiveWindow();
        if (activeWin) {
          const corner = hitTestWindowCorner(activeWin, pt.x, pt.y);
          if (corner) {
            state.pendingSetupSnap = captureSetupSnapshot(p);
            state.dragMode = 'resizeWin';
            state.resizeCorner = corner;
            state.dragWinOrig = { x: activeWin.x, y: activeWin.y, w: activeWin.w, h: activeWin.h };
            return;
          }
        }
        for (let i = p.windows.length - 1; i >= 0; i--) {
          const w = p.windows[i];
          if (pt.x >= w.x && pt.x <= w.x + w.w && pt.y >= w.y && pt.y <= w.y + w.h) {
            state.pendingSetupSnap = captureSetupSnapshot(p);
            state.activeWindowId = w.id;
            state.dragMode = 'moveWin';
            state.dragWinOrig = { x: w.x, y: w.y };
            updateUI();
            renderCanvas();
            return;
          }
        }
        state.dragMode = 'pan';
        state.dragWinOrig = { panX: state.panX, panY: state.panY };
      }
      return;
    }

    // TAB 2: DELINEATE & QC TOOLS
    if (state.step === 'delineate') {
      const win = getActiveWindow();
      if (!win) return;
      if (!win.features || !win.workRgba) prepareWindowWorkData(p, win);
      if (!win.fragments) win.fragments = [];

      if (pt.x < -20 || pt.y < -20 || pt.x > win.workW + 20 || pt.y > win.workH + 20) {
        state.dragMode = 'pan';
        state.dragWinOrig = { panX: state.panX, panY: state.panY };
        return;
      }

      const cx = Math.max(0, Math.min(win.workW - 1, pt.x));
      const cy = Math.max(0, Math.min(win.workH - 1, pt.y));

      // 4-Class Few-Shot Sample Placement
      const sampleMap = { sampleFrag: 1, sampleMat: 0, sampleOrganic: 2, sampleTool: 3 };
      if (state.delTool in sampleMap) {
        if (state.fewShotSourceWinId !== win.id) {
          state.fewShotSourceWinId = win.id;
          state.fewShotSamples = [];
        }
        state.fewShotSamples.push({
          nx: cx / win.workW,
          ny: cy / win.workH,
          cls: sampleMap[state.delTool]
        });
        state.dragging = false;
        updateUI();
        renderCanvas();
        return;
      }

      // MAGIC KLIK (YOLO): 1-click rock delineation powered directly by the trained YOLO model
      if (state.delTool === 'magic') {
        state.dragging = false;
        if (e.button === 2) return;
        if (!window.GeoYOLO) {
          showToast('Modul YOLO belum dimuat.');
          return;
        }
        (async () => {
          try {
            const needLoad = !window.GeoYOLO.isReady();
            if (needLoad) {
              showProgress('Memuat Model YOLO...', 'Membaca models/rock_clast_yolo.onnx...', 20);
            } else {
              setStatus('Magic Klik mendeteksi fragmen...');
            }
            const off = (state.workPreviewCanvas && state.workPreviewWinId === win.id)
              ? state.workPreviewCanvas
              : buildWindowCropCanvas(p, win);
            const res = await window.GeoYOLO.magicClickRock(
              off, win, cx, cy, state.params, win.fragments,
              (msg, pct) => { if (needLoad) showProgress('Magic Klik YOLO', msg, pct || 45); }
            );
            hideProgress();
            updateYoloStatusUI();
            if (res && res.blockedByExisting) {
              showToast('Area ini sudah terkunci — klik pada batu lain.');
            } else if (res && res.polygon && res.polygon.length >= 3) {
              pushUndo(win);
              win.fragments.push({
                id: uid(),
                polygon: res.polygon,
                touchEdge: res.touchEdge,
                source: 'yolo_magic'
              });
              finalizeWindowFragments(win);
              updateUI();
              renderCanvas();
              setStatus(`Magic Klik menambahkan 1 fragmen (${(res.conf * 100).toFixed(0)}%).`);
            } else {
              showToast('Fragmen tidak terdeteksi di titik itu — gunakan Pena untuk menggambar manual.');
            }
          } catch (err) {
            hideProgress();
            showToast(`Magic Klik: ${err.message}`);
          }
        })();
        return;
      }

      // Surgical 1-Click Delete Single Fragment Polygon
      if (state.delTool === 'deleteClast') {
        let hitIdx = -1;
        // Prefer smallest polygon containing click (in case of nested/adjacent shapes)
        for (let i = win.fragments.length - 1; i >= 0; i--) {
          if (GeoSeg.pointInPolygon(cx, cy, win.fragments[i].polygon)) {
            hitIdx = i;
            break;
          }
        }
        // Fallback: check near outline within 8px
        if (hitIdx < 0) {
          let bestD = 9;
          for (let i = win.fragments.length - 1; i >= 0; i--) {
            const poly = win.fragments[i].polygon;
            for (let k = 0; k < poly.length; k++) {
              const d = Math.hypot(cx - poly[k][0], cy - poly[k][1]);
              if (d < bestD) { bestD = d; hitIdx = i; }
            }
          }
        }
        if (hitIdx >= 0) {
          pushUndo(win);
          win.fragments.splice(hitIdx, 1);
          finalizeWindowFragments(win);
          updateUI();
          renderCanvas();
          setStatus('1 fragmen dihapus — fragmen lain di sebelahnya tetap utuh.');
        } else {
          showToast('Klik tepat di dalam atau pada garis fragmen yang ingin dihapus.');
        }
        state.dragging = false;
        return;
      }

      // Freehand Pen Reshape (draw across any polygon edge to expand/fill dents or trim bulges!)
      if (state.delTool === 'editShape') {
        state.dragMode = 'editShape';
        state.activeStrokePts = [[cx, cy]];
        renderCanvas();
        return;
      }

      // Stabilized Freehand Outline Pen (LINE ONLY — follows outer rock rim!)
      if (state.delTool === 'penOutline') {
        state.dragMode = 'penOutline';
        state.activeStrokePts = [[cx, cy]];
        renderCanvas();
        return;
      }

      // Circular Brush Eraser on Polygons
      if (state.delTool === 'brushErase') {
        state.dragMode = 'brushErase';
        state.activeStrokePts = [[cx, cy]];
        renderCanvas();
        return;
      }
    }
  });

  el.mainCanvas.addEventListener('pointermove', (e) => {
    if (state.dragging && !e.isPrimary) return;
    const p = getActivePhoto();
    if (!p) return;

    const rect = el.mainCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    state.cursorScreen = { x: sx, y: sy, inside: true };

    if (!state.dragging) {
      // Redraw live circular cursor smoothly when hovering with Pen/Eraser/Exclude!
      if (usesCustomCircleCursor()) renderCanvas();
      return;
    }

    const pt = screenToContent(sx, sy);

    if (state.dragMode === 'pan') {
      state.panX = state.dragWinOrig.panX + (sx - state.dragStartScreen.x);
      state.panY = state.dragWinOrig.panY + (sy - state.dragStartScreen.y);
      renderCanvas();
      return;
    }

    if (state.dragMode === 'scale' && p.scaleLine) {
      p.scaleLine.x2 = Math.max(0, Math.min(p.img.naturalWidth, pt.x));
      p.scaleLine.y2 = Math.max(0, Math.min(p.img.naturalHeight, pt.y));
      renderCanvas();
      return;
    }

    if (state.dragMode === 'moveWin') {
      const win = getActiveWindow();
      if (!win) return;
      const dx = pt.x - state.dragStartImg.x;
      const dy = pt.y - state.dragStartImg.y;
      win.x = Math.max(0, Math.min(p.img.naturalWidth - win.w, Math.round(state.dragWinOrig.x + dx)));
      win.y = Math.max(0, Math.min(p.img.naturalHeight - win.h, Math.round(state.dragWinOrig.y + dy)));
      renderCanvas();
      return;
    }

    if (state.dragMode === 'resizeWin') {
      const win = getActiveWindow();
      if (!win) return;
      const o = state.dragWinOrig;
      const dx = pt.x - state.dragStartImg.x;
      const dy = pt.y - state.dragStartImg.y;
      let delta = 0;
      if (state.resizeCorner === 'br') delta = Math.max(dx, dy);
      else if (state.resizeCorner === 'tr') delta = Math.max(dx, -dy);
      else if (state.resizeCorner === 'bl') delta = Math.max(-dx, dy);
      else if (state.resizeCorner === 'tl') delta = Math.max(-dx, -dy);

      const maxSide = Math.min(p.img.naturalWidth, p.img.naturalHeight);
      const newSize = Math.max(60, Math.min(maxSide, Math.round(o.w + delta)));
      let nx = o.x, ny = o.y;
      if (state.resizeCorner === 'tl' || state.resizeCorner === 'bl') nx = o.x + (o.w - newSize);
      if (state.resizeCorner === 'tl' || state.resizeCorner === 'tr') ny = o.y + (o.h - newSize);

      win.x = Math.max(0, Math.min(p.img.naturalWidth - newSize, Math.round(nx)));
      win.y = Math.max(0, Math.min(p.img.naturalHeight - newSize, Math.round(ny)));
      win.w = newSize;
      win.h = newSize;
      if (p.pxPerM) win.sizeM = Number((newSize / p.pxPerM).toFixed(2));
      renderCanvas();
      return;
    }

    const win = getActiveWindow();
    if (!win) return;
    const cx = Math.max(0, Math.min(win.workW, pt.x));
    const cy = Math.max(0, Math.min(win.workH, pt.y));

    if (state.dragMode === 'penOutline' || state.dragMode === 'editShape') {
      // Real-time WYSIWYG stabilizer (0 = exact raw stylus 1:1, higher = smooth real-time pull!)
      // Zero post-release smoothing — what you draw live under the pen IS the final line!
      const last = state.activeStrokePts[state.activeStrokePts.length - 1];
      const s = state.params.penStabilizer || 0;
      let nx = cx, ny = cy;
      if (s > 0) {
        // Alpha ranges from 1.0 (s=0, raw) down to 0.22 (s=85, smooth pull-string)
        const alpha = Math.max(0.20, 1.0 - (s / 100) * 0.92);
        nx = last[0] + (cx - last[0]) * alpha;
        ny = last[1] + (cy - last[1]) * alpha;
      }
      const baseStep = s > 0 ? 1.8 : 1.0;
      const minStep = Math.max(0.35, Math.min(baseStep, baseStep / Math.max(1, state.zoom * 0.5)));
      if (Math.hypot(nx - last[0], ny - last[1]) >= minStep) {
        state.activeStrokePts.push([nx, ny]);
      }
      renderCanvas();
      return;
    }

    if (state.dragMode === 'brushErase') {
      const last = state.activeStrokePts[state.activeStrokePts.length - 1];
      if (Math.hypot(cx - last[0], cy - last[1]) >= 2.0) {
        state.activeStrokePts.push([cx, cy]);
      }
      renderCanvas();
      return;
    }
  });

  el.mainCanvas.addEventListener('pointerup', (e) => {
    if (!state.dragging || !e.isPrimary) return;
    const p = getActivePhoto();
    const mode = state.dragMode;
    state.dragging = false;
    state.dragMode = null;

    if (mode === 'scale' && p && p.scaleLine) {
      const s = p.scaleLine;
      const snap = state.pendingSetupSnap;
      state.pendingSetupSnap = null;
      if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) >= 12) {
        commitSetupUndoSnap(p, snap);
        applyScaleLine(p, s.x1, s.y1, s.x2, s.y2, Number(el.inputScaleCm.value) || 100);
      } else {
        p.scaleLine = snap ? snap.scaleLine : null;
        renderCanvas();
      }
    } else if (mode === 'moveWin' || mode === 'resizeWin') {
      const win = getActiveWindow();
      const snap = state.pendingSetupSnap;
      state.pendingSetupSnap = null;
      const moved = win && state.dragWinOrig && (
        win.x !== state.dragWinOrig.x ||
        win.y !== state.dragWinOrig.y ||
        (mode === 'resizeWin' && (win.w !== state.dragWinOrig.w || win.h !== state.dragWinOrig.h))
      );
      if (moved) {
        commitSetupUndoSnap(p, snap);
        invalidateWindowProcessing(win);
      }
      updateUI();
      renderCanvas();
    } else if (mode === 'editShape') {
      const win = getActiveWindow();
      const rawPts = state.activeStrokePts;
      state.activeStrokePts = [];
      if (win && rawPts.length >= 1) {
        // Append exact pointer-up coordinate so stabilizer lag never stops short of the outline!
        const rect = el.mainCanvas.getBoundingClientRect();
        const endPt = screenToContent(e.clientX - rect.left, e.clientY - rect.top);
        const ex = Math.max(0, Math.min(win.workW, endPt.x));
        const ey = Math.max(0, Math.min(win.workH, endPt.y));
        const lastP = rawPts[rawPts.length - 1];
        if (Math.hypot(ex - lastP[0], ey - lastP[1]) >= 0.4) {
          rawPts.push([ex, ey]);
        }
      }
      if (win && rawPts.length >= 2 && win.fragments && win.fragments.length > 0) {
        const snapTol = Math.max(16, Math.min(34, 22 / Math.max(0.25, state.zoom)));
        const hit = GeoSeg.findAndReshapeFragment(win.fragments, rawPts, win.workW, win.workH, snapTol);
        if (hit && hit.result && hit.result.polygon && hit.result.polygon.length >= 3) {
          const otherFrags = win.fragments.filter((_, idx) => idx !== hit.index);
          let sx = 0, sy = 0;
          for (const pt of hit.result.polygon) { sx += pt[0]; sy += pt[1]; }
          sx /= hit.result.polygon.length; sy /= hit.result.polygon.length;

          const clipped = otherFrags.length > 0
            ? GeoSeg.clipNewFragmentAgainstLocked(hit.result.polygon, otherFrags, win.workW, win.workH, sx, sy, 45)
            : hit.result.polygon;

          if (clipped && clipped.length >= 3) {
            pushUndo(win);
            win.fragments[hit.index].polygon = clipped;
            win.fragments[hit.index].touchEdge = clipped.some(
              (pt) => pt[0] <= 1.5 || pt[0] >= win.workW - 1.5 || pt[1] <= 1.5 || pt[1] >= win.workH - 1.5
            );
            finalizeWindowFragments(win);
            updateUI();
            if (hit.result.newArea > hit.result.oldArea * 1.005) {
              setStatus('Bentuk poligon diperluas.');
            } else if (hit.result.newArea < hit.result.oldArea * 0.995) {
              setStatus('Bentuk poligon dikurangi.');
            } else {
              setStatus('Bentuk poligon diperbarui.');
            }
          } else {
            showToast('Reshape dibatalkan karena sepenuhnya menimpa poligon lain.');
          }
        } else {
          showToast('Goreskan garis melintasi tepi poligon yang ingin diubah bentuknya.');
        }
      }
      renderCanvas();
    } else if (mode === 'penOutline') {
      const win = getActiveWindow();
      const rawPts = state.activeStrokePts;
      state.activeStrokePts = [];
      if (win && rawPts.length >= 3) {
        // Connect end point straight to start point to close polygon (WYSIWYG — zero post-release warp!)
        const res = GeoSeg.finalizeFreehandOutline(rawPts, win.workW, win.workH);
        if (res && res.polygon && res.polygon.length >= 3) {
          // Existing fragments are LOCKED (never modified!) — ONLY this newly drawn fragment clips if it overlaps them!
          let sx = 0, sy = 0;
          for (const pt of res.polygon) { sx += pt[0]; sy += pt[1]; }
          sx /= res.polygon.length; sy /= res.polygon.length;

          const clipped = GeoSeg.clipNewFragmentAgainstLocked(
            res.polygon,
            win.fragments,
            win.workW,
            win.workH,
            sx,
            sy,
            45
          );
          if (clipped && clipped.length >= 3) {
            pushUndo(win);
            win.fragments.push({
              id: uid(),
              polygon: clipped,
              touchEdge: res.touchEdge,
              source: 'manual'
            });
            finalizeWindowFragments(win);
            updateUI();
            setStatus('1 fragmen ditambahkan.');
          } else {
            showToast('Garis berada sepenuhnya di dalam fragmen yang sudah terkunci.');
          }
        }
      }
      renderCanvas();
    } else if (mode === 'brushErase') {
      const win = getActiveWindow();
      const stroke = state.activeStrokePts;
      state.activeStrokePts = [];
      if (win && stroke.length >= 1 && win.fragments.length > 0) {
        pushUndo(win);
        win.fragments = GeoSeg.eraseStrokeFromFragments(
          win.fragments,
          stroke,
          state.params.brushSize,
          win.workW,
          win.workH
        );
        finalizeWindowFragments(win);
        updateUI();
      }
      renderCanvas();
    } else if (mode === 'brushExclude') {
      renderCanvas();
    }
  });

  el.mainCanvas.addEventListener('wheel', (e) => {
    if (!getActivePhoto()) return;
    e.preventDefault();
    const rect = el.mainCanvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
    zoomAt(sx, sy, factor);
  }, { passive: false });

  function zoomAt(sx, sy, factor) {
    const newZoom = Math.max(0.08, Math.min(12, state.zoom * factor));
    const ratio = newZoom / state.zoom;
    state.panX = sx - (sx - state.panX) * ratio;
    state.panY = sy - (sy - state.panY) * ratio;
    state.zoom = newZoom;
    updateZoomLabels();
    renderCanvas();
  }

  function zoomCenter(factor) {
    const rect = el.canvasStage.getBoundingClientRect();
    zoomAt(rect.width / 2, rect.height / 2, factor);
  }

  /* ==================== UI RENDERING & SYNC ==================== */
  function updateUI() {
    el.photoCount.textContent = state.photos.length;

    renderPhotoList();
    updateSetupSidebar();
    updateDelineateSidebar();
  }

  function renderPhotoList() {
    el.photoList.innerHTML = '';
    for (const p of state.photos) {
      const card = document.createElement('div');
      card.className = 'photo-card' + (p.id === state.activePhotoId ? ' active' : '');

      const singleWin = p.windows.length === 1 ? p.windows[0] : null;
      let pctInlineHtml = '';
      if (singleWin) {
        pctInlineHtml = singleWin.processed
          ? `<div class="photo-pct-inline">${singleWin.stats.fragPct.toFixed(2)}%</div>`
          : `<div class="photo-pct-inline pending">—</div>`;
      }

      const top = document.createElement('div');
      top.className = 'photo-card-top';
      top.innerHTML = `
        <img class="photo-thumb" src="${p.thumbUrl}" alt="" />
        <div class="photo-meta">
          <div class="photo-name" title="${escapeHtml(p.fileName)}">${escapeHtml(p.fileName)}</div>
          ${pctInlineHtml}
        </div>
      `;
      top.addEventListener('click', () => {
        state.activePhotoId = p.id;
        state.activeWindowId = p.windows[0] ? p.windows[0].id : null;
        state.workPreviewCanvas = null;
        state.workPreviewWinId = null;
        if (state.step === 'delineate' && p.windows.length === 0) {
          switchStep('setup');
          return;
        }
        updateUI();
        fitCanvasToStage();
        renderCanvas();
      });
      card.appendChild(top);

      if (p.windows.length > 1) {
        const wlist = document.createElement('div');
        wlist.className = 'photo-windows-mini';
        for (const w of p.windows) {
          const pill = document.createElement('div');
          pill.className = 'win-pill' + (p.id === state.activePhotoId && w.id === state.activeWindowId ? ' active' : '');
          const pctHtml = w.processed
            ? `<span class="pct">${w.stats.fragPct.toFixed(2)}%</span>`
            : `<span class="pct pending">—</span>`;
          pill.innerHTML = `<span>${escapeHtml(w.label)}</span>${pctHtml}`;
          pill.addEventListener('click', (ev) => {
            ev.stopPropagation();
            state.activePhotoId = p.id;
            state.activeWindowId = w.id;
            state.workPreviewCanvas = null;
            state.workPreviewWinId = null;
            if (state.step === 'results') switchStep('delineate');
            else {
              updateUI();
              fitCanvasToStage();
              renderCanvas();
            }
          });
          wlist.appendChild(pill);
        }
        card.appendChild(wlist);
      }

      el.photoList.appendChild(card);
    }
  }

  function updateSetupSidebar() {
    const p = getActivePhoto();
    const hasPhotos = state.photos.length > 0;
    const allWins = getAllWindowsFlat();

    el.inputStaName.disabled = !p;
    el.btnAddWindow.disabled = !p;
    el.btnFullCrop.disabled = !p;
    el.btnAllFullCrop.disabled = !hasPhotos;
    el.btnGoDelineate.disabled = allWins.length === 0;

    if (!p) {
      el.inputStaName.value = '';
      el.setupWindowList.innerHTML = '<span style="color:var(--text-muted);font-size:12px;">Upload foto dulu untuk memasang window.</span>';
      el.btnDeleteWindow.disabled = true;
      el.btnDeleteWindowTop.disabled = true;
      el.btnUndoSetup.disabled = true;
      el.btnRedoSetup.disabled = true;
      return;
    }

    el.btnUndoSetup.disabled = !p.setupUndoStack || p.setupUndoStack.length === 0;
    el.btnRedoSetup.disabled = !p.setupRedoStack || p.setupRedoStack.length === 0;

    if (document.activeElement !== el.inputStaName) el.inputStaName.value = p.staName;

    // Sync Scale Tilt Correction UI for this photo
    const hasScaleLine = !!p.scaleLine;
    const tilt = p.scaleTiltDeg || 0;
    const factor = 1 / Math.max(0.5, Math.cos((tilt * Math.PI) / 180));
    el.inputScaleTilt.disabled = !hasScaleLine;
    el.btnEstimateTilt.disabled = !hasScaleLine;
    el.btnLockBoxAs1m.disabled = p.windows.length === 0;
    el.inputScaleTilt.value = tilt;
    el.valScaleTilt.textContent = `${tilt}° (×${factor.toFixed(2)})`;

    if (p.pxPerM) {
      const mmPerPxOrig = 1000 / p.pxPerM;
      el.scaleInfoBox.innerHTML = `
        <div class="info-box">
          <strong>Skala:</strong> ${Math.round(p.pxPerM)} px/m${tilt > 0 ? ` (${tilt}°)` : ''} · <strong>${mmPerPxOrig.toFixed(2)} mm/px</strong>
          ${mmPerPxOrig > 1.2 ? '<br/><span style="color:var(--yellow-text);">Jarak foto agak jauh untuk batas 2 mm.</span>' : ''}
        </div>
      `;
    } else {
      el.scaleInfoBox.innerHTML = `
        <div class="warn-box">
          Belum dikalibrasi. Gunakan <strong>Skala</strong> atau <strong>Penuh 1×1 m</strong>.
        </div>
      `;
    }

    el.setupWindowList.innerHTML = '';
    el.btnDeleteWindow.disabled = p.windows.length === 0;
    el.btnDeleteWindowTop.disabled = p.windows.length === 0;
    if (p.windows.length === 0) {
      el.setupWindowList.innerHTML = '<span style="color:var(--text-muted);font-size:12px;">Belum ada window di foto ini.</span>';
    } else {
      for (const w of p.windows) {
        const div = document.createElement('div');
        div.className = 'win-pill' + (w.id === state.activeWindowId ? ' active' : '');
        div.innerHTML = `<span><strong>${escapeHtml(w.label)}</strong> (${w.sizeM}×${w.sizeM} m)</span><span>${w.processed ? w.stats.fragPct.toFixed(2) + '%' : 'Siap'}</span>`;
        div.addEventListener('click', () => {
          state.activeWindowId = w.id;
          updateUI();
          renderCanvas();
        });
        el.setupWindowList.appendChild(div);
      }
    }
  }

  function syncColorPickerUI(colorHex) {
    const norm = (colorHex || '#FFE600').toUpperCase();
    el.customLineColor.value = norm;
    el.colorSwatches.querySelectorAll('.swatch').forEach((sw) => {
      sw.classList.toggle('active', sw.dataset.color.toUpperCase() === norm);
    });
  }

  function updateDelineateSidebar() {
    const p = getActivePhoto();
    const win = getActiveWindow();

    updateYoloStatusUI();

    if (!p || !win) {
      el.delWinTitle.textContent = 'Hasil Window';
      el.kpiFragPct.textContent = '—';
      el.kpiMatPct.textContent = '—';
      el.btnUndo.disabled = true;
      el.btnRedo.disabled = true;
      return;
    }

    // Sync color picker AND line thickness slider to THIS window's own independent style!
    syncColorPickerUI(getWindowColor(win));
    const curW = getWindowLineWidth(win);
    el.paramLineWidth.value = curW;
    el.valLineWidth.textContent = curW;

    el.delWinTitle.textContent = `${p.staName} — ${win.label}`;
    el.kpiMinMm.textContent = state.params.minDiamMm.toFixed(1);
    el.btnUndo.disabled = !win.undoStack || win.undoStack.length === 0;
    el.btnRedo.disabled = !win.redoStack || win.redoStack.length === 0;

    if (win.processed && win.stats) {
      el.delScaleBadge.textContent = `${win.mmPerPx.toFixed(2)} mm/px`;
      el.kpiFragPct.textContent = win.stats.fragPct.toFixed(2) + '%';
      el.kpiMatPct.textContent = win.stats.matrixPct.toFixed(2) + '%';

      if (win.mmPerPx > 1.15) {
        el.resWarning.classList.remove('hidden');
        el.resWarning.innerHTML = `Skala foto ini <strong>${win.mmPerPx.toFixed(2)} mm/px</strong> — butiran sangat kecil (~2 mm) hanya selebar ~${(2 / win.mmPerPx).toFixed(1)} px di foto aslinya.`;
      } else {
        el.resWarning.classList.add('hidden');
      }
    } else {
      el.delScaleBadge.textContent = 'Belum diproses';
      el.kpiFragPct.textContent = '—';
      el.kpiMatPct.textContent = '—';
      el.resWarning.classList.add('hidden');
    }
  }

  /* ==================== TAB 3: RESULTS TABLE & EXPORT GALLERY ==================== */
  function buildDetailRows() {
    return getAllWindowsFlat().map(({ photo, win }) => ({
      photo,
      win,
      staName: photo.staName,
      winLabel: win.label,
      fileName: photo.fileName,
      sizeM: win.sizeM || 1,
      mmPerPx: win.mmPerPx || 0,
      minDiamMm: state.params.minDiamMm,
      processed: win.processed,
      count: win.stats ? win.stats.count : 0,
      edgeCount: win.stats ? win.stats.edgeCount : 0,
      fragPct: win.stats ? win.stats.fragPct : 0,
      matrixPct: win.stats ? win.stats.matrixPct : 100
    }));
  }

  function renderResultsView() {
    const rows = buildDetailRows();
    const processedRows = rows.filter((r) => r.processed);
    const staSummary = GeoExport.computeSTASummary(rows);

    const hasExport = processedRows.length > 0;
    el.btnPreviewAll.disabled = !hasExport;
    el.btnExportZip.disabled = !hasExport;
    el.btnExportXlsx.disabled = !hasExport;
    el.btnExportCsv.disabled = !hasExport;
    state.previewItems = processedRows;

    // 1. STA Averages Table
    el.staSummaryCount.textContent = `${staSummary.length} STA`;
    const tbody1 = el.tableSTASummary.querySelector('tbody');
    tbody1.innerHTML = '';

    if (staSummary.length === 0) {
      tbody1.innerHTML = '<tr><td colspan="7" style="text-align:center;color:var(--text-muted);padding:18px;">Belum ada window yang diproses. Klik <strong>Proses Semua</strong> di kanan atas.</td></tr>';
    } else {
      for (const s of staSummary) {
        const tr = document.createElement('tr');
        if (s.windowCount > 1) tr.className = 'avg-row';
        tr.innerHTML = `
          <td><strong>${escapeHtml(s.staName)}</strong> ${s.windowCount > 1 ? '<span class="sta-badge" style="margin-left:5px;">Rata-rata</span>' : ''}</td>
          <td class="num">${s.windowCount}</td>
          <td class="num val-frag">${s.meanFrag.toFixed(2)}%</td>
          <td class="num val-mat">${s.meanMat.toFixed(2)}%</td>
          <td class="num">${s.windowCount > 1 ? `${s.minFrag.toFixed(2)}% – ${s.maxFrag.toFixed(2)}%` : '—'}</td>
          <td class="num">${s.windowCount > 1 ? s.stdFrag.toFixed(2) + '%' : '—'}</td>
          <td class="num">${s.totalCount}</td>
        `;
        tbody1.appendChild(tr);
      }
    }

    // 2. Per-Window Detail Table
    el.winDetailCount.textContent = `${processedRows.length} / ${rows.length} Window Selesai`;
    const tbody2 = el.tableWinDetail.querySelector('tbody');
    tbody2.innerHTML = '';

    if (rows.length === 0) {
      tbody2.innerHTML = '<tr><td colspan="10" style="text-align:center;color:var(--text-muted);padding:18px;">Belum ada data window screening.</td></tr>';
    } else {
      for (const r of rows) {
        const tr = document.createElement('tr');
        tr.innerHTML = `
          <td><strong>${escapeHtml(r.staName)}</strong></td>
          <td>${escapeHtml(r.winLabel)}</td>
          <td style="color:var(--text-secondary);">${escapeHtml(r.fileName)}</td>
          <td class="num">${r.sizeM}×${r.sizeM} m</td>
          <td class="num">${r.processed ? r.mmPerPx.toFixed(2) : '—'}</td>
          <td class="num">${r.processed ? r.count : '—'}</td>
          <td class="num">${r.processed ? r.edgeCount : '—'}</td>
          <td class="num val-frag">${r.processed ? r.fragPct.toFixed(2) + '%' : 'Belum'}</td>
          <td class="num val-mat">${r.processed ? r.matrixPct.toFixed(2) + '%' : '—'}</td>
          <td class="num">
            ${r.processed ? '<button class="btn btn-accent btn-sm act-preview">Preview</button> ' : ''}
            <button class="btn btn-ghost btn-sm act-edit">Edit</button>
            ${r.processed ? '<button class="btn btn-sm act-save">Simpan</button>' : ''}
          </td>
        `;
        const btnPrev = tr.querySelector('.act-preview');
        if (btnPrev) {
          btnPrev.addEventListener('click', () => {
            const pIdx = processedRows.findIndex((x) => x.win.id === r.win.id);
            openPreviewModal(Math.max(0, pIdx));
          });
        }
        tr.querySelector('.act-edit').addEventListener('click', () => {
          state.activePhotoId = r.photo.id;
          state.activeWindowId = r.win.id;
          switchStep('delineate');
        });
        const btnSave = tr.querySelector('.act-save');
        if (btnSave) btnSave.addEventListener('click', () => openSaveModal(r.photo, r.win));
        tbody2.appendChild(tr);
      }
    }

    // 3. Gallery of Delineated Photos (Clean: STA + file name + Preview button only!)
    el.resultsGallery.innerHTML = '';
    for (let idx = 0; idx < processedRows.length; idx++) {
      const r = processedRows[idx];
      const card = document.createElement('div');
      card.className = 'gallery-card';
      const rendered = GeoExport.renderDelineatedCanvas(r.photo, r.win, state.style);
      const previewUrl = rendered.toDataURL('image/jpeg', 0.85);

      card.innerHTML = `
        <img src="${previewUrl}" alt="${escapeHtml(r.staName)} ${escapeHtml(r.winLabel)}" title="Klik untuk Preview" />
        <div class="gallery-body">
          <div class="gallery-title">
            <span>${escapeHtml(r.staName)} — ${escapeHtml(r.winLabel)}</span>
          </div>
          <div style="font-size:11.5px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(r.fileName)}">${escapeHtml(r.fileName)}</div>
          <button class="btn btn-accent btn-sm btn-block gal-prev" style="margin-top:4px;">Preview</button>
        </div>
      `;

      const openIdx = idx;
      card.querySelector('img').addEventListener('click', () => openPreviewModal(openIdx));
      card.querySelector('.gal-prev').addEventListener('click', () => openPreviewModal(openIdx));
      el.resultsGallery.appendChild(card);
    }
  }

  /* ==================== FULL-SIZE EXPORT PREVIEW LIGHTBOX (WITH ZOOM & PAN) ==================== */
  let previewZoom = 1;
  let previewPanX = 0;
  let previewPanY = 0;
  let previewDragging = false;
  let previewDragStart = { x: 0, y: 0, panX: 0, panY: 0 };

  function applyPreviewTransform() {
    if (previewZoom <= 1) {
      previewZoom = 1;
      previewPanX = 0;
      previewPanY = 0;
    }
    el.previewImg.style.transform = `translate(${previewPanX}px, ${previewPanY}px) scale(${previewZoom})`;
    el.previewZoomLabel.textContent = `${Math.round(previewZoom * 100)}%`;
    el.previewViewport.style.cursor = previewZoom > 1 ? (previewDragging ? 'grabbing' : 'grab') : 'zoom-in';
  }

  function setPreviewZoom(newZoom, pivotClientX, pivotClientY) {
    const oldZoom = previewZoom;
    const clamped = Math.max(1, Math.min(8, newZoom));
    if (clamped <= 1) {
      previewZoom = 1;
      previewPanX = 0;
      previewPanY = 0;
    } else if (pivotClientX != null && pivotClientY != null) {
      const rect = el.previewViewport.getBoundingClientRect();
      const cx = pivotClientX - (rect.left + rect.width / 2);
      const cy = pivotClientY - (rect.top + rect.height / 2);
      const ratio = clamped / oldZoom;
      previewPanX = cx - (cx - previewPanX) * ratio;
      previewPanY = cy - (cy - previewPanY) * ratio;
      previewZoom = clamped;
    } else {
      const ratio = clamped / oldZoom;
      previewPanX *= ratio;
      previewPanY *= ratio;
      previewZoom = clamped;
    }
    applyPreviewTransform();
  }

  function resetPreviewZoom() {
    previewZoom = 1;
    previewPanX = 0;
    previewPanY = 0;
    previewDragging = false;
    el.previewViewport.classList.remove('dragging');
    applyPreviewTransform();
  }

  function openPreviewModal(index) {
    if (!state.previewItems || state.previewItems.length === 0) return;
    state.previewIdx = Math.max(0, Math.min(state.previewItems.length - 1, index));
    renderPreviewModal();
    el.previewModal.classList.add('show');
  }

  function closePreviewModal() {
    el.previewModal.classList.remove('show');
    resetPreviewZoom();
  }

  function renderPreviewModal() {
    const items = state.previewItems;
    if (!items || items.length === 0) return;
    const r = items[state.previewIdx];
    resetPreviewZoom();

    const rendered = GeoExport.renderDelineatedCanvas(r.photo, r.win, state.style);
    el.previewImg.src = rendered.toDataURL('image/png');
    el.previewTitle.innerHTML = `${escapeHtml(r.staName)} — ${escapeHtml(r.winLabel)} <span style="font-size:12px;color:var(--text-muted);font-weight:500;">(${escapeHtml(r.fileName)})</span>`;
    el.previewStats.innerHTML = `Fragmen: <strong class="val-frag">${r.fragPct.toFixed(2)}%</strong> &nbsp;|&nbsp; Matriks: <strong class="val-mat">${r.matrixPct.toFixed(2)}%</strong>`;
    el.previewCounter.textContent = `${state.previewIdx + 1} / ${items.length}`;
    el.previewDimInfo.textContent = `${rendered.width} × ${rendered.height} px`;
    el.btnPreviewPrev.disabled = state.previewIdx <= 0;
    el.btnPreviewNext.disabled = state.previewIdx >= items.length - 1;
  }

  function safeFilePart(s) {
    return String(s || 'STA').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  }

  /* ==================== SAVE FORMAT DIALOG (PNG / JPG / SVG / TIFF) ==================== */
  let saveTarget = null;

  function openSaveModal(photo, win) {
    if (!photo || !win) return;
    saveTarget = { photo, win };
    el.saveModalSub.textContent = `${photo.staName} — ${win.label} (${photo.fileName})`;
    el.saveModal.classList.add('show');
  }

  function closeSaveModal() {
    el.saveModal.classList.remove('show');
    saveTarget = null;
  }

  async function downloadSinglePNG(photo, win) {
    const name = `${safeFilePart(photo.staName)}_${safeFilePart(win.label)}_delineasi.png`;
    const pick = await GeoExport.pickSaveHandle(name);
    if (pick.cancelled) return;
    const canvas = GeoExport.renderDelineatedCanvas(photo, win, state.style);
    const bytes = await GeoExport.canvasToUint8Png(canvas);
    const res = await GeoExport.triggerDownload(new Blob([bytes], { type: 'image/png' }), name, pick.handle);
    if (res && res.saved) showToast(`Tersimpan: ${res.name}`);
  }

  async function downloadSingleJPG(photo, win) {
    const name = `${safeFilePart(photo.staName)}_${safeFilePart(win.label)}_delineasi.jpg`;
    const pick = await GeoExport.pickSaveHandle(name);
    if (pick.cancelled) return;
    const canvas = GeoExport.renderDelineatedCanvas(photo, win, state.style);
    const bytes = await GeoExport.canvasToUint8Jpg(canvas, 0.94);
    const res = await GeoExport.triggerDownload(new Blob([bytes], { type: 'image/jpeg' }), name, pick.handle);
    if (res && res.saved) showToast(`Tersimpan: ${res.name}`);
  }

  async function downloadSingleSVG(photo, win) {
    const name = `${safeFilePart(photo.staName)}_${safeFilePart(win.label)}_delineasi.svg`;
    const pick = await GeoExport.pickSaveHandle(name);
    if (pick.cancelled) return;
    const svg = GeoExport.buildSVG(photo, win, state.style);
    const res = await GeoExport.triggerDownload(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), name, pick.handle);
    if (res && res.saved) showToast(`Tersimpan: ${res.name}`);
  }

  async function downloadSingleTIFF(photo, win) {
    const name = `${safeFilePart(photo.staName)}_${safeFilePart(win.label)}.tif`;
    const pick = await GeoExport.pickSaveHandle(name);
    if (pick.cancelled) return;
    const tifBytes = GeoExport.buildWindowMaskTIFF(photo, win);
    const res = await GeoExport.triggerDownload(new Blob([tifBytes], { type: 'image/tiff' }), name, pick.handle);
    if (res && res.saved) showToast(`Tersimpan: ${res.name}`);
  }

  async function downloadExcel() {
    const name = 'Rekap_Window_Screening.xlsx';
    const pick = await GeoExport.pickSaveHandle(name);
    if (pick.cancelled) return;
    const rows = buildDetailRows();
    const summary = GeoExport.computeSTASummary(rows);
    const bytes = GeoExport.buildXLSX(rows, summary);
    const res = await GeoExport.triggerDownload(
      new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
      name,
      pick.handle
    );
    if (res && res.saved) showToast(`Tersimpan: ${res.name}`);
  }

  async function downloadCSV() {
    const name = 'Rekap_Window_Screening.csv';
    const pick = await GeoExport.pickSaveHandle(name);
    if (pick.cancelled) return;
    const rows = buildDetailRows();
    const summary = GeoExport.computeSTASummary(rows);
    const csv = GeoExport.buildCSV(rows, summary);
    const res = await GeoExport.triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), name, pick.handle);
    if (res && res.saved) showToast(`Tersimpan: ${res.name}`);
  }

  async function downloadAllZip() {
    const rows = buildDetailRows();
    const processed = rows.filter((r) => r.processed);
    if (processed.length === 0) return;

    const zipName = 'GeoScreen_Hasil_Window_Screening.zip';
    const pick = await GeoExport.pickSaveHandle(zipName);
    if (pick.cancelled) return;

    const summary = GeoExport.computeSTASummary(rows);
    const zipEntries = [];

    showProgress('Menyiapkan Paket Export ZIP...', `0 / ${processed.length} foto`, 0);
    await nextTick();

    const usedNames = new Set();
    for (let i = 0; i < processed.length; i++) {
      const r = processed[i];
      showProgress('Merender Foto Asli + Kotak Window...', `${r.staName} — ${r.winLabel} (${i + 1}/${processed.length})`, ((i + 1) / (processed.length + 1)) * 100);
      await nextTick();

      const canvas = GeoExport.renderDelineatedCanvas(r.photo, r.win, state.style);
      const pngBytes = await GeoExport.canvasToUint8Png(canvas);
      const tifBytes = GeoExport.buildWindowMaskTIFF(r.photo, r.win);

      let basePart = `${safeFilePart(r.staName)}_${safeFilePart(r.winLabel)}`;
      let fname = `foto_delineasi/${basePart}_delineasi.png`;
      let dup = 2;
      while (usedNames.has(fname)) {
        basePart = `${safeFilePart(r.staName)}_${safeFilePart(r.winLabel)}_${dup}`;
        fname = `foto_delineasi/${basePart}_delineasi.png`;
        dup++;
      }
      usedNames.add(fname);
      zipEntries.push({ name: fname, data: pngBytes });
      zipEntries.push({ name: `masker_tiff/${basePart}.tif`, data: tifBytes });
    }

    zipEntries.push({ name: 'Rekap_Window_Screening.xlsx', data: GeoExport.buildXLSX(rows, summary) });
    zipEntries.push({ name: 'Rekap_Window_Screening.csv', data: new TextEncoder().encode(GeoExport.buildCSV(rows, summary)) });

    showProgress('Mengemas ZIP...', 'Menyelesaikan arsip...', 98);
    await nextTick();
    const zipBytes = GeoExport.createZip(zipEntries);
    hideProgress();

    const res = await GeoExport.triggerDownload(new Blob([zipBytes], { type: 'application/zip' }), zipName, pick.handle);
    if (res && res.saved) showToast(`Tersimpan: ${res.name}`);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /* ==================== EVENT WIRING ==================== */
  el.tabSetup.addEventListener('click', () => switchStep('setup'));
  el.tabDelineate.addEventListener('click', () => switchStep('delineate'));
  el.tabResults.addEventListener('click', () => switchStep('results'));

  // Upload
  el.uploadZone.addEventListener('click', () => el.fileInput.click());
  el.btnEmptyUpload.addEventListener('click', () => el.fileInput.click());
  el.fileInput.addEventListener('change', (e) => {
    if (e.target.files && e.target.files.length > 0) {
      handleFiles(e.target.files);
      e.target.value = '';
    }
  });
  el.uploadZone.addEventListener('dragover', (e) => { e.preventDefault(); el.uploadZone.classList.add('drag-over'); });
  el.uploadZone.addEventListener('dragleave', () => el.uploadZone.classList.remove('drag-over'));
  el.uploadZone.addEventListener('drop', (e) => {
    e.preventDefault();
    e.stopPropagation();
    el.uploadZone.classList.remove('drag-over');
    el.dropOverlay.classList.remove('show');
    dragDepth = 0;
    if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
  });

  // GLOBAL FULL-WINDOW DRAG & DROP (Drop photos ANYWHERE on the app window!)
  let dragDepth = 0;
  function hasDraggedFiles(e) {
    return e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  }
  window.addEventListener('dragenter', (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepth++;
    el.dropOverlay.classList.add('show');
  });
  window.addEventListener('dragover', (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  window.addEventListener('dragleave', (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) el.dropOverlay.classList.remove('show');
  });
  window.addEventListener('drop', (e) => {
    if (!hasDraggedFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.classList.remove('show');
    el.uploadZone.classList.remove('drag-over');
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      handleFiles(e.dataTransfer.files);
    }
  });

  el.btnClearAll.addEventListener('click', () => {
    if (state.photos.length === 0) return;
    if (!confirm('Hapus semua foto & hasil window screening saat ini?')) return;
    state.photos = [];
    state.activePhotoId = null;
    state.activeWindowId = null;
    state.fewShotSamples = [];
    state.fewShotModel = null;
    switchStep('setup');
    updateUI();
    renderCanvas();
  });

  // Setup tools
  el.toolScale.addEventListener('click', () => setSetupTool('scale'));
  el.toolWindow.addEventListener('click', () => setSetupTool('window'));
  el.toolPanSetup.addEventListener('click', () => setSetupTool('pan'));
  el.btnAddWindow.addEventListener('click', () => {
    const p = getActivePhoto();
    if (!p) return;
    pushSetupUndo(p);
    addExtraWindow(p);
  });
  el.btnDeleteWindow.addEventListener('click', deleteActiveWindow);
  el.btnDeleteWindowTop.addEventListener('click', deleteActiveWindow);
  el.btnUndoSetup.addEventListener('click', performSetupUndo);
  el.btnRedoSetup.addEventListener('click', performSetupRedo);
  el.btnFullCrop.addEventListener('click', () => {
    const p = getActivePhoto();
    if (!p) return;
    pushSetupUndo(p);
    setFullImageAsWindow(p);
    setSetupTool('window');
    updateUI();
    renderCanvas();
    showToast(`Kotak ${el.inputWindowM.value}×${el.inputWindowM.value} m disesuaikan ke sisi terpendek foto ${p.staName}.`);
  });
  el.btnAllFullCrop.addEventListener('click', () => {
    if (state.photos.length === 0) return;
    for (const p of state.photos) {
      pushSetupUndo(p);
      setFullImageAsWindow(p);
    }
    setSetupTool('window');
    updateUI();
    renderCanvas();
    showToast(`Semua ${state.photos.length} foto dibuatkan kotak ${el.inputWindowM.value}×${el.inputWindowM.value} m sesuai sisi terpendek!`);
  });
  el.inputStaName.addEventListener('input', () => {
    const p = getActivePhoto();
    if (!p) return;
    p.staName = el.inputStaName.value.trim() || 'STA';
    renderPhotoList();
    renderCanvas();
  });
  el.inputScaleCm.addEventListener('change', () => {
    const p = getActivePhoto();
    if (p && p.scaleLine) {
      pushSetupUndo(p);
      applyScaleLine(p, p.scaleLine.x1, p.scaleLine.y1, p.scaleLine.x2, p.scaleLine.y2, Number(el.inputScaleCm.value) || 100);
    }
  });
  el.inputWindowM.addEventListener('change', () => {
    const p = getActivePhoto();
    if (p && p.scaleLine) {
      pushSetupUndo(p);
      applyScaleLine(p, p.scaleLine.x1, p.scaleLine.y1, p.scaleLine.x2, p.scaleLine.y2, p.scaleLine.cm);
    }
  });

  // Scale Foreshortening Tilt Correction (1 undo step per slider drag!)
  let tiltDragCaptured = false;
  el.inputScaleTilt.addEventListener('pointerdown', () => {
    tiltDragCaptured = false;
  });
  el.inputScaleTilt.addEventListener('input', () => {
    const p = getActivePhoto();
    if (!p || !p.scaleLine) return;
    if (!tiltDragCaptured) {
      pushSetupUndo(p);
      tiltDragCaptured = true;
    }
    const deg = Number(el.inputScaleTilt.value) || 0;
    applyScaleLine(p, p.scaleLine.x1, p.scaleLine.y1, p.scaleLine.x2, p.scaleLine.y2, p.scaleLine.cm, deg);
  });
  el.inputScaleTilt.addEventListener('change', () => { tiltDragCaptured = false; });

  el.btnEstimateTilt.addEventListener('click', async () => {
    const p = getActivePhoto();
    if (!p || !p.scaleLine) return;
    if (!GeoAI.getSavedKey()) {
      showToast('Masukkan Gemini API Key di kolom bawah tombol ini dulu, atau geser slider manual.');
      el.inputGeminiKeyTab1.focus();
      return;
    }
    showProgress('Koreksi Skala...', `Menganalisis ${p.staName}...`, 45);
    await nextTick();
    try {
      const res = await GeoAI.estimateScaleTilt(p, p.scaleLine);
      hideProgress();
      pushSetupUndo(p);
      applyScaleLine(p, p.scaleLine.x1, p.scaleLine.y1, p.scaleLine.x2, p.scaleLine.y2, p.scaleLine.cm, res.tiltDeg);
      showToast(`Koreksi skala: ${res.tiltDeg}° diterapkan.`);
    } catch (err) {
      hideProgress();
      showToast(`Koreksi gagal: ${err.message}`);
    }
  });

  el.btnLockBoxAs1m.addEventListener('click', () => {
    const p = getActivePhoto();
    const w = getActiveWindow();
    if (!p || !w) return;
    pushSetupUndo(p);
    const sizeM = Number(el.inputWindowM.value) || 1;
    p.pxPerM = w.w / sizeM;
    w.sizeM = sizeM;
    invalidateWindowProcessing(w);
    updateUI();
    renderCanvas();
    showToast(`Kotak dikunci sebagai ${sizeM}×${sizeM} m (${(1000 / p.pxPerM).toFixed(2)} mm/px).`);
  });

  el.btnGoDelineate.addEventListener('click', () => switchStep('delineate'));

  // Zoom controls
  el.btnZoomInSetup.addEventListener('click', () => zoomCenter(1.25));
  el.btnZoomOutSetup.addEventListener('click', () => zoomCenter(0.8));
  el.btnZoomFitSetup.addEventListener('click', () => { fitCanvasToStage(); renderCanvas(); });
  el.btnZoomInDel.addEventListener('click', () => zoomCenter(1.25));
  el.btnZoomOutDel.addEventListener('click', () => zoomCenter(0.8));
  el.btnZoomFitDel.addEventListener('click', () => { fitCanvasToStage(); renderCanvas(); });

  // Delineate QC tools
  el.toolPanDel.addEventListener('click', () => setDelTool('pan'));
  el.toolMagic.addEventListener('click', () => setDelTool('magic'));
  el.toolPenOutline.addEventListener('click', () => setDelTool('penOutline'));
  el.toolEditShape.addEventListener('click', () => setDelTool('editShape'));
  el.toolBrushErase.addEventListener('click', () => setDelTool('brushErase'));
  el.toolDeleteClast.addEventListener('click', () => setDelTool('deleteClast'));
  el.btnUndo.addEventListener('click', performUndo);
  el.btnRedo.addEventListener('click', performRedo);

  const ICO_EYE_ON = '<svg class="ico" viewBox="0 0 24 24"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg><span>Garis ON</span>';
  const ICO_EYE_OFF = '<svg class="ico" viewBox="0 0 24 24"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg><span>Garis OFF</span>';
  el.btnToggleOutline.addEventListener('click', () => {
    state.showOutline = !state.showOutline;
    el.btnToggleOutline.innerHTML = state.showOutline ? ICO_EYE_ON : ICO_EYE_OFF;
    el.btnToggleOutline.classList.toggle('active-accent', state.showOutline);
    renderCanvas();
  });

  // Custom YOLO ONNX controls
  el.paramYoloHighDetail.addEventListener('change', () => { state.params.yoloHighDetail = el.paramYoloHighDetail.checked; });
  el.paramYoloTightness.addEventListener('input', () => {
    state.params.yoloTightness = parseInt(el.paramYoloTightness.value, 10) || 74;
    el.valYoloTightness.textContent = String(state.params.yoloTightness);
  });
  el.btnLoadYoloDefault.addEventListener('click', async () => {
    showProgress('Memuat Model YOLO...', 'Membaca models/rock_clast_yolo.onnx...', 20);
    try {
      await window.GeoYOLO.loadModel(null, (msg, pct) => showProgress('Memuat Model YOLO...', msg, pct || 50));
      hideProgress();
      updateYoloStatusUI();
      showToast('Model YOLO siap digunakan.');
    } catch (err) {
      hideProgress();
      showToast(err.message);
    }
  });
  el.btnLoadYoloFile.addEventListener('click', () => el.yoloFileInput.click());
  el.yoloFileInput.addEventListener('change', async (e) => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    e.target.value = '';
    showProgress('Memuat Model YOLO...', f.name, 20);
    try {
      await window.GeoYOLO.loadModel(f, (msg, pct) => showProgress('Memuat Model YOLO...', msg, pct || 50));
      hideProgress();
      updateYoloStatusUI();
      showToast(`Model ${f.name} siap digunakan.`);
    } catch (err) {
      hideProgress();
      showToast(`Gagal memuat .onnx: ${err.message}`);
    }
  });

  // Gemini API Key ONLY for Tab 1 Scale Tilt Correction
  const initKey = window.GeoAI ? GeoAI.getSavedKey() : '';
  el.inputGeminiKeyTab1.value = initKey;
  el.inputGeminiKeyTab1.addEventListener('input', () => {
    if (window.GeoAI) GeoAI.saveKey(el.inputGeminiKeyTab1.value);
  });

  const bindRange = (inputEl, valEl, key, fmt) => {
    inputEl.addEventListener('input', () => {
      const v = Number(inputEl.value);
      state.params[key] = v;
      valEl.textContent = fmt ? fmt(v) : v;
      if (key === 'brushSize' && usesCustomCircleCursor()) renderCanvas();
    });
  };
  bindRange(el.paramSens, el.valSens, 'sensitivity');
  bindRange(el.paramMinMm, el.valMinMm, 'minDiamMm', (v) => v.toFixed(1) + ' mm');
  bindRange(el.paramStab, el.valStab, 'stabilizer');
  bindRange(el.paramPenStab, el.valPenStab, 'penStabilizer');
  bindRange(el.paramBrush, el.valBrush, 'brushSize');

  el.paramKeepExisting.addEventListener('change', () => { state.params.keepExisting = el.paramKeepExisting.checked; });

  el.btnRunOne.addEventListener('click', async () => {
    const p = getActivePhoto();
    const w = getActiveWindow();
    if (!p || !w) return;

    const title = 'YOLO Mendelineasi...';
    showProgress(title, `${p.staName} — ${w.label}`, 18);
    await nextTick();

    try {
      await runSegmentationOnWindow(p, w, (msg, pct) => {
        showProgress(title, `${p.staName} ${w.label}: ${msg}`, pct || 60);
      });
      hideProgress();
      updateUI();
      renderCanvas();
      showToast(`${p.staName} ${w.label}: Fragmen ${w.stats.fragPct.toFixed(2)}% | Matriks ${w.stats.matrixPct.toFixed(2)}%`);
    } catch (err) {
      hideProgress();
      showToast(`Proses gagal: ${err.message}`);
    }
  });

  el.btnRunAll.addEventListener('click', runBatchAllWindows);

  el.btnClearMask.addEventListener('click', () => {
    const w = getActiveWindow();
    if (!w) return;
    pushUndo(w);
    w.fragments = [];
    finalizeWindowFragments(w);
    updateUI();
    renderCanvas();
    showToast('Semua garis dikosongkan.');
  });

  // PER-WINDOW LINE COLOR (Item 1 — only modifies the active window unless user clicks "Terapkan ke Semua Foto"!)
  function setActiveWindowColor(hexColor) {
    const win = getActiveWindow();
    if (win) {
      win.lineColor = hexColor;
    } else {
      state.style.lineColor = hexColor;
    }
    syncColorPickerUI(hexColor);
    renderPhotoList();
    renderCanvas();
  }

  el.colorSwatches.querySelectorAll('.swatch').forEach((sw) => {
    sw.addEventListener('click', () => setActiveWindowColor(sw.dataset.color));
  });

  el.customLineColor.addEventListener('input', () => setActiveWindowColor(el.customLineColor.value));

  el.btnApplyColorAll.addEventListener('click', () => {
    const win = getActiveWindow();
    const col = getWindowColor(win);
    const lw = getWindowLineWidth(win);
    state.style.lineColor = col;
    state.style.lineWidth = lw;
    for (const { win: w } of getAllWindowsFlat()) {
      w.lineColor = col;
      w.lineWidth = lw;
    }
    updateUI();
    renderCanvas();
    showToast('Warna & ketebalan garis diterapkan ke semua foto & window!');
  });

  // PER-WINDOW LINE THICKNESS (only modifies the active window unless user clicks "Terapkan ke Semua Foto"!)
  el.paramLineWidth.addEventListener('input', () => {
    const lw = Number(el.paramLineWidth.value);
    const win = getActiveWindow();
    if (win) {
      win.lineWidth = lw;
    } else {
      state.style.lineWidth = lw;
    }
    el.valLineWidth.textContent = lw;
    renderCanvas();
  });

  el.paramFillOp.addEventListener('input', () => {
    state.style.fillOpacity = Number(el.paramFillOp.value);
    el.valFillOp.textContent = state.style.fillOpacity + '%';
    renderCanvas();
  });

  el.paramExportFull.addEventListener('change', () => {
    state.style.exportFullPhoto = el.paramExportFull.checked;
  });

  el.paramShowBadge.addEventListener('change', () => {
    state.style.showBadge = el.paramShowBadge.checked;
  });

  // Export & Preview modal buttons
  el.btnPreviewAll.addEventListener('click', () => openPreviewModal(0));
  el.btnExportZip.addEventListener('click', downloadAllZip);
  el.btnExportXlsx.addEventListener('click', downloadExcel);
  el.btnExportCsv.addEventListener('click', downloadCSV);

  el.btnPreviewClose.addEventListener('click', closePreviewModal);
  el.btnPreviewZoomIn.addEventListener('click', () => setPreviewZoom(previewZoom * 1.3));
  el.btnPreviewZoomOut.addEventListener('click', () => setPreviewZoom(previewZoom / 1.3));
  el.btnPreviewZoomFit.addEventListener('click', resetPreviewZoom);

  el.previewViewport.addEventListener('wheel', (e) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    setPreviewZoom(previewZoom * factor, e.clientX, e.clientY);
  }, { passive: false });

  el.previewViewport.addEventListener('dblclick', (e) => {
    if (previewZoom > 1.05) resetPreviewZoom();
    else setPreviewZoom(2.5, e.clientX, e.clientY);
  });

  el.previewViewport.addEventListener('pointerdown', (e) => {
    if (!e.isPrimary) return;
    if (previewZoom <= 1) return;
    previewDragging = true;
    el.previewViewport.classList.add('dragging');
    el.previewViewport.setPointerCapture(e.pointerId);
    previewDragStart = { x: e.clientX, y: e.clientY, panX: previewPanX, panY: previewPanY };
    applyPreviewTransform();
  });

  el.previewViewport.addEventListener('pointermove', (e) => {
    if (!previewDragging || !e.isPrimary) return;
    previewPanX = previewDragStart.panX + (e.clientX - previewDragStart.x);
    previewPanY = previewDragStart.panY + (e.clientY - previewDragStart.y);
    applyPreviewTransform();
  });

  const endPreviewDrag = (e) => {
    if (!previewDragging || !e.isPrimary) return;
    previewDragging = false;
    el.previewViewport.classList.remove('dragging');
    applyPreviewTransform();
  };
  el.previewViewport.addEventListener('pointerup', endPreviewDrag);
  el.previewViewport.addEventListener('pointercancel', endPreviewDrag);

  el.btnPreviewPrev.addEventListener('click', () => {
    if (state.previewIdx > 0) { state.previewIdx--; renderPreviewModal(); }
  });
  el.btnPreviewNext.addEventListener('click', () => {
    if (state.previewIdx < state.previewItems.length - 1) { state.previewIdx++; renderPreviewModal(); }
  });
  el.btnPreviewSave.addEventListener('click', () => {
    const r = state.previewItems[state.previewIdx];
    if (r) openSaveModal(r.photo, r.win);
  });
  el.btnSaveModalClose.addEventListener('click', closeSaveModal);
  el.saveModal.addEventListener('click', (e) => {
    if (e.target === el.saveModal) closeSaveModal();
  });
  el.btnSaveFmtPng.addEventListener('click', async () => {
    if (!saveTarget) return;
    const { photo, win } = saveTarget;
    closeSaveModal();
    await downloadSinglePNG(photo, win);
  });
  el.btnSaveFmtJpg.addEventListener('click', async () => {
    if (!saveTarget) return;
    const { photo, win } = saveTarget;
    closeSaveModal();
    await downloadSingleJPG(photo, win);
  });
  el.btnSaveFmtSvg.addEventListener('click', () => {
    if (!saveTarget) return;
    const { photo, win } = saveTarget;
    closeSaveModal();
    downloadSingleSVG(photo, win);
  });
  el.btnSaveFmtTif.addEventListener('click', () => {
    if (!saveTarget) return;
    const { photo, win } = saveTarget;
    closeSaveModal();
    downloadSingleTIFF(photo, win);
  });
  el.btnPreviewEdit.addEventListener('click', () => {
    const r = state.previewItems[state.previewIdx];
    closePreviewModal();
    if (r) {
      state.activePhotoId = r.photo.id;
      state.activeWindowId = r.win.id;
      switchStep('delineate');
    }
  });
  el.previewModal.addEventListener('click', (e) => {
    if (e.target === el.previewModal) closePreviewModal();
  });

  // Theme Toggle (Dark Mode / Eye-Comfort Broken-White Light Mode)
  const ICO_SUN = '<svg class="ico" viewBox="0 0 24 24"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
  const ICO_MOON = '<svg class="ico" viewBox="0 0 24 24"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
  function applyTheme(theme) {
    const isLight = theme === 'light';
    document.documentElement.setAttribute('data-theme', isLight ? 'light' : 'dark');
    el.btnThemeToggle.innerHTML = isLight ? ICO_MOON : ICO_SUN;
    el.btnThemeToggle.title = isLight ? 'Ubah ke Dark Mode' : 'Ubah ke Light Mode';
    try { localStorage.setItem('geoscreen_theme', isLight ? 'light' : 'dark'); } catch (_) {}
  }
  const savedTheme = (() => { try { return localStorage.getItem('geoscreen_theme') || 'dark'; } catch (_) { return 'dark'; } })();
  applyTheme(savedTheme);
  el.btnThemeToggle.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'light' ? 'dark' : 'light');
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    if (el.saveModal.classList.contains('show')) {
      if (e.key === 'Escape') { closeSaveModal(); return; }
      return;
    }
    if (el.previewModal.classList.contains('show')) {
      if (e.key === 'Escape') { closePreviewModal(); return; }
      if (e.key === 'ArrowLeft' && state.previewIdx > 0) { state.previewIdx--; renderPreviewModal(); return; }
      if (e.key === 'ArrowRight' && state.previewIdx < state.previewItems.length - 1) { state.previewIdx++; renderPreviewModal(); return; }
      if (e.key === '+' || e.key === '=') { e.preventDefault(); setPreviewZoom(previewZoom * 1.25); return; }
      if (e.key === '-' || e.key === '_') { e.preventDefault(); setPreviewZoom(previewZoom / 1.25); return; }
      if (e.key === '0') { e.preventDefault(); resetPreviewZoom(); return; }
      return;
    }
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    if (e.code === 'Space') {
      state.spaceDown = true;
      updateCursor();
      renderCanvas();
      return;
    }
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    // Undo (Ctrl+Z) & Redo (Ctrl+Y / Ctrl+Shift+Z) for BOTH Tab 1 and Tab 2!
    if (mod && key === 'z' && !e.shiftKey) {
      e.preventDefault();
      if (state.step === 'setup') performSetupUndo();
      else if (state.step === 'delineate') performUndo();
      return;
    }
    if ((mod && key === 'y') || (mod && e.shiftKey && key === 'z')) {
      e.preventDefault();
      if (state.step === 'setup') performSetupRedo();
      else if (state.step === 'delineate') performRedo();
      return;
    }

    // Tab 1 Window Copy (Ctrl+C), Paste (Ctrl+V), & Delete (Del/Backspace)
    if (state.step === 'setup') {
      if (mod && key === 'c') {
        e.preventDefault();
        copyActiveWindow();
        return;
      }
      if (mod && key === 'v') {
        e.preventDefault();
        pasteCopiedWindow();
        return;
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteActiveWindow();
        return;
      }
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') {
      state.spaceDown = false;
      updateCursor();
      renderCanvas();
    }
  });

  window.addEventListener('resize', () => {
    if (state.step !== 'results' && getActivePhoto()) renderCanvas();
  });

  updateUI();
})();
