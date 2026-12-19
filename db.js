/* Capa IndexedDB: separa metadatos de blobs binarios para fluidez en celulares */
const LectorDB = (() => {
  const DB_NAME = 'lector_simple_db';
  const DB_VERSION = 1;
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

  /* ---------- MANGAS (PDF) ---------- */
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
    deleteManga
  };
})();
