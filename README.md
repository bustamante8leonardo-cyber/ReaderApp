# Lector Simple (V1.1.0 + APK Android)

Lector minimalista de libros `.epub` (con repaso por cuestionarios `.json`) y mangas `.pdf`, ahora con proyecto nativo Android (`WebView`) para pasar páginas con los botones físicos de volumen (**Volumen Abajo = siguiente**, **Volumen Arriba = anterior**) sin cambiar el volumen ni mostrar la barra lateral.

## Qué hay en este paquete

1. **Archivos web (V1.1.0)** en la raíz (`index.html`, `styles.css`, `app.js`, `db.js`, `epub-parser.js`, `epub-reader.js`, `pdf-reader.js`, `manifest.json`, `sw.js`, `ejemplo-quiz.json`, `icons/`):
   - Se actualizan al instante desde GitHub Pages (el Service Worker pasó a modo *network-first*).
   - Integran `window.LectorNative` para los botones de volumen, botón Atrás de Android y flechas del teclado.
   - Agregan un botón **"Cambiar enlace de GitHub"** dentro de **Más** (visible solo al abrir la app desde la APK).
2. **Proyecto Android** en `android/`:
   - Cáscara nativa `WebView` minimalista con ícono naranja liso `#F97316`.
   - Intercepta Volumen Abajo/Arriba **únicamente** mientras estás leyendo un EPUB o un PDF.
   - Permite seleccionar `.epub`, `.json` y múltiples `.pdf` sin bloqueos de MIME en Android.
   - Pantalla inicial simple para pegar tu URL de GitHub Pages la primera vez que abrís la APK.
3. **Compilación automática en GitHub Actions** en `.github/workflows/build-apk.yml`:
   - Compila el archivo `LectorSimple-v1.1.0.apk` gratis en la nube sin instalar Android Studio.

## Cómo compilar la APK

1. Subí todo el contenido de esta carpeta a tu repositorio de GitHub (asegurate de que también esté `.github/workflows/build-apk.yml`).
2. En GitHub, entrá a la pestaña **Actions → Compilar APK Android → Run workflow**.
3. Opcionalmente pegá tu enlace de GitHub Pages en el campo `app_url` (o dejalo vacío y pegalo la primera vez que abras la APK en el celular).
4. Cuando termine (unos 2–4 minutos, tilde verde), entrá al run y descargá **LectorSimple-APK** (viene comprimido en un `.zip`, descomprimilo para obtener `LectorSimple-v1.1.0.apk`).
