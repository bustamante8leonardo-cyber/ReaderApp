/* Controlador principal: 3 pestañas, acordeones, gestión y Quiz acumulativo */
(() => {
  const APP_VERSION = 'V1.1.0';
  const QUIZ_EXAMPLE = JSON.stringify({
    capitulos: [
      {
        numero: 1,
        titulo: 'El inicio',
        preguntas: [
          {
            pregunta: '¿Por qué decide viajar el protagonista?',
            opciones: ['Por trabajo', 'Para resolver un misterio', 'Por accidente'],
            correcta: 1,
            explicacion: 'Opcional: explicación breve.'
          }
        ]
      }
    ]
  }, null, 2);

  let books = [];
  let mangas = [];
  let chaptersByManga = {};
  let expandedBookId = null;
  let expandedMangaId = null;

  // Estado del modal de Quiz
  let quizSession = {
    book: null,
    chapterNums: [],
    questions: [],
    index: 0,
    selected: null,
    checked: false,
    correctCount: 0
  };

  let toastTimer = null;

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  /* ---------------- ORDENAMIENTO NATURAL DE CAPÍTULOS PDF ---------------- */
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

  /* ---------------- VALIDACIÓN DEL QUIZ JSON ---------------- */
  async function parseQuizFile(file) {
    const text = await file.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new Error('El archivo de quiz no es un JSON válido.');
    }
    if (!data || !Array.isArray(data.capitulos) || data.capitulos.length === 0) {
      throw new Error('El JSON debe tener una lista "capitulos" con al menos un capítulo.');
    }
    for (const cap of data.capitulos) {
      if (typeof cap.numero !== 'number' || !Array.isArray(cap.preguntas)) {
        throw new Error('Cada capítulo debe tener "numero" (numérico) y "preguntas" (lista).');
      }
      for (const q of cap.preguntas) {
        if (!q.pregunta || !Array.isArray(q.opciones) || q.opciones.length < 2) {
          throw new Error(`Pregunta inválida en el capítulo ${cap.numero}.`);
        }
        if (typeof q.correcta !== 'number' || q.correcta < 0 || q.correcta >= q.opciones.length) {
          throw new Error(`Índice "correcta" inválido en el capítulo ${cap.numero} (recordá que empieza en 0).`);
        }
      }
    }
    return data;
  }

  function getPendingQuizChapters(book) {
    if (!book.quiz || !Array.isArray(book.quiz.capitulos)) return [];
    const completed = Array.isArray(book.completedChapters) ? book.completedChapters : [];
    const evaluated = Array.isArray(book.evaluatedChapters) ? book.evaluatedChapters : [];
    const quizNumsWithQuestions = new Set(
      book.quiz.capitulos.filter((c) => c.preguntas && c.preguntas.length > 0).map((c) => c.numero)
    );
    return completed.filter((n) => !evaluated.includes(n) && quizNumsWithQuestions.has(n)).sort((a, b) => a - b);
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
    for (const mId of Object.keys(chaptersByManga)) {
      chaptersByManga[mId] = sortChapters(chaptersByManga[mId]);
    }
    renderBiblioteca();
    renderMangas();
    renderManageSelectors();
    updateStorageInfo();
  }

  /* ---------------- PESTAÑA 1: BIBLIOTECA ---------------- */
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
      trigger.innerHTML = `<span></span><span class="chevron">▸</span>`;
      trigger.firstChild.textContent = book.title || 'Sin título';
      trigger.addEventListener('click', () => {
        expandedBookId = expandedBookId === book.id ? null : book.id;
        renderBiblioteca();
      });

      const pct = book.progress?.percent || 0;
      const pending = getPendingQuizChapters(book);
      let quizLabel = 'Lectura libre';
      let quizClass = 'quiz-pill';
      if (book.quiz) {
        if (pending.length > 0) {
          quizLabel = `Quiz: ${pending.length} cap. pend.`;
          quizClass = 'quiz-pill has-pending';
        } else {
          quizLabel = 'Quiz cargado';
        }
      }

      const body = document.createElement('div');
      body.className = 'acc-body';
      body.innerHTML = `
        <div class="book-stats">
          <span><strong>~${book.estimatedPages || '?'}</strong> págs.</span>
          <span>Avance: <strong>${pct}%</strong></span>
          <span class="${quizClass}">${quizLabel}</span>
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
      body.querySelector('button').addEventListener('click', () => openBookFlow(book));

      item.append(trigger, body);
      listEl.appendChild(item);
    }
  }

  /* ---------------- PESTAÑA 2: MANGAS ---------------- */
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
      trigger.innerHTML = `<span></span><span class="chevron">▸</span>`;
      trigger.firstChild.textContent = manga.name;
      trigger.addEventListener('click', () => {
        expandedMangaId = expandedMangaId === manga.id ? null : manga.id;
        renderMangas();
      });

      const body = document.createElement('div');
      body.className = 'acc-body';
      const summary = document.createElement('div');
      summary.className = 'manga-summary';
      summary.textContent = `Caps leídos: ${readCount} / ${chList.length}`;
      body.appendChild(summary);

      if (chList.length === 0) {
        const emptyMsg = document.createElement('p');
        emptyMsg.className = 'hint';
        emptyMsg.textContent = 'Esta carpeta no tiene capítulos todavía. Agregalos desde la pestaña Más.';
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

  /* ---------------- FLUJO DE QUIZ AL RETOMAR LIBRO ---------------- */
  function openBookFlow(book) {
    const pendingNums = getPendingQuizChapters(book);
    if (pendingNums.length === 0) {
      EpubReader.open(book, () => reloadData());
      return;
    }

    const questions = [];
    for (const num of pendingNums) {
      const cap = book.quiz.capitulos.find((c) => c.numero === num);
      if (cap && Array.isArray(cap.preguntas)) {
        for (const q of cap.preguntas) {
          questions.push({ ...q, chapterNum: num, chapterTitle: cap.titulo || '' });
        }
      }
    }

    if (questions.length === 0) {
      EpubReader.open(book, () => reloadData());
      return;
    }

    quizSession = {
      book: JSON.parse(JSON.stringify(book)),
      chapterNums: pendingNums,
      questions,
      index: 0,
      selected: null,
      checked: false,
      correctCount: 0
    };

    document.getElementById('quiz-pending-label').textContent =
      `Repaso pendiente: Cap. ${pendingNums.join(', ')}`;
    document.getElementById('quiz-question-view').classList.remove('hidden');
    document.getElementById('quiz-result-view').classList.add('hidden');
    document.getElementById('quiz-modal').classList.remove('hidden');
    renderQuizQuestion();
  }

  function renderQuizQuestion() {
    const q = quizSession.questions[quizSession.index];
    document.getElementById('quiz-counter').textContent =
      `${quizSession.index + 1} / ${quizSession.questions.length} · Cap. ${q.chapterNum}`;
    document.getElementById('quiz-heading').textContent = q.pregunta;

    const optsEl = document.getElementById('quiz-options');
    optsEl.innerHTML = '';
    q.opciones.forEach((optText, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'quiz-opt';
      btn.textContent = optText;
      btn.addEventListener('click', () => {
        if (quizSession.checked) return;
        quizSession.selected = idx;
        optsEl.querySelectorAll('.quiz-opt').forEach((b, bi) => {
          b.classList.toggle('selected', bi === idx);
        });
        document.getElementById('btn-quiz-action').disabled = false;
      });
      optsEl.appendChild(btn);
    });

    const fb = document.getElementById('quiz-feedback');
    fb.classList.add('hidden');
    fb.textContent = '';

    const actionBtn = document.getElementById('btn-quiz-action');
    actionBtn.textContent = 'Comprobar';
    actionBtn.disabled = true;
    quizSession.selected = null;
    quizSession.checked = false;
  }

  function bindQuizEvents() {
    document.getElementById('btn-quiz-action').addEventListener('click', () => {
      const q = quizSession.questions[quizSession.index];
      const actionBtn = document.getElementById('btn-quiz-action');

      if (!quizSession.checked) {
        if (quizSession.selected === null) return;
        quizSession.checked = true;
        const isCorrect = quizSession.selected === q.correcta;
        if (isCorrect) quizSession.correctCount += 1;

        document.querySelectorAll('#quiz-options .quiz-opt').forEach((btn, idx) => {
          if (idx === q.correcta) btn.classList.add('correct');
          else if (idx === quizSession.selected && !isCorrect) btn.classList.add('wrong');
        });

        const fb = document.getElementById('quiz-feedback');
        fb.textContent = (isCorrect ? '¡Correcto!' : 'No era esa.') + (q.explicacion ? ` ${q.explicacion}` : '');
        fb.classList.remove('hidden');

        actionBtn.textContent =
          quizSession.index < quizSession.questions.length - 1 ? 'Siguiente pregunta' : 'Ver resultado';
        return;
      }

      if (quizSession.index < quizSession.questions.length - 1) {
        quizSession.index += 1;
        renderQuizQuestion();
      } else {
        document.getElementById('quiz-question-view').classList.add('hidden');
        document.getElementById('quiz-result-view').classList.remove('hidden');
        const total = quizSession.questions.length;
        const pct = Math.round((quizSession.correctCount / total) * 100);
        document.getElementById('quiz-score-text').textContent =
          `Acertaste ${quizSession.correctCount} de ${total} (${pct}%)`;
      }
    });

    // Saltar: NO marca los capítulos como evaluados -> se acumulan para la próxima vez
    document.getElementById('btn-quiz-skip').addEventListener('click', () => {
      const targetBook = quizSession.book;
      document.getElementById('quiz-modal').classList.add('hidden');
      EpubReader.open(targetBook, () => reloadData());
    });

    // Terminar repaso: marca los capítulos evaluados y entra a leer
    document.getElementById('btn-quiz-finish').addEventListener('click', async () => {
      const b = quizSession.book;
      if (!Array.isArray(b.evaluatedChapters)) b.evaluatedChapters = [];
      for (const n of quizSession.chapterNums) {
        if (!b.evaluatedChapters.includes(n)) b.evaluatedChapters.push(n);
      }
      await LectorDB.saveBook(b, null);
      document.getElementById('quiz-modal').classList.add('hidden');
      EpubReader.open(b, () => reloadData());
    });
  }

  /* ---------------- PESTAÑA 3: MÁS (GESTIÓN) ---------------- */
  function renderManageSelectors() {
    // Select de editar libros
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

    // Select de editar mangas
    const mangaSel = document.getElementById('edit-manga-select');
    const prevMangaId = mangaSel.value;
    mangaSel.innerHTML = mangas.length === 0
      ? '<option value="">No hay carpetas de manga</option>'
      : '<option value="">-- Elegí un manga --</option>';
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
    document.getElementById('edit-book-offset').value = book.quizChapterOffset || 0;
    document.getElementById('edit-book-file').value = '';
    document.getElementById('edit-book-quiz').value = '';
    document.getElementById('edit-book-file-info').textContent =
      `Archivo actual: ${book.fileName || 'libro.epub'} (Avance guardado: ${book.progress?.percent || 0}%)`;
    const quizCount = book.quiz?.capitulos?.length || 0;
    document.getElementById('edit-book-quiz-info').textContent = book.quiz
      ? `Quiz cargado: ${book.quizFileName || 'quiz.json'} (${quizCount} caps)`
      : 'Sin quiz cargado (lectura libre)';
    document.getElementById('btn-remove-quiz').classList.toggle('hidden', !book.quiz);
    document.getElementById('edit-book-chapters-info').textContent =
      `Capítulos detectados: ${book.detectedChapterCount || '?'} (usalo solo si el EPUB tiene prólogo u hojas previas que desfasan el quiz).`;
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
      li.textContent = 'Sin capítulos todavía.';
      ul.appendChild(li);
      return;
    }
    for (const ch of chList) {
      const li = document.createElement('li');
      li.className = 'manage-item';
      li.innerHTML = `<span></span><button type="button" class="icon-del-btn">Quitar</button>`;
      li.querySelector('span').textContent = `${ch.isRead ? '✓ ' : ''}${ch.name}`;
      li.querySelector('button').addEventListener('click', async () => {
        if (!confirm(`¿Quitar "${ch.name}" de ${manga.name}?`)) return;
        await LectorDB.deleteChapter(ch.id);
        showToast('Capítulo eliminado');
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
    const titles = { biblioteca: 'Biblioteca', mangas: 'Mangas', mas: 'Más' };
    document.getElementById('header-title').textContent = titles[tabName] || 'Lector';
    if (tabName === 'mas') updateStorageInfo();
  }

  function bindEvents() {
    // 3 pestañas inferiores
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchTab(btn.getAttribute('data-tab')));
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

    // Sub-tabs en "Más": Mangas (nuevo / editar)
    document.querySelectorAll('[data-manga-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.getAttribute('data-manga-mode');
        document.querySelectorAll('[data-manga-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        document.getElementById('form-manga-new').classList.toggle('hidden', mode !== 'new');
        document.getElementById('panel-manga-edit').classList.toggle('hidden', mode !== 'edit');
      });
    });

    // Alta de libro nuevo
    document.getElementById('form-book-new').addEventListener('submit', async (e) => {
      e.preventDefault();
      const epubFile = document.getElementById('new-book-file').files[0];
      const quizFile = document.getElementById('new-book-quiz').files[0];
      if (!epubFile) return;

      const btn = document.getElementById('btn-save-new-book');
      btn.disabled = true;
      btn.textContent = 'Procesando...';
      try {
        let quizData = null;
        if (quizFile) quizData = await parseQuizFile(quizFile);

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
          quiz: quizData,
          quizFileName: quizFile ? quizFile.name : null,
          quizChapterOffset: 0,
          completedChapters: [],
          evaluatedChapters: [],
          progress: { chapterIdx: 0, pageRatio: 0, percent: 0, updatedAt: Date.now() },
          readerPrefs: { theme: 'light', font: 'atkinson', fontSize: 18 }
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
      updated.quizChapterOffset = Math.max(0, parseInt(document.getElementById('edit-book-offset').value || '0', 10));

      const newEpub = document.getElementById('edit-book-file').files[0];
      const newQuiz = document.getElementById('edit-book-quiz').files[0];

      try {
        if (newQuiz) {
          updated.quiz = await parseQuizFile(newQuiz);
          updated.quizFileName = newQuiz.name;
        }
        if (newEpub) {
          const inspected = await EpubParser.inspectMetadataOnly(newEpub);
          updated.fileName = newEpub.name;
          updated.fileSize = newEpub.size;
          updated.estimatedPages = inspected.estimatedPages;
          updated.detectedChapterCount = inspected.chapterCount;
          // Clampear solo si el nuevo EPUB tiene menos secciones que antes; conservar progreso intacto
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

    // Quitar quiz de un libro
    document.getElementById('btn-remove-quiz').addEventListener('click', async () => {
      const id = document.getElementById('edit-book-select').value;
      const existing = books.find((b) => b.id === id);
      if (!existing || !confirm('¿Quitar el quiz de este libro? Pasará a lectura libre.')) return;
      const updated = JSON.parse(JSON.stringify(existing));
      updated.quiz = null;
      updated.quizFileName = null;
      await LectorDB.saveBook(updated, null);
      showToast('Quiz eliminado');
      await reloadData();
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

    // Crear carpeta de manga nueva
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
      showToast(files.length > 0 ? `Carpeta creada con ${files.length} cap(s)` : 'Carpeta de manga creada');
      await reloadData();
      expandedMangaId = manga.id;
      switchTab('mangas');
    });

    // Selector editar manga
    document.getElementById('edit-manga-select').addEventListener('change', populateMangaEditForm);

    // Renombrar carpeta manga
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

    // Subir capítulos a manga existente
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
      showToast(`Se agregaron ${files.length} capítulo(s)`);
      await reloadData();
    });

    // Eliminar carpeta manga completa
    document.getElementById('btn-delete-manga').addEventListener('click', async () => {
      const id = document.getElementById('edit-manga-select').value;
      const manga = mangas.find((m) => m.id === id);
      if (!manga || !confirm(`¿Eliminar "${manga.name}" y todos sus capítulos?`)) return;
      await LectorDB.deleteManga(id);
      if (expandedMangaId === id) expandedMangaId = null;
      showToast('Carpeta eliminada');
      await reloadData();
    });

    // Copiar ejemplo JSON
    document.getElementById('quiz-json-example').textContent = QUIZ_EXAMPLE;
    document.getElementById('btn-copy-quiz-example').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(QUIZ_EXAMPLE);
        showToast('Ejemplo JSON copiado');
      } catch (_) {
        showToast('No se pudo copiar automáticamente');
      }
    });

    // Pedir almacenamiento persistente
    document.getElementById('btn-request-persist').addEventListener('click', async () => {
      if (navigator.storage && navigator.storage.persist) {
        const ok = await navigator.storage.persist();
        showToast(ok ? 'Almacenamiento protegido en el celular' : 'Chrome no activó la protección aún (instalá la PWA primero)');
        updateStorageInfo();
      }
    });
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
      const quizModal = document.getElementById('quiz-modal');
      if (quizModal && !quizModal.classList.contains('hidden')) {
        document.getElementById('btn-quiz-skip').click();
        return true;
      }
      return false;
    }
  };

  /* ---------------- INICIO ---------------- */
  document.addEventListener('DOMContentLoaded', () => {
    document.querySelector('.version-line').textContent = `Versión ${APP_VERSION}`;
    const apkRow = document.getElementById('apk-settings-row');
    const apkUrlBtn = document.getElementById('btn-change-github-url');
    if (apkRow && apkUrlBtn && window.AndroidBridge && typeof window.AndroidBridge.openUrlConfig === 'function') {
      apkRow.classList.remove('hidden');
      apkUrlBtn.addEventListener('click', () => window.AndroidBridge.openUrlConfig());
    }
    EpubReader.init();
    PdfReader.init();
    bindQuizEvents();
    bindEvents();
    registerSW();
    window.LectorNative.syncReaderState();
    reloadData();
  });
})();
