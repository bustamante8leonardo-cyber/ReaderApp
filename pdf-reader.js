/* Visor PDF V2.1:
   - Navegación con flechas (← / →), touch SOLO para zoom y paneo.
   - Integrado con ReadingTracker (bloques estrictos de 5 min agrupados por carpeta PDF).
*/
const PdfReader = (() => {
  let state = {
    mangaName: '',
    chapter: null,
    pdfDoc: null,
    renderTask: null,
    pageNum: 1,
    totalPages: 1,
    onCloseCallback: null,
    // Estado de zoom/pan
    scale: 1,
    tx: 0,
    ty: 0,
    pinchStartDist: 0,
    pinchStartScale: 1,
    panStartX: 0,
    panStartY: 0,
    panOriginX: 0,
    panOriginY: 0,
    isPanning: false
  };

  const els = {};

  function cacheEls() {
    els.root = document.getElementById('pdf-reader');
    els.backBtn = document.getElementById('pdf-back-btn');
    els.titleBar = document.getElementById('pdf-title-bar');
    els.pageBar = document.getElementById('pdf-page-bar');
    els.stage = document.getElementById('pdf-stage');
    els.layer = document.getElementById('pdf-transform-layer');
    els.canvas = document.getElementById('pdf-canvas');
    els.zoomReset = document.getElementById('pdf-zoom-reset');
    els.loading = document.getElementById('pdf-loading');
    els.prevBtn = document.getElementById('pdf-prev-btn');
    els.nextBtn = document.getElementById('pdf-next-btn');
  }

  function configureWorker() {
    if (typeof pdfjsLib !== 'undefined' && pdfjsLib.GlobalWorkerOptions) {
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    }
  }

  function applyTransform() {
    const stageW = els.stage.clientWidth;
    const stageH = els.stage.clientHeight;
    const maxPanX = Math.max(0, (els.canvas.offsetWidth * state.scale - stageW) / 2 + 24);
    const maxPanY = Math.max(0, (els.canvas.offsetHeight * state.scale - stageH) / 2 + 24);

    if (state.scale <= 1.01) {
      state.tx = 0;
      state.ty = 0;
    } else {
      state.tx = Math.max(-maxPanX, Math.min(maxPanX, state.tx));
      state.ty = Math.max(-maxPanY, Math.min(maxPanY, state.ty));
    }

    els.layer.style.transform = `translate3d(${state.tx}px, ${state.ty}px, 0) scale(${state.scale})`;
    if (state.scale > 1.05) {
      els.zoomReset.textContent = `${state.scale.toFixed(1)}x`;
      els.zoomReset.classList.remove('hidden');
    } else {
      els.zoomReset.classList.add('hidden');
    }
  }

  function resetZoom() {
    state.scale = 1;
    state.tx = 0;
    state.ty = 0;
    applyTransform();
  }

  function updateUI() {
    els.pageBar.textContent = `${state.pageNum} / ${state.totalPages}`;
    els.prevBtn.disabled = state.pageNum <= 1;
    els.nextBtn.disabled = state.pageNum >= state.totalPages;
  }

  async function persistProgress() {
    if (!state.chapter) return;
    state.chapter.lastPage = state.pageNum;
    state.chapter.totalPages = state.totalPages;
    if (state.pageNum >= state.totalPages) {
      state.chapter.isRead = true;
    }
    await LectorDB.saveChapter(state.chapter, null);
  }

  async function renderPage(num) {
    if (!state.pdfDoc) return;
    if (typeof ReadingTracker !== 'undefined') ReadingTracker.recordActivity();
    if (state.renderTask) {
      try { state.renderTask.cancel(); } catch (_) {}
      state.renderTask = null;
    }

    state.pageNum = Math.max(1, Math.min(state.totalPages, num));
    resetZoom();
    updateUI();
    els.loading.classList.remove('hidden');

    try {
      const page = await state.pdfDoc.getPage(state.pageNum);
      const baseViewport = page.getViewport({ scale: 1 });
      const availW = Math.max(200, els.stage.clientWidth - 4);
      const availH = Math.max(200, els.stage.clientHeight - 4);
      const fitScale = Math.min(availW / baseViewport.width, availH / baseViewport.height);

      // Limitar DPR a 2 para cuidar la memoria RAM en dispositivos modestos
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const renderViewport = page.getViewport({ scale: fitScale * dpr });

      els.canvas.width = Math.floor(renderViewport.width);
      els.canvas.height = Math.floor(renderViewport.height);
      els.canvas.style.width = `${Math.floor(baseViewport.width * fitScale)}px`;
      els.canvas.style.height = `${Math.floor(baseViewport.height * fitScale)}px`;

      const ctx = els.canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, els.canvas.width, els.canvas.height);

      const task = page.render({ canvasContext: ctx, viewport: renderViewport });
      state.renderTask = task;
      await task.promise;
      state.renderTask = null;
      await persistProgress();
    } catch (err) {
      if (err && err.name !== 'RenderingCancelledException') {
        console.error('PDF render error:', err);
      }
    } finally {
      els.loading.classList.add('hidden');
    }
  }

  function touchDistance(t1, t2) {
    const dx = t1.clientX - t2.clientX;
    const dy = t1.clientY - t2.clientY;
    return Math.hypot(dx, dy);
  }

  function bindTouchZoom() {
    els.stage.addEventListener('touchstart', (e) => {
      if (typeof ReadingTracker !== 'undefined') ReadingTracker.recordActivity();
      if (e.touches.length === 2) {
        state.isPanning = false;
        state.pinchStartDist = touchDistance(e.touches[0], e.touches[1]);
        state.pinchStartScale = state.scale;
      } else if (e.touches.length === 1 && state.scale > 1.02) {
        state.isPanning = true;
        state.panStartX = e.touches[0].clientX;
        state.panStartY = e.touches[0].clientY;
        state.panOriginX = state.tx;
        state.panOriginY = state.ty;
      }
    }, { passive: false });

    els.stage.addEventListener('touchmove', (e) => {
      e.preventDefault(); // Nunca desplaza la ventana ni pasa página
      if (e.touches.length === 2 && state.pinchStartDist > 0) {
        const dist = touchDistance(e.touches[0], e.touches[1]);
        const nextScale = state.pinchStartScale * (dist / state.pinchStartDist);
        state.scale = Math.max(1, Math.min(4, nextScale));
        applyTransform();
      } else if (e.touches.length === 1 && state.isPanning && state.scale > 1.02) {
        state.tx = state.panOriginX + (e.touches[0].clientX - state.panStartX);
        state.ty = state.panOriginY + (e.touches[0].clientY - state.panStartY);
        applyTransform();
      }
    }, { passive: false });

    els.stage.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) state.pinchStartDist = 0;
      if (e.touches.length === 1 && state.scale > 1.02) {
        state.isPanning = true;
        state.panStartX = e.touches[0].clientX;
        state.panStartY = e.touches[0].clientY;
        state.panOriginX = state.tx;
        state.panOriginY = state.ty;
      } else if (e.touches.length === 0) {
        state.isPanning = false;
      }
    });
  }

  async function close() {
    if (typeof ReadingTracker !== 'undefined') ReadingTracker.stop();
    await persistProgress();
    if (state.renderTask) {
      try { state.renderTask.cancel(); } catch (_) {}
      state.renderTask = null;
    }
    if (state.pdfDoc) {
      try { await state.pdfDoc.destroy(); } catch (_) {}
      state.pdfDoc = null;
    }
    els.root.classList.add('hidden');
    resetZoom();
    if (window.LectorNative && typeof window.LectorNative.syncReaderState === 'function') {
      window.LectorNative.syncReaderState();
    }
    const cb = state.onCloseCallback;
    state.chapter = null;
    state.mangaName = '';
    if (cb) cb();
  }

  function init() {
    cacheEls();
    configureWorker();
    els.backBtn.addEventListener('click', close);
    els.prevBtn.addEventListener('click', () => {
      if (state.pageNum > 1) renderPage(state.pageNum - 1);
    });
    els.nextBtn.addEventListener('click', () => {
      if (state.pageNum < state.totalPages) renderPage(state.pageNum + 1);
    });
    els.zoomReset.addEventListener('click', () => {
      if (typeof ReadingTracker !== 'undefined') ReadingTracker.recordActivity();
      resetZoom();
    });
    bindTouchZoom();
    window.addEventListener('keydown', (e) => {
      if (els.root.classList.contains('hidden') || !state.pdfDoc) return;
      if (e.key === 'ArrowRight' && state.pageNum < state.totalPages) {
        e.preventDefault();
        renderPage(state.pageNum + 1);
      } else if (e.key === 'ArrowLeft' && state.pageNum > 1) {
        e.preventDefault();
        renderPage(state.pageNum - 1);
      }
    });
    let lastW = window.innerWidth;
    let lastH = window.innerHeight;
    window.addEventListener('resize', () => {
      const dw = Math.abs(window.innerWidth - lastW);
      const dh = Math.abs(window.innerHeight - lastH);
      if (dw < 20 && dh < 20) return;
      lastW = window.innerWidth;
      lastH = window.innerHeight;
      if (!els.root.classList.contains('hidden') && state.pdfDoc) {
        renderPage(state.pageNum);
      }
    });
  }

  async function open(mangaName, chapterMeta, onClose) {
    if (typeof pdfjsLib === 'undefined') {
      alert('No se cargó la librería PDF.js. Conectate a internet la primera vez para guardarla.');
      return;
    }
    configureWorker();
    state.mangaName = mangaName || 'PDF';
    state.chapter = { ...chapterMeta };
    state.onCloseCallback = onClose;
    const cleanFileName = (chapterMeta.name || 'Documento').replace(/\.pdf$/i, '');
    els.titleBar.textContent = `${state.mangaName} — ${cleanFileName}`;
    els.pageBar.textContent = '—';
    els.root.classList.remove('hidden');
    els.loading.classList.remove('hidden');
    if (window.LectorNative && typeof window.LectorNative.syncReaderState === 'function') {
      window.LectorNative.syncReaderState();
    }

    try {
      const blob = await LectorDB.getChapterFile(chapterMeta.id);
      if (!blob) throw new Error('No se encontró el archivo PDF guardado.');
      const arrBuf = await blob.arrayBuffer();
      state.pdfDoc = await pdfjsLib.getDocument({ data: arrBuf }).promise;
      state.totalPages = state.pdfDoc.numPages;
      const startPage = Math.max(1, Math.min(state.totalPages, chapterMeta.lastPage || 1));
      await renderPage(startPage);

      if (typeof ReadingTracker !== 'undefined') {
        ReadingTracker.start({
          itemId: chapterMeta.mangaId || chapterMeta.id,
          itemTitle: state.mangaName || cleanFileName,
          type: 'pdf'
        });
      }
    } catch (err) {
      els.loading.classList.add('hidden');
      alert(`Error al abrir el PDF: ${err.message}`);
      close();
    }
  }

  function isOpen() {
    return !!els.root && !els.root.classList.contains('hidden');
  }
  function goNext() {
    if (state.pdfDoc && state.pageNum < state.totalPages) renderPage(state.pageNum + 1);
  }
  function goPrev() {
    if (state.pdfDoc && state.pageNum > 1) renderPage(state.pageNum - 1);
  }

  return { init, open, close, goNext, goPrev, isOpen };
})();
