# Lector Simple (PWA V1.0.0)

Lector minimalista de libros `.epub` (con repaso por cuestionarios `.json`) y mangas `.pdf` pensado para Android (como un Moto G22). Funciona 100% local y offline una vez abierto en el navegador.

## Qué subir a GitHub

Subí **todo el contenido** de esta carpeta directamente a la raíz de un repositorio público en GitHub:

- `index.html`
- `styles.css`
- `app.js`
- `db.js`
- `epub-parser.js`
- `epub-reader.js`
- `pdf-reader.js`
- `manifest.json`
- `sw.js`
- `ejemplo-quiz.json`
- `icons/icon-192.png`
- `icons/icon-512.png`
- `icons/apple-touch-icon.png`

## Cómo publicarlo con GitHub Pages (gratis)

1. Creá un repositorio nuevo en GitHub (por ejemplo `lector-simple`).
2. Subí los archivos (y la carpeta `icons/`).
3. Entrá a **Settings → Pages**.
4. En **Build and deployment → Branch**, elegí `main` y carpeta `/ (root)`, y tocá **Save**.
5. En 1 o 2 minutos te dará una URL tipo `https://TU-USUARIO.github.io/lector-simple/`.

## Cómo instalarlo en tu Moto G22

1. Abrí esa URL en **Chrome** (con Wi-Fi la primera vez, así guarda offline los lectores y las fuentes).
2. Tocá el menú de tres puntos (`⋮`) → **Agregar a la pantalla principal** / **Instalar app**.
3. Opcional: andá a la pestaña **Más** y tocá **Proteger datos** para pedirle a Android que no limpie la biblioteca.

## Formato sugerido para capítulos de manga (PDF)

Nombrá los archivos con ceros a la izquierda para asegurar el orden automático:
- `001.pdf`
- `002.pdf`
- `012.5.pdf`
- `013.pdf`

## Cómo armar el Quiz (.json) para libros

En `ejemplo-quiz.json` tenés una plantilla. Recordá que `correcta` empieza en **0** (0 = primera opción, 1 = segunda, 2 = tercera).
