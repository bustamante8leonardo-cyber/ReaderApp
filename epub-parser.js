/* Parser ligero de EPUB (EPUB 2 y 3) sobre JSZip */
const EpubParser = (() => {
  const FRONT_MATTER_RE = /^(cover|portada|cubierta|title\s*page|t[íi]tulo|copyright|cr[ée]ditos|legal|dedicatoria|dedication|sinopsis|tabla de contenidos|contents|toc|[íi]ndice|about the author|sobre el autor)$/i;

  function normalizePath(path) {
    if (!path) return '';
    let p = path.split('#')[0].split('?')[0];
    try {
      p = decodeURIComponent(p);
    } catch (_) {}
    p = p.replace(/\\/g, '/').replace(/^\/+/, '');
    const parts = [];
    for (const seg of p.split('/')) {
      if (!seg || seg === '.') continue;
      if (seg === '..') parts.pop();
      else parts.push(seg);
    }
    return parts.join('/');
  }

  function resolveRelative(baseFilePath, relativeRef) {
    if (!relativeRef) return '';
    if (/^(https?:|data:|blob:|mailto:)/i.test(relativeRef)) return relativeRef;
    if (relativeRef.startsWith('/')) return normalizePath(relativeRef);
    const baseDir = baseFilePath.includes('/')
      ? baseFilePath.slice(0, baseFilePath.lastIndexOf('/'))
      : '';
    return normalizePath(baseDir ? `${baseDir}/${relativeRef}` : relativeRef);
  }

  function findZipEntry(zip, path) {
    const target = normalizePath(path);
    if (zip.files[target]) return zip.files[target];
    const lower = target.toLowerCase();
    for (const key of Object.keys(zip.files)) {
      if (normalizePath(key).toLowerCase() === lower) return zip.files[key];
    }
    return null;
  }

  function parseXmlOrHtml(rawText) {
    const parser = new DOMParser();
    const xmlDoc = parser.parseFromString(rawText, 'application/xml');
    if (!xmlDoc.querySelector('parsererror')) return xmlDoc;
    return parser.parseFromString(rawText, 'text/html');
  }

  function getTextByLocalName(parent, localName) {
    const els = parent.getElementsByTagName('*');
    for (const el of els) {
      if (el.localName === localName || el.nodeName.endsWith(`:${localName}`)) {
        const val = (el.textContent || '').trim();
        if (val) return val;
      }
    }
    return '';
  }

  function guessMime(path) {
    const ext = path.split('.').pop().toLowerCase();
    const map = {
      jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
      gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml'
    };
    return map[ext] || 'application/octet-stream';
  }

  async function extractTocMap(zip, opfPath, manifestById) {
    const map = {};
    // Buscar NCX (EPUB 2) o nav (EPUB 3)
    const items = Object.values(manifestById);
    const navItem = items.find((it) => (it.properties || '').split(/\s+/).includes('nav'));
    const ncxItem = items.find((it) => it.mediaType === 'application/x-dtbncx+xml' || /\.ncx$/i.test(it.href));

    if (navItem) {
      const entry = findZipEntry(zip, navItem.fullPath);
      if (entry) {
        const doc = parseXmlOrHtml(await entry.async('string'));
        doc.querySelectorAll('nav a[href]').forEach((a) => {
          const href = resolveRelative(navItem.fullPath, a.getAttribute('href'));
          const label = (a.textContent || '').replace(/\s+/g, ' ').trim();
          if (href && label && !map[href]) map[href] = label;
        });
      }
    }

    if (Object.keys(map).length === 0 && ncxItem) {
      const entry = findZipEntry(zip, ncxItem.fullPath);
      if (entry) {
        const doc = parseXmlOrHtml(await entry.async('string'));
        doc.querySelectorAll('navPoint').forEach((np) => {
          const textEl = np.querySelector('navLabel text');
          const contentEl = np.querySelector('content[src]');
          if (!contentEl) return;
          const href = resolveRelative(ncxItem.fullPath, contentEl.getAttribute('src'));
          const label = textEl ? textEl.textContent.replace(/\s+/g, ' ').trim() : '';
          if (href && label && !map[href]) map[href] = label;
        });
      }
    }
    return map;
  }

  async function openBook(blob) {
    if (typeof JSZip === 'undefined') {
      throw new Error('No se cargó la librería JSZip. Verificá tu conexión la primera vez.');
    }
    const zip = await JSZip.loadAsync(blob);

    // 1. container.xml
    const containerEntry = findZipEntry(zip, 'META-INF/container.xml');
    if (!containerEntry) throw new Error('Archivo EPUB inválido (falta container.xml).');
    const containerDoc = parseXmlOrHtml(await containerEntry.async('string'));
    const rootfile = containerDoc.querySelector('rootfile[full-path]');
    if (!rootfile) throw new Error('Archivo EPUB inválido (falta rootfile OPF).');
    const opfPath = normalizePath(rootfile.getAttribute('full-path'));

    // 2. OPF
    const opfEntry = findZipEntry(zip, opfPath);
    if (!opfEntry) throw new Error('No se encontró el archivo OPF dentro del EPUB.');
    const opfDoc = parseXmlOrHtml(await opfEntry.async('string'));

    const metadata = {
      title: getTextByLocalName(opfDoc, 'title'),
      author: getTextByLocalName(opfDoc, 'creator'),
      genre: getTextByLocalName(opfDoc, 'subject')
    };

    const manifestById = {};
    opfDoc.querySelectorAll('manifest > item').forEach((item) => {
      const id = item.getAttribute('id');
      const href = item.getAttribute('href');
      if (!id || !href) return;
      manifestById[id] = {
        id,
        href,
        fullPath: resolveRelative(opfPath, href),
        mediaType: item.getAttribute('media-type') || '',
        properties: item.getAttribute('properties') || ''
      };
    });

    const spineItems = [];
    opfDoc.querySelectorAll('spine > itemref').forEach((ref) => {
      const idref = ref.getAttribute('idref');
      const it = manifestById[idref];
      if (it && ref.getAttribute('linear') !== 'no') spineItems.push(it);
    });

    if (spineItems.length === 0) throw new Error('El EPUB no contiene capítulos legibles.');

    const tocMap = await extractTocMap(zip, opfPath, manifestById);
    const chapters = [];
    let cumulativeChars = 0;
    let logicalChapterCounter = 0;

    for (let i = 0; i < spineItems.length; i++) {
      const item = spineItems[i];
      const entry = findZipEntry(zip, item.fullPath);
      let charLen = 0;
      let heading = '';
      let hasImage = false;
      if (entry) {
        const htmlText = await entry.async('string');
        const doc = parseXmlOrHtml(htmlText);
        const body = doc.querySelector('body') || doc.documentElement;
        if (body) {
          const cloned = body.cloneNode(true);
          cloned.querySelectorAll('script, style').forEach((el) => el.remove());
          const plain = (cloned.textContent || '').replace(/\s+/g, ' ').trim();
          charLen = plain.length;
          hasImage = !!cloned.querySelector('img, image');
          const hEl = cloned.querySelector('h1, h2, h3');
          if (hEl) heading = (hEl.textContent || '').replace(/\s+/g, ' ').trim();
        }
      }

      const label = tocMap[item.fullPath] || heading || `Sección ${i + 1}`;
      const isFrontMatter = (charLen < 350 && !/cap[íi]tulo|chapter/i.test(label)) ||
        (FRONT_MATTER_RE.test(label.trim()) && charLen < 2000);

      let logicalNumber = null;
      if (!isFrontMatter) {
        logicalChapterCounter += 1;
        logicalNumber = logicalChapterCounter;
      }

      const weightChars = Math.max(charLen, hasImage ? 400 : 100);
      chapters.push({
        spineIndex: i,
        fullPath: item.fullPath,
        label: label.slice(0, 80),
        chars: weightChars,
        rawChars: charLen,
        cumulativeChars,
        isFrontMatter: logicalNumber === null,
        logicalNumber
      });
      cumulativeChars += weightChars;
    }

    const totalChars = Math.max(1, cumulativeChars);
    const estimatedPages = Math.max(1, Math.round(totalChars / 1500));

    return {
      zip,
      metadata,
      chapters,
      totalChars,
      estimatedPages,
      async loadChapterHtml(spineIndex, blobUrlsOut) {
        const ch = chapters[spineIndex];
        if (!ch) return '<p>Capítulo no encontrado.</p>';
        const entry = findZipEntry(zip, ch.fullPath);
        if (!entry) return '<p>No se pudo abrir esta sección.</p>';
        const raw = await entry.async('string');
        const doc = parseXmlOrHtml(raw);
        const body = doc.querySelector('body') || doc.documentElement;
        if (!body) return '';

        const wrapper = document.createElement('div');
        wrapper.innerHTML = body.innerHTML || '';

        // Limpiar etiquetas peligrosas o que rompen estilo del lector
        wrapper.querySelectorAll('script, style, link, meta, title, iframe, object, embed').forEach((n) => n.remove());
        wrapper.querySelectorAll('*').forEach((el) => {
          el.removeAttribute('style');
          el.removeAttribute('bgcolor');
          el.removeAttribute('color');
          el.removeAttribute('onclick');
          el.removeAttribute('onload');
          // Deshabilitar links externos accidentales
          if (el.tagName && el.tagName.toLowerCase() === 'a') {
            el.removeAttribute('href');
          }
        });

        // Resolver imágenes locales dentro del ZIP
        const imgs = wrapper.querySelectorAll('img[src]');
        for (const img of imgs) {
          const src = img.getAttribute('src');
          if (!src || /^(data:|blob:|https?:)/i.test(src)) continue;
          const imgPath = resolveRelative(ch.fullPath, src);
          const imgEntry = findZipEntry(zip, imgPath);
          if (imgEntry) {
            const arrBuf = await imgEntry.async('arraybuffer');
            const url = URL.createObjectURL(new Blob([arrBuf], { type: guessMime(imgPath) }));
            blobUrlsOut.push(url);
            img.setAttribute('src', url);
          }
        }

        // Soportar SVG <image href / xlink:href> (típico en portadas)
        const svgImgs = wrapper.querySelectorAll('image');
        for (const simg of svgImgs) {
          const href = simg.getAttribute('href') || simg.getAttribute('xlink:href');
          if (!href || /^(data:|blob:|https?:)/i.test(href)) continue;
          const imgPath = resolveRelative(ch.fullPath, href);
          const imgEntry = findZipEntry(zip, imgPath);
          if (imgEntry) {
            const arrBuf = await imgEntry.async('arraybuffer');
            const url = URL.createObjectURL(new Blob([arrBuf], { type: guessMime(imgPath) }));
            blobUrlsOut.push(url);
            simg.setAttribute('href', url);
            simg.setAttribute('xlink:href', url);
          }
        }

        return wrapper.innerHTML;
      }
    };
  }

  async function inspectMetadataOnly(blob) {
    const book = await openBook(blob);
    return {
      metadata: book.metadata,
      estimatedPages: book.estimatedPages,
      totalChars: book.totalChars,
      chapterCount: book.chapters.filter((c) => c.logicalNumber !== null).length,
      spineCount: book.chapters.length
    };
  }

  return { openBook, inspectMetadataOnly };
})();
