/* Visor EPUB: paginación por columnas CSS, solo flechas (← / →), sin touch para pasar página */
const EpubReader = (() => {
  const PAGE_GAP = 36;
  let state = {
    bookMeta: null,
    parsed: null,
    chapterIdx: 0,
    pageInChapter: 0,
    totalPagesInChapter: 1,
    colWidth: 320,
    blobUrls: [],
    onCloseCallback: null
  };

  const els = {};

  function cacheEls() {
    els.root = document.getElementById('epub-reader');
    els.titleBar = document.getElementById('epub-title-bar');
    els.progressBar = document.getElementById('epub-progress-bar');
    els.backBtn = document.getElementById('epub-back-btn');
    els.settingsBtn = document.getElementById('epub-settings-btn');
    els.settingsPanel = document.getElementById('epub-settings-panel');
    els.fontSizeVal = document.getElementById('epub-font-size-val');
    els.chapterDebug = document.getElementById('epub-chapter-debug');
    els.viewport = document.getElementById('epub-viewport');
    els.content = document.getElementById('epub-content');
    els.loading = document.getElementById('epub-loading');
    els.prevBtn = document.getElementById('epub-prev-btn');
    els.nextBtn = document.getElementById('epub-next-btn');
  }

  function revokeBlobs() {
    for (const u of state.blobUrls) {
      try { URL.revokeObjectURL(u); } catch (_) {}
    }
    state.blobUrls = [];
  }

  function getLogicalQuizNumber(chapterIdx) {
    if (!state.parsed) return null;
    const ch = state.parsed.chapters[chapterIdx];
    if (!ch || ch.logicalNumber === null) return null;
    const offset = Number(state.bookMeta.quizChapterOffset || 0);
    const num = ch.logicalNumber - offset;
    return num >= 1 ? num : null;
  }

  function markCompleted(chapterNum) {
    if (!chapterNum || chapterNum < 1) return;
    if (!Array.isArray(state.bookMeta.completedChapters)) {
      state.bookMeta.completedChapters = [];
    }
    if (!state.bookMeta.completedChapters.includes(chapterNum)) {
      state.bookMeta.completedChapters.push(chapterNum);
      state.bookMeta.completedChapters.sort((a, b) => a - b);
    }
  }

  function applyPrefs() {
    const prefs = state.bookMeta.readerPrefs || { theme: 'dark', font: 'atkinson', fontSize: 18 };
    state.bookMeta.readerPrefs = prefs;
    els.root.setAttribute('data-theme', prefs.theme);
    els.root.setAttribute('data-font', prefs.font);
    els.content.style.fontSize = `${prefs.fontSize}px`;
    els.fontSizeVal.textContent = `${prefs.fontSize}px`;

    els.settingsPanel.querySelectorAll('[data-epub-theme]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-epub-theme') === prefs.theme);
    });
    els.settingsPanel.querySelectorAll('[data-epub-font]').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-epub-font') === prefs.font);
    });
  }

  function measureAndTransform(keepRatio = null) {
    const vw = els.viewport.clientWidth;
    const vh = els.viewport.clientHeight;
    const padX = 20;
    const padY = 18;
    const colW = Math.max(120, vw - padX * 2);
    const colH = Math.max(120, vh - padY * 2);

    state.colWidth = colW;
    els.content.style.width = `${colW}px`;
    els.content.style.height = `${colH}px`;
    els.content.style.columnWidth = `${colW}px`;
    els.content.style.columnGap = `${PAGE_GAP}px`;

    // Ajustar límite vertical de imágenes al alto de columna
    els.content.querySelectorAll('img, svg').forEach((img) => {
      img.style.maxHeight = `${Math.max(80, colH - 16)}px`;
    });

    const stride = colW + PAGE_GAP;
    let totalCols = Math.max(1, Math.round((els.content.scrollWidth + PAGE_GAP) / stride));
    const marker = els.content.querySelector('.epub-end-marker');
    if (marker) {
      const mRect = marker.getBoundingClientRect();
      const cRect = els.content.getBoundingClientRect();
      const relX = mRect.left - cRect.left;
      if (relX > 1) {
        totalCols = Math.max(totalCols, Math.floor((relX - 1) / stride) + 1);
      }
    }
    state.totalPagesInChapter = totalCols;

    if (keepRatio !== null) {
      const clamped = Math.max(0, Math.min(1, keepRatio));
      state.pageInChapter = Math.min(
        totalCols - 1,
        Math.round(clamped * Math.max(0, totalCols - 1))
      );
    } else if (state.pageInChapter >= totalCols) {
      state.pageInChapter = totalCols - 1;
    }

    const offset = state.pageInChapter * stride;
    els.content.style.transform = `translate3d(${-offset}px, 0, 0)`;

    updateHeaderAndButtons();
  }

  function computePercent() {
    if (!state.parsed) return 0;
    const ch = state.parsed.chapters[state.chapterIdx];
    if (!ch) return 0;
    const pageFrac =
      state.totalPagesInChapter <= 1
        ? 1
        : state.pageInChapter / (state.totalPagesInChapter - 1);
    const isVeryLast =
      state.chapterIdx === state.parsed.chapters.length - 1 &&
      state.pageInChapter === state.totalPagesInChapter - 1;
    if (isVeryLast) return 100;
    const readChars = ch.cumulativeChars + ch.chars * pageFrac;
    return Math.max(0, Math.min(99, Math.round((readChars / state.parsed.totalChars) * 100)));
  }

  function updateHeaderAndButtons() {
    const pct = computePercent();
    els.progressBar.textContent = `${pct}%`;

    const isFirst = state.chapterIdx === 0 && state.pageInChapter === 0;
    const isLast =
      state.parsed &&
      state.chapterIdx === state.parsed.chapters.length - 1 &&
      state.pageInChapter >= state.totalPagesInChapter - 1;

    els.prevBtn.disabled = isFirst;
    els.nextBtn.disabled = isLast;

    const qNum = getLogicalQuizNumber(state.chapterIdx);
    const chInfo = qNum ? `Cap. Quiz #${qNum}` : 'Portada / Intro';
    els.chapterDebug.textContent = `${chInfo} · Pág. ${state.pageInChapter + 1}/${state.totalPagesInChapter}`;
  }

  async function persistProgress() {
    if (!state.bookMeta || !state.parsed) return;
    const pct = computePercent();
    const ratio =
      state.totalPagesInChapter <= 1
        ? 0
        : state.pageInChapter / (state.totalPagesInChapter - 1);
    state.bookMeta.progress = {
      chapterIdx: state.chapterIdx,
      pageRatio: ratio,
      percent: pct,
      updatedAt: Date.now()
    };
    await LectorDB.saveBook(state.bookMeta, null);
  }

  async function renderChapter(idx, startAtEnd = false, keepRatio = null) {
    revokeBlobs();
    els.loading.classList.remove('hidden');
    try {
      const html = await state.parsed.loadChapterHtml(idx, state.blobUrls);
      state.chapterIdx = idx;
      els.content.style.transform = 'translate3d(0,0,0)';
      els.content.innerHTML = `${html}<span class="epub-end-marker" aria-hidden="true"></span>`;

      // Esperar que las imágenes terminen de medir para no cortar columnas
      const imgs = Array.from(els.content.querySelectorAll('img'));
      if (imgs.length > 0) {
        await Promise.all(
          imgs.map((img) =>
            img.complete
              ? Promise.resolve()
              : new Promise((res) => {
                  img.addEventListener('load', res, { once: true });
                  img.addEventListener('error', res, { once: true });
                  setTimeout(res, 1500);
                })
          )
        );
      }

      if (startAtEnd) {
        measureAndTransform(1);
      } else if (keepRatio !== null) {
        measureAndTransform(keepRatio);
      } else {
        state.pageInChapter = 0;
        measureAndTransform(null);
      }
      await persistProgress();
    } finally {
      els.loading.classList.add('hidden');
    }
  }

  async function goNext() {
    if (!state.parsed) return;
    if (typeof ReadingTracker !== 'undefined') ReadingTracker.recordActivity();
    els.settingsPanel.classList.add('hidden');

    if (state.pageInChapter < state.totalPagesInChapter - 1) {
      state.pageInChapter += 1;
      measureAndTransform(null);
      // Si llegamos a la última página del último capítulo, marcar ese capítulo como terminado
      if (
        state.chapterIdx === state.parsed.chapters.length - 1 &&
        state.pageInChapter >= state.totalPagesInChapter - 1
      ) {
        markCompleted(getLogicalQuizNumber(state.chapterIdx));
      }
      await persistProgress();
      return;
    }

    // Pasar al siguiente capítulo: marcar el que se acaba de terminar
    const finishedNum = getLogicalQuizNumber(state.chapterIdx);
    if (finishedNum !== null) markCompleted(finishedNum);

    if (state.chapterIdx < state.parsed.chapters.length - 1) {
      await renderChapter(state.chapterIdx + 1, false, 0);
    } else {
      await persistProgress();
    }
  }

  async function goPrev() {
    if (!state.parsed) return;
    if (typeof ReadingTracker !== 'undefined') ReadingTracker.recordActivity();
    els.settingsPanel.classList.add('hidden');

    if (state.pageInChapter > 0) {
      state.pageInChapter -= 1;
      measureAndTransform(null);
      await persistProgress();
      return;
    }

    if (state.chapterIdx > 0) {
      await renderChapter(state.chapterIdx - 1, true, null);
    }
  }

  async function close() {
    if (typeof ReadingTracker !== 'undefined') await ReadingTracker.stop();
    await persistProgress();
    revokeBlobs();
    els.settingsPanel.classList.add('hidden');
    els.root.classList.add('hidden');
    els.content.innerHTML = '';
    if (window.LectorNative && typeof window.LectorNative.syncReaderState === 'function') {
      window.LectorNative.syncReaderState();
    }
    const cb = state.onCloseCallback;
    state.parsed = null;
    state.bookMeta = null;
    if (cb) cb();
  }

  function bindEvents() {
    els.backBtn.addEventListener('click', close);
    els.prevBtn.addEventListener('click', goPrev);
    els.nextBtn.addEventListener('click', goNext);

    els.settingsBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      els.settingsPanel.classList.toggle('hidden');
    });

    // Cerrar panel de ajustes si se toca el área de texto (NO pasa página!)
    els.viewport.addEventListener('click', () => {
      if (!els.settingsPanel.classList.contains('hidden')) {
        els.settingsPanel.classList.add('hidden');
      }
    });

    // Bloquear gestos táctiles de deslizamiento/zoom en el área de texto EPUB
    els.viewport.addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });

    els.settingsPanel.querySelectorAll('[data-epub-theme]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.bookMeta.readerPrefs.theme = btn.getAttribute('data-epub-theme');
        applyPrefs();
        await persistProgress();
      });
    });

    els.settingsPanel.querySelectorAll('[data-epub-font]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const oldRatio =
          state.totalPagesInChapter <= 1
            ? 0
            : state.pageInChapter / (state.totalPagesInChapter - 1);
        state.bookMeta.readerPrefs.font = btn.getAttribute('data-epub-font');
        applyPrefs();
        requestAnimationFrame(() => {
          measureAndTransform(oldRatio);
          persistProgress();
        });
      });
    });

    document.getElementById('epub-font-dec').addEventListener('click', () => changeFontSize(-2));
    document.getElementById('epub-font-inc').addEventListener('click', () => changeFontSize(+2));

    window.addEventListener('keydown', (e) => {
      if (els.root.classList.contains('hidden') || !state.parsed) return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      }
    });

    window.addEventListener('resize', () => {
      if (els.root.classList.contains('hidden') || !state.parsed) return;
      const oldRatio =
        state.totalPagesInChapter <= 1
          ? 0
          : state.pageInChapter / (state.totalPagesInChapter - 1);
      measureAndTransform(oldRatio);
    });
  }

  function changeFontSize(delta) {
    if (!state.bookMeta) return;
    const oldRatio =
      state.totalPagesInChapter <= 1
        ? 0
        : state.pageInChapter / (state.totalPagesInChapter - 1);
    const next = Math.max(14, Math.min(30, (state.bookMeta.readerPrefs.fontSize || 18) + delta));
    state.bookMeta.readerPrefs.fontSize = next;
    applyPrefs();
    requestAnimationFrame(() => {
      measureAndTransform(oldRatio);
      persistProgress();
    });
  }

  function init() {
    cacheEls();
    bindEvents();
  }

  async function open(bookMeta, onClose) {
    state.bookMeta = JSON.parse(JSON.stringify(bookMeta));
    state.onCloseCallback = onClose;
    els.titleBar.textContent = bookMeta.title || 'Libro';
    els.progressBar.textContent = `${bookMeta.progress?.percent || 0}%`;
    els.settingsPanel.classList.add('hidden');
    els.root.classList.remove('hidden');
    els.loading.classList.remove('hidden');
    if (window.LectorNative && typeof window.LectorNative.syncReaderState === 'function') {
      window.LectorNative.syncReaderState();
    }

    applyPrefs();

    try {
      const blob = await LectorDB.getBookFile(bookMeta.id);
      if (!blob) throw new Error('No se encontró el archivo EPUB guardado.');
      state.parsed = await EpubParser.openBook(blob);

      // Si el libro empieza en una página de portada pequeña, avanzar al capítulo guardado
      const savedIdx = Math.max(
        0,
        Math.min(state.parsed.chapters.length - 1, bookMeta.progress?.chapterIdx || 0)
      );
      const savedRatio = bookMeta.progress?.pageRatio ?? 0;
      await renderChapter(savedIdx, false, savedRatio);
      if (typeof ReadingTracker !== 'undefined') ReadingTracker.start('epub');
    } catch (err) {
      els.loading.classList.add('hidden');
      alert(`Error al abrir el libro: ${err.message}`);
      close();
    }
  }

  function isOpen() {
    return !!els.root && !els.root.classList.contains('hidden');
  }
  function isSettingsOpen() {
    return !!els.settingsPanel && !els.settingsPanel.classList.contains('hidden');
  }
  function closeSettings() {
    if (els.settingsPanel) els.settingsPanel.classList.add('hidden');
  }

  return { init, open, close, goNext, goPrev, isOpen, isSettingsOpen, closeSettings };
})();
