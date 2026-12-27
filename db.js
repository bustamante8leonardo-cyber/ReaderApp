/* Capa IndexedDB V2.1:
   - Mantiene intactos los stores de libros (.epub) y carpetas PDF (.pdf)
   - Registra bloques de lectura de 5 min en readingSessions (con fecha lógica 03–03 hs y período día/noche)
   - Limpia módulos eliminados (sin códices, sin quizzes ni hábitos genéricos)
*/
const LectorDB = (() => {
  const DB_NAME = 'lector_simple_db';
  const DB_VERSION = 3;
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        const tx = e.target.transaction;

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

        /* Store de sesiones/bloques de lectura */
        let rs;
        if (!db.objectStoreNames.contains('readingSessions')) {
          rs = db.createObjectStore('readingSessions', { keyPath: 'id' });
          rs.createIndex('by_dateKey', 'dateKey', { unique: false });
          rs.createIndex('by_itemId', 'itemId', { unique: false });
        } else {
          rs = tx.objectStore('readingSessions');
          if (!rs.indexNames.contains('by_dateKey')) {
            rs.createIndex('by_dateKey', 'dateKey', { unique: false });
          }
          if (!rs.indexNames.contains('by_itemId')) {
            rs.createIndex('by_itemId', 'itemId', { unique: false });
          }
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

  /* ---------- CARPETAS PDF (stores mangas/mangaChapters/mangaFiles para compatibilidad) ---------- */
  function getAllMangas() {
    return open().then((db) =>
      reqToPromise(db.transaction('mangas', 'readonly').objectStore('mangas').getAll())
        .then((list) => list.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es')))
    );
  }

  function getManga(id) {
    return open().then((db) =>
      reqToPromise(db.transaction('mangas', 'readonly').objectStore('mangas').get(id))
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

  /* ---------- SESIONES / BLOQUES DE LECTURA ---------- */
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

  function getReadingSessionsByItem(itemId) {
    return open().then((db) =>
      reqToPromise(
        db.transaction('readingSessions', 'readonly')
          .objectStore('readingSessions')
          .index('by_itemId')
          .getAll(itemId)
      )
    );
  }

  /* ---------- PREFERENCIAS / META ---------- */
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

  function getAllMeta() {
    return open().then((db) =>
      reqToPromise(db.transaction('appMeta', 'readonly').objectStore('appMeta').getAll())
    );
  }

  /* ---------- BACKUP JSON ---------- */
  async function exportBackupData() {
    const [books, mangas, mangaChapters, readingSessions, appMeta] = await Promise.all([
      getAllBooks(),
      getAllMangas(),
      getAllMangaChapters(),
      getAllReadingSessions(),
      getAllMeta()
    ]);

    return {
      schemaVersion: 3,
      exportedAt: new Date().toISOString(),
      appTheme: localStorage.getItem('lector_app_theme') || 'abisal',
      books,
      mangas,
      mangaChapters,
      readingSessions,
      appMeta
    };
  }

  async function importBackupData(data) {
    if (!data || typeof data !== 'object') {
      throw new Error('Archivo de backup inválido.');
    }

    await runTx(['readingSessions', 'appMeta'], 'readwrite', (tx) => {
      if (Array.isArray(data.readingSessions)) {
        const rsStore = tx.objectStore('readingSessions');
        data.readingSessions.forEach((item) => {
          if (item && item.id) rsStore.put(item);
        });
      }
      if (Array.isArray(data.appMeta)) {
        const metaStore = tx.objectStore('appMeta');
        data.appMeta.forEach((item) => {
          if (item && item.key) metaStore.put(item);
        });
      }
    });

    if (typeof data.appTheme === 'string' && data.appTheme.trim()) {
      localStorage.setItem('lector_app_theme', data.appTheme.trim());
    }
  }

  return {
    genId,
    getAllBooks,
    getBook,
    getBookFile,
    saveBook,
    deleteBook,
    getAllMangas,
    getManga,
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
    getReadingSessionsByItem,
    getMeta,
    setMeta,
    getAllMeta,
    exportBackupData,
    importBackupData
  };
})();
