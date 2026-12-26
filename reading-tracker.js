/* Contador silencioso de lectura/estudio:
   - Corre en segundo plano sin mostrar reloj mientras leés.
   - Corte diario lógico: 03:00 AM a 03:00 AM.
   - Regla anti-trampa: solo guarda sesiones automáticas de lectura >= 10 minutos continuos.
*/
const ReadingTracker = (() => {
  const MIN_CONTINUOUS_MS = 10 * 60 * 1000; // 10 minutos exactos
  const INACTIVITY_TIMEOUT_MS = 5 * 60 * 1000; // 5 min sin actividad pausa la sesión

  let active = null; // { source, startedAt, lastActivityAt }
  let idleTimer = null;
  let onUpdateListeners = [];

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  /**
   * Devuelve la fecha lógica YYYY-MM-DD con corte a las 3:00 AM.
   * Ej: Martes 01:45 AM -> pertenece al Lunes.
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

  function formatMinutes(totalMinutes) {
    const mins = Math.max(0, Math.round(totalMinutes));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m} min`;
    if (m === 0) return `${h} h`;
    return `${h} h ${m} min`;
  }

  function clearIdleTimer() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
  }

  function scheduleIdleCheck() {
    clearIdleTimer();
    idleTimer = setTimeout(() => {
      if (active) {
        // Cierra la sesión hasta el último momento real de actividad
        stop(active.lastActivityAt);
      }
    }, INACTIVITY_TIMEOUT_MS);
  }

  function start(source = 'epub') {
    if (active) {
      recordActivity();
      return;
    }
    const now = Date.now();
    active = {
      source,
      startedAt: now,
      lastActivityAt: now
    };
    scheduleIdleCheck();
  }

  function recordActivity() {
    if (!active) return;
    active.lastActivityAt = Date.now();
    scheduleIdleCheck();
  }

  async function stop(endTs = Date.now()) {
    clearIdleTimer();
    if (!active) return false;

    const seg = active;
    active = null;

    const finalEnd = Math.min(endTs, Date.now());
    const durationMs = finalEnd - seg.startedAt;

    // Regla anti-trampa: solo cuenta si duró >= 10 minutos continuos
    if (durationMs < MIN_CONTINUOUS_MS) {
      return false;
    }

    const minutes = Math.round(durationMs / 60000);
    const session = {
      id: LectorDB.genId('rs'),
      dateKey: getLogicalDateKey(seg.startedAt),
      source: seg.source,
      startedAt: seg.startedAt,
      endedAt: finalEnd,
      minutes,
      manual: false
    };

    try {
      await LectorDB.saveReadingSession(session);
      notifyListeners();
      return true;
    } catch (err) {
      console.error('Error guardando sesión de lectura:', err);
      return false;
    }
  }

  async function addManualMinutes(minutes, dateKey = getLogicalDateKey(), source = 'manual') {
    const mins = Math.round(Number(minutes));
    if (!Number.isFinite(mins) || mins <= 0) return null;
    const now = Date.now();
    const session = {
      id: LectorDB.genId('rs'),
      dateKey,
      source,
      startedAt: now,
      endedAt: now,
      minutes: mins,
      manual: true
    };
    await LectorDB.saveReadingSession(session);
    notifyListeners();
    return session;
  }

  async function getMinutesForDate(dateKey = getLogicalDateKey()) {
    const list = await LectorDB.getReadingSessionsByDate(dateKey);
    return list.reduce((acc, s) => acc + (Number(s.minutes) || 0), 0);
  }

  async function getLastNDaysSummary(days = 14) {
    const all = await LectorDB.getAllReadingSessions();
    const map = new Map();
    for (const s of all) {
      if (!s.dateKey) continue;
      map.set(s.dateKey, (map.get(s.dateKey) || 0) + (Number(s.minutes) || 0));
    }
    const today = getLogicalDateKey();
    const result = [];
    for (let i = days - 1; i >= 0; i--) {
      const key = addDaysToKey(today, -i);
      result.push({
        dateKey: key,
        minutes: map.get(key) || 0
      });
    }
    return result;
  }

  function onUpdate(fn) {
    if (typeof fn === 'function') onUpdateListeners.push(fn);
  }

  function notifyListeners() {
    onUpdateListeners.forEach((fn) => {
      try { fn(); } catch (_) {}
    });
  }

  // Pausar/cerrar si se minimiza la app o cambia de pestaña
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && active) {
      stop(Date.now());
    }
  });
  window.addEventListener('pagehide', () => {
    if (active) stop(Date.now());
  });

  return {
    MIN_CONTINUOUS_MS,
    getLogicalDateKey,
    addDaysToKey,
    formatMinutes,
    start,
    recordActivity,
    stop,
    addManualMinutes,
    getMinutesForDate,
    getLastNDaysSummary,
    onUpdate
  };
})();
