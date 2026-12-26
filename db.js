/* Capa IndexedDB V2.0: mantiene intactos books/mangas de V1.1.0 y agrega sesiones de lectura, hábitos y códices */
const LectorDB = (() => {
  const DB_NAME = 'lector_simple_db';
  const DB_VERSION = 2;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains('books')) {
          db.createObjectStore('books', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('bookFiles')) {
          db.createObjectStore('bookFiles', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('mangas')) {
          db.createObjectStore('mangas', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('mangaChapters')) {
          const chStore = db.createObjectStore('mangaChapters', { keyPath: 'id' });
          chStore.createIndex('by_mangaId', 'mangaId', { unique: false });
        }
        if (!db.objectStoreNames.contains('mangaFiles')) {
          db.createObjectStore('mangaFiles', { keyPath: 'id' });
        }
        /* Nuevos stores V2.0 */
        if (!db.objectStoreNames.contains('readingSessions')) {
          const rs = db.createObjectStore('readingSessions', { keyPath: 'id' });
          rs.createIndex('by_dateKey', 'dateKey', { unique: false });
        }
        if (!db.objectStoreNames.contains('habitLogs')) {
          db.createObjectStore('habitLogs', { keyPath: 'dateKey' });
        }
        if (!db.objectStoreNames.contains('customHabits')) {
          db.createObjectStore('customHabits', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('codices')) {
          db.createObjectStore('codices', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('appMeta')) {
          db.createObjectStore('appMeta', { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbPromise;
  }

  function runTx(storeNames, mode, fn) {
    return open().then(
      (db) =>
        new Promise((resolve, reject) => {
          const tx = db.transaction(storeNames, mode);
          let result;
          Promise.resolve(fn(tx))
            .then((res) => {
              result = res;
            })
            .catch(reject);
          tx.oncomplete = () => resolve(result);
          tx.onerror = () => reject(tx.error || new Error('Error en IndexedDB'));
          tx.onabort = () => reject(tx.error || new Error('Transacción cancelada'));
        })
    );
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function genId(prefix) {
    if (crypto && crypto.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  }

  /* ---------- LIBROS (EPUB) ---------- */
  function getAllBooks() {
    return open().then((db) =>
      reqToPromise(db.transaction('books', 'readonly').objectStore('books').getAll())
        .then((list) => list.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'es')))
    );
  }

  function getBook(id) {
    return open().then((db) =>
      reqToPromise(db.transaction('books', 'readonly').objectStore('books').get(id))
    );
  }

  function getBookFile(id) {
    return open().then((db) =>
      reqToPromise(db.transaction('bookFiles', 'readonly').objectStore('bookFiles').get(id))
        .then((rec) => (rec ? rec.blob : null))
    );
  }

  function saveBook(meta, blob) {
    const stores = blob ? ['books', 'bookFiles'] : ['books'];
    return runTx(stores, 'readwrite', (tx) => {
      tx.objectStore('books').put(meta);
      if (blob) tx.objectStore('bookFiles').put({ id: meta.id, blob });
    }).then(() => meta);
  }

  function deleteBook(id) {
    return runTx(['books', 'bookFiles'], 'readwrite', (tx) => {
      tx.objectStore('books').delete(id);
      tx.objectStore('bookFiles').delete(id);
    });
  }

  /* ---------- CARPETAS PDF (antes Mangas, mantiene mismos stores para compatibilidad) ---------- */
  function getAllMangas() {
    return open().then((db) =>
      reqToPromise(db.transaction('mangas', 'readonly').objectStore('mangas').getAll())
        .then((list) => list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es')))
    );
  }

  function saveManga(manga) {
    return runTx(['mangas'], 'readwrite', (tx) => {
      tx.objectStore('mangas').put(manga);
    }).then(() => manga);
  }

  function getChaptersByManga(mangaId) {
    return open().then((db) =>
      reqToPromise(
        db.transaction('mangaChapters', 'readonly')
          .objectStore('mangaChapters')
          .index('by_mangaId')
          .getAll(mangaId)
      )
    );
  }

  function getAllMangaChapters() {
    return open().then((db) =>
      reqToPromise(db.transaction('mangaChapters', 'readonly').objectStore('mangaChapters').getAll())
    );
  }

  function getChapterFile(id) {
    return open().then((db) =>
      reqToPromise(db.transaction('mangaFiles', 'readonly').objectStore('mangaFiles').get(id))
        .then((rec) => (rec ? rec.blob : null))
    );
  }

  function saveChapter(chapterMeta, blob) {
    const stores = blob ? ['mangaChapters', 'mangaFiles'] : ['mangaChapters'];
    return runTx(stores, 'readwrite', (tx) => {
      tx.objectStore('mangaChapters').put(chapterMeta);
      if (blob) tx.objectStore('mangaFiles').put({ id: chapterMeta.id, blob });
    }).then(() => chapterMeta);
  }

  function deleteChapter(id) {
    return runTx(['mangaChapters', 'mangaFiles'], 'readwrite', (tx) => {
      tx.objectStore('mangaChapters').delete(id);
      tx.objectStore('mangaFiles').delete(id);
    });
  }

  async function deleteManga(mangaId) {
    const chapters = await getChaptersByManga(mangaId);
    return runTx(['mangas', 'mangaChapters', 'mangaFiles'], 'readwrite', (tx) => {
      tx.objectStore('mangas').delete(mangaId);
      const chStore = tx.objectStore('mangaChapters');
      const fStore = tx.objectStore('mangaFiles');
      for (const ch of chapters) {
        chStore.delete(ch.id);
        fStore.delete(ch.id);
      }
    });
  }

  /* ---------- SESIONES DE LECTURA / ESTUDIO ---------- */
  function saveReadingSession(session) {
    return runTx(['readingSessions'], 'readwrite', (tx) => {
      tx.objectStore('readingSessions').put(session);
    }).then(() => session);
  }

  function getAllReadingSessions() {
    return open().then((db) =>
      reqToPromise(db.transaction('readingSessions', 'readonly').objectStore('readingSessions').getAll())
    );
  }

  function getReadingSessionsByDate(dateKey) {
    return open().then((db) =>
      reqToPromise(
        db.transaction('readingSessions', 'readonly')
          .objectStore('readingSessions')
          .index('by_dateKey')
          .getAll(dateKey)
      )
    );
  }

  /* ---------- HÁBITOS DIARIOS ---------- */
  function saveHabitLog(log) {
    return runTx(['habitLogs'], 'readwrite', (tx) => {
      tx.objectStore('habitLogs').put(log);
    }).then(() => log);
  }

  function getHabitLog(dateKey) {
    return open().then((db) =>
      reqToPromise(db.transaction('habitLogs', 'readonly').objectStore('habitLogs').get(dateKey))
    );
  }

  function getAllHabitLogs() {
    return open().then((db) =>
      reqToPromise(db.transaction('habitLogs', 'readonly').objectStore('habitLogs').getAll())
    );
  }

  function getAllCustomHabits() {
    return open().then((db) =>
      reqToPromise(db.transaction('customHabits', 'readonly').objectStore('customHabits').getAll())
        .then((list) => list.sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)))
    );
  }

  function saveCustomHabit(habit) {
    return runTx(['customHabits'], 'readwrite', (tx) => {
      tx.objectStore('customHabits').put(habit);
    }).then(() => habit);
  }

  function deleteCustomHabit(id) {
    return runTx(['customHabits'], 'readwrite', (tx) => {
      tx.objectStore('customHabits').delete(id);
    });
  }

  /* ---------- CÓDICES (UNIDADES: PERGAMINOS + RUNAS) ---------- */
  function getAllCodices() {
    return open().then((db) =>
      reqToPromise(db.transaction('codices', 'readonly').objectStore('codices').getAll())
        .then((list) => list.sort((a, b) => (a.title || '').localeCompare(b.title || '', 'es')))
    );
  }

  function saveCodex(codex) {
    return runTx(['codices'], 'readwrite', (tx) => {
      tx.objectStore('codices').put(codex);
    }).then(() => codex);
  }

  function deleteCodex(id) {
    return runTx(['codices'], 'readwrite', (tx) => {
      tx.objectStore('codices').delete(id);
    });
  }

  /* ---------- META / BACKUP ---------- */
  function getMeta(key) {
    return open().then((db) =>
      reqToPromise(db.transaction('appMeta', 'readonly').objectStore('appMeta').get(key))
        .then((r) => (r ? r.value : null))
    );
  }

  function setMeta(key, value) {
    return runTx(['appMeta'], 'readwrite', (tx) => {
      tx.objectStore('appMeta').put({ key, value });
    });
  }

  async function exportBackupData() {
    const [books, mangas, mangaChapters, readingSessions, habitLogs, customHabits, codices] =
      await Promise.all([
        getAllBooks(),
        getAllMangas(),
        getAllMangaChapters(),
        getAllReadingSessions(),
        getAllHabitLogs(),
        getAllCustomHabits(),
        getAllCodices()
      ]);
    return {
      schemaVersion: 2,
      exportedAt: new Date().toISOString(),
      books,
      mangas,
      mangaChapters,
      readingSessions,
      habitLogs,
      customHabits,
      codices
    };
  }

  async function importBackupData(data) {
    if (!data || typeof data !== 'object') throw new Error('Backup inválido.');
    const stores = ['readingSessions', 'habitLogs', 'customHabits', 'codices'];
    await runTx(stores, 'readwrite', (tx) => {
      if (Array.isArray(data.readingSessions)) {
        const s = tx.objectStore('readingSessions');
        data.readingSessions.forEach((item) => item && item.id && s.put(item));
      }
      if (Array.isArray(data.habitLogs)) {
        const s = tx.objectStore('habitLogs');
        data.habitLogs.forEach((item) => item && item.dateKey && s.put(item));
      }
      if (Array.isArray(data.customHabits)) {
        const s = tx.objectStore('customHabits');
        data.customHabits.forEach((item) => item && item.id && s.put(item));
      }
      if (Array.isArray(data.codices)) {
        const s = tx.objectStore('codices');
        data.codices.forEach((item) => item && item.id && s.put(item));
      }
    });
  }

  return {
    genId,
    getAllBooks,
    getBook,
    getBookFile,
    saveBook,
    deleteBook,
    getAllMangas,
    saveManga,
    getChaptersByManga,
    getAllMangaChapters,
    getChapterFile,
    saveChapter,
    deleteChapter,
    deleteManga,
    saveReadingSession,
    getAllReadingSessions,
    getReadingSessionsByDate,
    saveHabitLog,
    getHabitLog,
    getAllHabitLogs,
    getAllCustomHabits,
    saveCustomHabit,
    deleteCustomHabit,
    getAllCodices,
    saveCodex,
    deleteCodex,
    getMeta,
    setMeta,
    exportBackupData,
    importBackupData
  };
})();
