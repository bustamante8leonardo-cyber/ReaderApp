/* Motor de hábitos de lectura V2.1:
   - Arranca automáticamente al abrir un EPUB o PDF y se detiene al cerrar.
   - Regla estricta de 5 minutos: solo registra cada bloque completo de 5 min.
     Si se cierra antes de completar 5 min, ese parcial no se guarda.
   - Al cumplirse cada bloque de 5 min, muestra el aviso superior "+5 min" durante 1 segundo exacto.
   - Corte diario lógico: 03:00 AM a 03:00 AM del día siguiente.
   - Clasificación horaria: Día (06:00 a 18:00) y Noche (18:00 a 03:00; 03:00 a 06:00 también nocturno).
*/
const ReadingTracker = (() => {
  const BLOCK_MINUTES = 5;
  const BLOCK_MS = BLOCK_MINUTES * 60 * 1000; // 300.000 ms
  const TICK_MS = 1000;
  const PULSE_DURATION_MS = 1000; // 1 segundo exacto en pantalla
  const IDLE_PAUSE_MS = 10 * 60 * 1000; // Pausa de seguridad tras 10 min sin interacción

  let active = null;
  /* active = {
       itemId, itemTitle, type,
       accumulatedMs, lastTickAt, lastActivityAt,
       blockStartedAt, paused
     } */
  let tickInterval = null;
  let pulseTimer = null;
  let onUpdateListeners = [];

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /**
   * Fecha lógica YYYY-MM-DD con corte a las 03:00 AM.
   * Ej: Martes 02:15 AM -> pertenece al Lunes.
   */
  function getLogicalDateKey(ts = Date.now()) {
    const shifted = new Date(ts - 3 * 60 * 60 * 1000);
    return `${shifted.getFullYear()}-${pad2(shifted.getMonth() + 1)}-${pad2(shifted.getDate())}`;
  }

  function addDaysToKey(dateKey, deltaDays) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d + deltaDays, 12, 0, 0);
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }

  /**
   * Devuelve el lunes (YYYY-MM-DD) de la semana correspondiente a dateKey.
   */
  function getWeekStartKey(dateKey = getLogicalDateKey()) {
    const [y, m, d] = dateKey.split('-').map(Number);
    const dt = new Date(y, m - 1, d, 12, 0, 0);
    const day = dt.getDay(); // 0=Dom, 1=Lun, ..., 6=Sab
    const diffToMonday = day === 0 ? -6 : 1 - day;
    return addDaysToKey(dateKey, diffToMonday);
  }

  /**
   * Día: 06:00 a 17:59 | Noche: 18:00 a 03:00 (y madrugada 03:00 a 05:59).
   */
  function getReadingPeriod(ts = Date.now()) {
    const hour = new Date(ts).getHours();
    return hour >= 6 && hour < 18 ? 'day' : 'night';
  }

  function formatMinutes(totalMinutes) {
    const mins = Math.max(0, Math.round(totalMinutes));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m} min`;
    if (m === 0) return `${h} h`;
    return `${h} h ${m} min`;
  }

  /**
   * Aviso minimalista "+5 min" pegado arriba por 1 segundo exacto.
   */
  function showPulseToast(label = `+${BLOCK_MINUTES} min`) {
    const el = document.getElementById('reading-pulse-toast');
    if (!el) return;
    el.textContent = label;
    el.classList.add('visible');
    if (pulseTimer) clearTimeout(pulseTimer);
    pulseTimer = setTimeout(() => {
      el.classList.remove('visible');
      pulseTimer = null;
    }, PULSE_DURATION_MS);
  }

  function clearTicker() {
    if (tickInterval) {
      clearInterval(tickInterval);
      tickInterval = null;
    }
  }

  async function commitBlock(snapshot, blockEndTs) {
    const session = {
      id: LectorDB.genId('rs'),
      dateKey: getLogicalDateKey(blockEndTs),
      itemId: snapshot.itemId,
      itemTitle: snapshot.itemTitle,
      type: snapshot.type,
      minutes: BLOCK_MINUTES,
      period: getReadingPeriod(blockEndTs),
      startedAt: snapshot.blockStartedAt,
      endedAt: blockEndTs
    };

    try {
      await LectorDB.saveReadingSession(session);
      showPulseToast(`+${BLOCK_MINUTES} min`);
      notifyListeners(session);
    } catch (err) {
      console.error('Error guardando bloque de lectura:', err);
    }
  }

  function tick() {
    if (!active || active.paused || document.hidden) return;
    const now = Date.now();

    // Pausa automática si quedó la pantalla prendida sin tocarla por mucho tiempo
    if (now - active.lastActivityAt >= IDLE_PAUSE_MS) {
      active.paused = true;
      return;
    }

    const delta = Math.max(0, now - active.lastTickAt);
    active.lastTickAt = now;

    // Evita saltos artificiales si el sistema suspendió el WebView
    if (delta > 60 * 1000) return;

    active.accumulatedMs += delta;

    while (active.accumulatedMs >= BLOCK_MS) {
      active.accumulatedMs -= BLOCK_MS;
      const snapshot = {
        itemId: active.itemId,
        itemTitle: active.itemTitle,
        type: active.type,
        blockStartedAt: active.blockStartedAt
      };
      active.blockStartedAt = now;
      commitBlock(snapshot, now);
    }
  }

  /**
   * Inicia el conteo para un libro EPUB o un documento/carpeta PDF.
   * info: { itemId, itemTitle, type: 'epub' | 'pdf' }
   */
  function start(info = {}) {
    const normalized = typeof info === 'string'
      ? { itemId: info, itemTitle: info === 'pdf' ? 'PDF' : 'Libro', type: info === 'pdf' ? 'pdf' : 'epub' }
      : {
          itemId: info.itemId || 'unknown',
          itemTitle: info.itemTitle || (info.type === 'pdf' ? 'PDF' : 'Libro'),
          type: info.type === 'pdf' ? 'pdf' : 'epub'
        };

    // Si ya está activo con el mismo ítem, solo registra actividad
    if (active && active.itemId === normalized.itemId && active.type === normalized.type) {
      recordActivity();
      return;
    }

    // Si había otro ítem abierto, lo cerramos limpiamente
    stop();

    const now = Date.now();
    active = {
      itemId: normalized.itemId,
      itemTitle: normalized.itemTitle,
      type: normalized.type,
      accumulatedMs: 0,
      lastTickAt: now,
      lastActivityAt: now,
      blockStartedAt: now,
      paused: false
    };

    clearTicker();
    tickInterval = setInterval(tick, TICK_MS);
  }

  function recordActivity() {
    if (!active) return;
    const now = Date.now();
    active.lastActivityAt = now;
    if (active.paused) {
      active.paused = false;
      active.lastTickAt = now;
    }
  }

  function pause() {
    if (!active || active.paused) return;
    tick(); // Procesa cualquier bloque justo antes de pausar
    active.paused = true;
  }

  function resume() {
    if (!active || !active.paused) return;
    const now = Date.now();
    active.paused = false;
    active.lastTickAt = now;
    active.lastActivityAt = now;
  }

  /**
   * Detiene el cronómetro al salir del lector.
   * Si quedó un resto menor a 5 minutos, se descarta (regla estricta >= 5 min).
   */
  function stop() {
    if (active && !active.paused && !document.hidden) {
      tick();
    }
    clearTicker();
    active = null;
  }

  function onUpdate(fn) {
    if (typeof fn === 'function') onUpdateListeners.push(fn);
  }

  function notifyListeners(session) {
    onUpdateListeners.forEach((fn) => {
      try { fn(session); } catch (_) {}
    });
  }

  async function getMinutesForDate(dateKey = getLogicalDateKey()) {
    const list = await LectorDB.getReadingSessionsByDate(dateKey);
    return list.reduce((acc, s) => acc + (Number(s.minutes) || 0), 0);
  }

  // Pausar si la app pasa a segundo plano y reanudar si el usuario vuelve al lector abierto
  document.addEventListener('visibilitychange', () => {
    if (!active) return;
    if (document.hidden) {
      pause();
    } else {
      resume();
    }
  });

  window.addEventListener('pagehide', () => {
    if (active) pause();
  });

  return {
    BLOCK_MINUTES,
    BLOCK_MS,
    getLogicalDateKey,
    addDaysToKey,
    getWeekStartKey,
    getReadingPeriod,
    formatMinutes,
    showPulseToast,
    start,
    recordActivity,
    pause,
    resume,
    stop,
    getMinutesForDate,
    onUpdate
  };
})();
