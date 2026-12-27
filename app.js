/* Controlador principal V2.1: 4 pestañas (Libros, PDFs, Hábitos, Más), 5 temas oscuros y Backup JSON */
(() => {
  const APP_VERSION = 'V2.1.0';
  const THEME_STORAGE_KEY = 'lector_app_theme';
  const THEME_META_COLORS = {
    abisal: '#070E1A',
    bosque: '#07130E',
    amatista: '#110A1C',
    grafito: '#0D0F12',
    cobre: '#140C08'
  };

  let books = [];
  let mangas = [];
  let chaptersByManga = {};
  let expandedBookId = null;
  let expandedMangaId = null;
  let toastTimer = null;

  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }
  window.showToast = showToast;

  function stringToBase64Utf8(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  /* ---------------- TEMAS OSCUROS (5 PALETAS) ---------------- */
  function applyAppTheme(themeId, persist = true) {
    const validId = Object.prototype.hasOwnProperty.call(THEME_META_COLORS, themeId)
      ? themeId
      : 'abisal';

    document.documentElement.setAttribute('data-app-theme', validId);

    const metaTheme = document.getElementById('meta-theme-color');
    if (metaTheme) {
      metaTheme.setAttribute('content', THEME_META_COLORS[validId]);
    }

    document.querySelectorAll('#theme-picker .theme-chip').forEach((btn) => {
      const isActive = btn.getAttribute('data-theme-id') === validId;
      btn.classList.toggle('active', isActive);
      btn.setAttribute('aria-checked', isActive ? 'true' : 'false');
    });

    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, validId);
      } catch (_) {}
    }
  }

  function loadSavedTheme() {
    let saved = 'abisal';
    try {
      saved = localStorage.getItem(THEME_STORAGE_KEY) || 'abisal';
    } catch (_) {}
    applyAppTheme(saved, false);
  }

  /* ---------------- ORDENAMIENTO NATURAL DE ARCHIVOS PDF ---------------- */
  const naturalCollator = new Intl.Collator('es', { numeric: true, sensitivity: 'base' });

  function extractLeadingNumber(filename) {
    const m = (filename || '').match(/(\d+(?:\.\d+)?)/);
    return m ? parseFloat(m[1]) : Number.POSITIVE_INFINITY;
  }

  function sortChapters(list) {
    return [...list].sort((a, b) => {
      const na = extractLeadingNumber(a.name);
      const nb = extractLeadingNumber(b.name);
      if (na !== nb) return na - nb;
      return naturalCollator.compare(a.name || '', b.name || '');
    });
  }

  /* ---------------- CARGA DE DATOS ---------------- */
  async function reloadData() {
    books = await LectorDB.getAllBooks();
    mangas = await LectorDB.getAllMangas();
    const allChapters = await LectorDB.getAllMangaChapters();

    chaptersByManga = {};
    for (const m of mangas) chaptersByManga[m.id] = [];
    for (const ch of allChapters) {
      if (!chaptersByManga[ch.mangaId]) chaptersByManga[ch.mangaId] = [];
      chaptersByManga[ch.mangaId].push(ch);
    }
    for (const id of Object.keys(chaptersByManga)) {
      chaptersByManga[id] = sortChapters(chaptersByManga[id]);
    }

    renderBiblioteca();
    renderMangas();
    renderManageSelectors();
    if (typeof HabitsView !== 'undefined' && typeof HabitsView.render === 'function') {
      await HabitsView.render();
    }
    updateStorageInfo();
  }

  /* ---------------- PESTAÑA 1: LIBROS (EPUB) ---------------- */
  function renderBiblioteca() {
    const listEl = document.getElementById('books-list');
    const emptyEl = document.getElementById('books-empty');
    listEl.innerHTML = '';

    if (books.length === 0) {
      emptyEl.classList.remove('hidden');
      return;
    }
    emptyEl.classList.add('hidden');

    for (const book of books) {
      const item = document.createElement('div');
      item.className = `acc-item${expandedBookId === book.id ? ' open' : ''}`;

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'acc-trigger';
      trigger.innerHTML = '<span></span><span class="chevron">▸</span>';
      trigger.firstChild.textContent = book.title || 'Sin título';
      trigger.addEventListener('click', () => {
        expandedBookId = expandedBookId === book.id ? null : book.id;
        renderBiblioteca();
      });

      const pct = book.progress?.percent || 0;

      const body = document.createElement('div');
      body.className = 'acc-body';
      body.innerHTML = `
        <div class="book-stats">
          <span><strong>~${book.estimatedPages || '?'}</strong> págs.</span>
          <span>Avance: <strong>${pct}%</strong></span>
        </div>
        <div class="book-meta">
          <div>Autor: <span class="meta-author"></span></div>
          <div>Género: <span class="meta-genre"></span></div>
        </div>
        <div class="book-actions">
          <button type="button" class="btn btn-primary btn-sm" style="flex:1;">${pct > 0 ? 'Retomar lectura' : 'Empezar a leer'}</button>
        </div>
      `;
      body.querySelector('.meta-author').textContent = book.author || 'Sin especificar';
      body.querySelector('.meta-genre').textContent = book.genre || 'Sin especificar';
      body.querySelector('button').addEventListener('click', () => {
        EpubReader.open(book, () => reloadData());
      });

      item.append(trigger, body);
      listEl.appendChild(item);
    }
  }

  /* ---------------- PESTAÑA 2: CARPETAS PDF ---------------- */
  function renderMangas() {
    const listEl = document.getElementById('mangas-list');
    const emptyEl = document.getElementById('mangas-empty');
    listEl.innerHTML = '';

    if (mangas.length === 0) {
      emptyEl.classList.remove('hidden');
      return;
    }
    emptyEl.classList.add('hidden');

    for (const manga of mangas) {
      const chList = chaptersByManga[manga.id] || [];
      const readCount = chList.filter((c) => c.isRead).length;

      const item = document.createElement('div');
      item.className = `acc-item${expandedMangaId === manga.id ? ' open' : ''}`;

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'acc-trigger';
      trigger.innerHTML = '<span></span><span class="chevron">▸</span>';
      trigger.firstChild.textContent = manga.name;
      trigger.addEventListener('click', () => {
        expandedMangaId = expandedMangaId === manga.id ? null : manga.id;
        renderMangas();
      });

      const body = document.createElement('div');
      body.className = 'acc-body';
      const summary = document.createElement('div');
      summary.className = 'manga-summary';
      summary.textContent = `Archivos leídos: ${readCount} / ${chList.length}`;
      body.appendChild(summary);

      if (chList.length === 0) {
        const emptyMsg = document.createElement('p');
        emptyMsg.className = 'hint';
        emptyMsg.textContent = 'Esta carpeta no tiene archivos todavía. Agregalos desde la pestaña Más.';
        body.appendChild(emptyMsg);
      } else {
        const ul = document.createElement('ul');
        ul.className = 'chapter-list';
        for (const ch of chList) {
          const li = document.createElement('li');
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'chapter-row';

          const hintText = ch.isRead
            ? 'Leído'
            : ch.lastPage && ch.lastPage > 1
              ? `pág. ${ch.lastPage}${ch.totalPages ? '/' + ch.totalPages : ''}`
              : 'Abrir';

          btn.innerHTML = `
            <span class="chapter-name">
              <span class="chapter-check${ch.isRead ? '' : ' unread'}">${ch.isRead ? '✓' : '○'}</span>
              <span></span>
            </span>
            <span class="chapter-page-hint">${hintText}</span>
          `;
          btn.querySelector('.chapter-name span:last-child').textContent = ch.name;
          btn.addEventListener('click', () => {
            PdfReader.open(manga.name, ch, () => reloadData());
          });
          li.appendChild(btn);
          ul.appendChild(li);
        }
        body.appendChild(ul);
      }

      item.append(trigger, body);
      listEl.appendChild(item);
    }
  }

  /* ---------------- PESTAÑA 4: MÁS (GESTIÓN) ---------------- */
  function renderManageSelectors() {
    const bookSel = document.getElementById('edit-book-select');
    const prevBookId = bookSel.value;
    bookSel.innerHTML = books.length === 0
      ? '<option value="">No hay libros cargados</option>'
      : '<option value="">-- Elegí un libro --</option>';
    for (const b of books) {
      const opt = document.createElement('option');
      opt.value = b.id;
      opt.textContent = b.title;
      bookSel.appendChild(opt);
    }
    if (books.some((b) => b.id === prevBookId)) bookSel.value = prevBookId;
    populateBookEditForm();

    const mangaSel = document.getElementById('edit-manga-select');
    const prevMangaId = mangaSel.value;
    mangaSel.innerHTML = mangas.length === 0
      ? '<option value="">No hay carpetas de PDF</option>'
      : '<option value="">-- Elegí una carpeta --</option>';
    for (const m of mangas) {
      const opt = document.createElement('option');
      opt.value = m.id;
      opt.textContent = m.name;
      mangaSel.appendChild(opt);
    }
    if (mangas.some((m) => m.id === prevMangaId)) mangaSel.value = prevMangaId;
    populateMangaEditForm();
  }

  function populateBookEditForm() {
    const id = document.getElementById('edit-book-select').value;
    const form = document.getElementById('form-book-edit');
    const book = books.find((b) => b.id === id);
    if (!book) {
      form.classList.add('hidden');
      return;
    }
    form.classList.remove('hidden');
    document.getElementById('edit-book-title').value = book.title || '';
    document.getElementById('edit-book-author').value = book.author || '';
    document.getElementById('edit-book-genre').value = book.genre || '';
    document.getElementById('edit-book-file').value = '';
    document.getElementById('edit-book-file-info').textContent =
      `Archivo actual: ${book.fileName || 'libro.epub'} (Avance guardado: ${book.progress?.percent || 0}%)`;
  }

  function populateMangaEditForm() {
    const id = document.getElementById('edit-manga-select').value;
    const panel = document.getElementById('manga-edit-content');
    const manga = mangas.find((m) => m.id === id);
    if (!manga) {
      panel.classList.add('hidden');
      return;
    }
    panel.classList.remove('hidden');
    document.getElementById('edit-manga-name').value = manga.name;
    document.getElementById('edit-manga-add-files').value = '';

    const ul = document.getElementById('edit-manga-chapters-list');
    ul.innerHTML = '';
    const chList = chaptersByManga[manga.id] || [];
    if (chList.length === 0) {
      const li = document.createElement('li');
      li.className = 'hint';
      li.textContent = 'Sin archivos todavía.';
      ul.appendChild(li);
      return;
    }
    for (const ch of chList) {
      const li = document.createElement('li');
      li.className = 'manage-item';
      li.innerHTML = '<span></span><button type="button" class="icon-del-btn">Quitar</button>';
      li.querySelector('span').textContent = `${ch.isRead ? '✓ ' : ''}${ch.name}`;
      li.querySelector('button').addEventListener('click', async () => {
        if (!confirm(`¿Quitar "${ch.name}" de ${manga.name}?`)) return;
        await LectorDB.deleteChapter(ch.id);
        showToast('Archivo eliminado');
        await reloadData();
      });
      ul.appendChild(li);
    }
  }

  /* ---------------- ALMACENAMIENTO LOCAL (StorageManager API) ---------------- */
  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
    const mb = bytes / (1024 * 1024);
    if (mb < 1024) return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`;
    return `${(mb / 1024).toFixed(2)} GB`;
  }

  async function updateStorageInfo() {
    const pctEl = document.getElementById('storage-pct');
    const detailEl = document.getElementById('storage-detail');
    const barEl = document.getElementById('storage-bar-fill');
    const persistBtn = document.getElementById('btn-request-persist');

    if (navigator.storage && navigator.storage.estimate) {
      try {
        const est = await navigator.storage.estimate();
        const used = est.usage || 0;
        const quota = est.quota || 0;
        const pct = quota > 0 ? Math.min(100, (used / quota) * 100) : 0;
        pctEl.textContent = `${pct.toFixed(pct < 1 ? 2 : 1)}% usado`;
        barEl.style.width = `${Math.max(pct, used > 0 ? 1 : 0)}%`;
        detailEl.textContent = `Usado: ${formatBytes(used)} / ~${formatBytes(quota)}`;
      } catch (_) {
        pctEl.textContent = 'No disponible';
        detailEl.textContent = 'Tu navegador no reporta el espacio.';
      }
    } else {
      pctEl.textContent = 'No disponible';
      detailEl.textContent = 'API de almacenamiento no soportada.';
    }

    if (navigator.storage && navigator.storage.persisted) {
      try {
        const persisted = await navigator.storage.persisted();
        if (persisted) {
          persistBtn.textContent = 'Datos protegidos';
          persistBtn.disabled = true;
          persistBtn.style.textDecoration = 'none';
          persistBtn.style.color = '#16A34A';
        }
      } catch (_) {}
    }
  }

  /* ---------------- NAVEGACIÓN Y EVENTOS ---------------- */
  function switchTab(tabName) {
    document.querySelectorAll('.nav-btn').forEach((b) => {
      b.classList.toggle('active', b.getAttribute('data-tab') === tabName);
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${tabName}`);
    });
    const titles = {
      biblioteca: 'Libros',
      mangas: 'PDFs',
      habitos: 'Hábitos',
      mas: 'Más'
    };
    document.getElementById('header-title').textContent = titles[tabName] || 'Lector';
    if (tabName === 'mas') updateStorageInfo();
    if (tabName === 'habitos' && typeof HabitsView !== 'undefined' && typeof HabitsView.render === 'function') {
      HabitsView.render();
    }
  }

  function bindEvents() {
    // 4 pestañas inferiores
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
    });

    // Selector de 5 temas oscuros
    document.querySelectorAll('#theme-picker .theme-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const themeId = btn.getAttribute('data-theme-id');
        applyAppTheme(themeId, true);
      });
    });

    // Sub-tabs en "Más": Libros (nuevo / editar)
    document.querySelectorAll('[data-book-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-book-mode');
        document.querySelectorAll('[data-book-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('form-book-new').classList.toggle('hidden', mode !== 'new');
        document.getElementById('panel-book-edit').classList.toggle('hidden', mode !== 'edit');
      });
    });

    // Sub-tabs en "Más": Carpetas PDF (nueva / editar)
    document.querySelectorAll('[data-manga-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-manga-mode');
        document.querySelectorAll('[data-manga-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('form-manga-new').classList.toggle('hidden', mode !== 'new');
        document.getElementById('panel-manga-edit').classList.toggle('hidden', mode !== 'edit');
      });
    });

    // Alta de libro nuevo (.epub)
    document.getElementById('form-book-new').addEventListener('submit', async (e) => {
      e.preventDefault();
      const epubFile = document.getElementById('new-book-file').files[0];
      if (!epubFile) return;

      const btn = document.getElementById('btn-save-new-book');
      btn.disabled = true;
      btn.textContent = 'Procesando...';
      try {
        const inspected = await EpubParser.inspectMetadataOnly(epubFile);
        const manualTitle = document.getElementById('new-book-title').value.trim();
        const manualAuthor = document.getElementById('new-book-author').value.trim();
        const manualGenre = document.getElementById('new-book-genre').value.trim();

        const meta = {
          id: LectorDB.genId('book'),
          title: manualTitle || inspected.metadata.title || epubFile.name.replace(/\.epub$/i, ''),
          author: manualAuthor || inspected.metadata.author || '',
          genre: manualGenre || inspected.metadata.genre || '',
          fileName: epubFile.name,
          fileSize: epubFile.size,
          estimatedPages: inspected.estimatedPages,
          detectedChapterCount: inspected.chapterCount,
          progress: { chapterIdx: 0, pageRatio: 0, percent: 0, updatedAt: Date.now() },
          readerPrefs: { theme: 'dark', font: 'atkinson', fontSize: 18 }
        };

        await LectorDB.saveBook(meta, epubFile);
        e.target.reset();
        showToast('Libro agregado a tu Biblioteca');
        await reloadData();
        expandedBookId = meta.id;
        switchTab('biblioteca');
      } catch (err) {
        alert(`No se pudo cargar el libro: ${err.message}`);
      } finally {
        btn.disabled = false;
        btn.textContent = 'Guardar libro';
      }
    });

    // Selector editar libro
    document.getElementById('edit-book-select').addEventListener('change', populateBookEditForm);

    // Guardar edición de libro (conservando progreso si se reemplaza el EPUB)
    document.getElementById('form-book-edit').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('edit-book-select').value;
      const existing = books.find((b) => b.id === id);
      if (!existing) return;

      const updated = JSON.parse(JSON.stringify(existing));
      updated.title = document.getElementById('edit-book-title').value.trim() || existing.title;
      updated.author = document.getElementById('edit-book-author').value.trim();
      updated.genre = document.getElementById('edit-book-genre').value.trim();

      const newEpub = document.getElementById('edit-book-file').files[0];

      try {
        if (newEpub) {
          const inspected = await EpubParser.inspectMetadataOnly(newEpub);
          updated.fileName = newEpub.name;
          updated.fileSize = newEpub.size;
          updated.estimatedPages = inspected.estimatedPages;
          updated.detectedChapterCount = inspected.chapterCount;
          if (updated.progress && updated.progress.chapterIdx >= inspected.spineCount) {
            updated.progress.chapterIdx = Math.max(0, inspected.spineCount - 1);
          }
        }
        await LectorDB.saveBook(updated, newEpub || null);
        showToast(newEpub ? 'Libro actualizado sin perder tu progreso' : 'Cambios guardados');
        await reloadData();
      } catch (err) {
        alert(`Error al actualizar: ${err.message}`);
      }
    });

    // Eliminar libro completo
    document.getElementById('btn-delete-book').addEventListener('click', async () => {
      const id = document.getElementById('edit-book-select').value;
      const existing = books.find((b) => b.id === id);
      if (!existing || !confirm(`¿Eliminar "${existing.title}" y todo su progreso?`)) return;
      await LectorDB.deleteBook(id);
      if (expandedBookId === id) expandedBookId = null;
      showToast('Libro eliminado');
      await reloadData();
    });

    // Crear carpeta PDF nueva
    document.getElementById('form-manga-new').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = document.getElementById('new-manga-name').value.trim();
      if (!name) return;
      const files = Array.from(document.getElementById('new-manga-files').files || []);
      const manga = { id: LectorDB.genId('manga'), name, createdAt: Date.now() };
      await LectorDB.saveManga(manga);

      for (const f of files) {
        const ch = {
          id: LectorDB.genId('ch'),
          mangaId: manga.id,
          name: f.name,
          fileSize: f.size,
          lastPage: 1,
          totalPages: 0,
          isRead: false,
          addedAt: Date.now()
        };
        await LectorDB.saveChapter(ch, f);
      }

      e.target.reset();
      showToast(files.length > 0 ? `Carpeta creada con ${files.length} archivo(s)` : 'Carpeta PDF creada');
      await reloadData();
      expandedMangaId = manga.id;
      switchTab('mangas');
    });

    // Selector editar carpeta PDF
    document.getElementById('edit-manga-select').addEventListener('change', populateMangaEditForm);

    // Renombrar carpeta PDF
    document.getElementById('form-manga-rename').addEventListener('submit', async (e) => {
      e.preventDefault();
      const id = document.getElementById('edit-manga-select').value;
      const manga = mangas.find((m) => m.id === id);
      if (!manga) return;
      const newName = document.getElementById('edit-manga-name').value.trim();
      if (!newName) return;
      await LectorDB.saveManga({ ...manga, name: newName });
      showToast('Nombre actualizado');
      await reloadData();
    });

    // Subir archivos PDF a carpeta existente
    document.getElementById('btn-add-manga-chapters').addEventListener('click', async () => {
      const id = document.getElementById('edit-manga-select').value;
      const manga = mangas.find((m) => m.id === id);
      const files = Array.from(document.getElementById('edit-manga-add-files').files || []);
      if (!manga) return;
      if (files.length === 0) {
        showToast('Primero elegí uno o más PDFs');
        return;
      }
      for (const f of files) {
        const ch = {
          id: LectorDB.genId('ch'),
          mangaId: manga.id,
          name: f.name,
          fileSize: f.size,
          lastPage: 1,
          totalPages: 0,
          isRead: false,
          addedAt: Date.now()
        };
        await LectorDB.saveChapter(ch, f);
      }
      document.getElementById('edit-manga-add-files').value = '';
      showToast(`Se agregaron ${files.length} archivo(s)`);
      await reloadData();
    });

    // Eliminar carpeta PDF completa
    document.getElementById('btn-delete-manga').addEventListener('click', async () => {
      const id = document.getElementById('edit-manga-select').value;
      const manga = mangas.find((m) => m.id === id);
      if (!manga || !confirm(`¿Eliminar "${manga.name}" y todos sus archivos?`)) return;
      await LectorDB.deleteManga(id);
      if (expandedMangaId === id) expandedMangaId = null;
      showToast('Carpeta eliminada');
      await reloadData();
    });

    // Pedir almacenamiento persistente
    document.getElementById('btn-request-persist').addEventListener('click', async () => {
      if (navigator.storage && navigator.storage.persist) {
        const ok = await navigator.storage.persist();
        showToast(ok ? 'Almacenamiento protegido en el celular' : 'Chrome no activó la protección aún (instalá la PWA primero)');
        updateStorageInfo();
      }
    });

    // Exportar Backup JSON (usa AndroidBridge.saveBase64File si está en la APK)
    const btnExportBackup = document.getElementById('btn-export-backup');
    if (btnExportBackup) {
      btnExportBackup.addEventListener('click', async () => {
        try {
          const data = await LectorDB.exportBackupData();
          const jsonStr = JSON.stringify(data, null, 2);
          const dateStr = typeof ReadingTracker !== 'undefined'
            ? ReadingTracker.getLogicalDateKey()
            : new Date().toISOString().slice(0, 10);
          const filename = `LectorSimple-Backup-${dateStr}.json`;

          if (window.AndroidBridge && typeof window.AndroidBridge.saveBase64File === 'function') {
            const b64 = stringToBase64Utf8(jsonStr);
            const ok = window.AndroidBridge.saveBase64File(filename, 'application/json', b64);
            showToast(ok ? `Backup guardado en Descargas: ${filename}` : 'No se pudo guardar el backup');
            return;
          }

          const blob = new Blob([jsonStr], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 1500);
          showToast(`Backup descargado: ${filename}`);
        } catch (err) {
          showToast(`Error al exportar: ${err.message}`);
        }
      });
    }

    // Restaurar Backup JSON
    const inputImportBackup = document.getElementById('input-import-backup');
    if (inputImportBackup) {
      inputImportBackup.addEventListener('change', async (e) => {
        const file = e.target.files[0];
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = JSON.parse(text);
          await LectorDB.importBackupData(parsed);
          e.target.value = '';
          loadSavedTheme();
          showToast('Backup restaurado correctamente');
          await reloadData();
        } catch (err) {
          alert(`No se pudo restaurar el backup: ${err.message}`);
        }
      });
    }
  }

  /* ---------------- REGISTRO SERVICE WORKER ---------------- */
  function registerSW() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  /* ---------------- PUENTE NATIVO PARA APK ANDROID ---------------- */
  window.LectorNative = {
    __v110: true,
    syncReaderState() {
      const active =
        (typeof EpubReader !== 'undefined' && EpubReader.isOpen()) ||
        (typeof PdfReader !== 'undefined' && PdfReader.isOpen());
      if (window.AndroidBridge && typeof window.AndroidBridge.setReaderActive === 'function') {
        try { window.AndroidBridge.setReaderActive(Boolean(active)); } catch (_) {}
      }
    },
    onHardwarePageTurn(direction) {
      if (EpubReader.isOpen()) {
        if (direction === 'next') EpubReader.goNext();
        else if (direction === 'prev') EpubReader.goPrev();
        return true;
      }
      if (PdfReader.isOpen()) {
        if (direction === 'next') PdfReader.goNext();
        else if (direction === 'prev') PdfReader.goPrev();
        return true;
      }
      return false;
    },
    handleBack() {
      if (EpubReader.isOpen()) {
        if (EpubReader.isSettingsOpen()) {
          EpubReader.closeSettings();
        } else {
          EpubReader.close();
        }
        return true;
      }
      if (PdfReader.isOpen()) {
        PdfReader.close();
        return true;
      }
      return false;
    }
  };

  /* ---------------- INICIO ---------------- */
  document.addEventListener('DOMContentLoaded', () => {
    loadSavedTheme();
    const versionEl = document.querySelector('.version-line');
    if (versionEl) versionEl.textContent = `Versión ${APP_VERSION}`;

    const apkRow = document.getElementById('apk-settings-row');
    const apkUrlBtn = document.getElementById('btn-change-github-url');
    if (apkRow && apkUrlBtn && window.AndroidBridge && typeof window.AndroidBridge.openUrlConfig === 'function') {
      apkRow.classList.remove('hidden');
      apkUrlBtn.addEventListener('click', () => window.AndroidBridge.openUrlConfig());
    }

    EpubReader.init();
    PdfReader.init();
    if (typeof HabitsView !== 'undefined' && typeof HabitsView.init === 'function') {
      HabitsView.init();
    }
    bindEvents();
    registerSW();
    window.LectorNative.syncReaderState();
    reloadData();
  });
})();