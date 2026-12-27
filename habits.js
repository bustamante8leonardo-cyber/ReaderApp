/* Pestaña Hábitos de Lectura V2.1:
   - Resumen superior: Hoy (03–03 hs), Total general y Racha de días consecutivos.
   - Avance semanal navegable (Lun–Dom): total semanal, balance Día (6–18 hs) vs Noche (18–3 hs),
     gráfico de 7 barras y listado de libros/PDFs leídos esa semana.
   - Tiempo acumulado histórico por libro y carpeta PDF.
*/
const HabitsView = (() => {
  const DAY_LABELS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
  const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

  let weekOffset = 0; // 0 = semana actual, -1 = semana pasada, etc.
  const els = {};

  function cacheEls() {
    els.todayRead = document.getElementById('habits-today-read');
    els.totalRead = document.getElementById('habits-total-read');
    els.streakVal = document.getElementById('habits-streak-val');

    els.weeklyRangeLabel = document.getElementById('weekly-range-label');
    els.btnWeekPrev = document.getElementById('btn-week-prev');
    els.btnWeekNext = document.getElementById('btn-week-next');
    els.weeklyTotalTime = document.getElementById('weekly-total-time');

    els.periodVerdict = document.getElementById('weekly-period-verdict');
    els.dayBar = document.getElementById('weekly-day-bar');
    els.nightBar = document.getElementById('weekly-night-bar');
    els.dayMins = document.getElementById('weekly-day-mins');
    els.nightMins = document.getElementById('weekly-night-mins');

    els.weeklyBars = document.getElementById('weekly-bars');
    els.weeklyBooksList = document.getElementById('weekly-books-list');
    els.alltimeBooksList = document.getElementById('alltime-books-list');
  }

  function formatShortDate(dateKey) {
    const [, m, d] = dateKey.split('-').map(Number);
    return `${d} ${MONTHS_SHORT[m - 1] || ''}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function resolveSessionPeriod(session) {
    if (session.period === 'day' || session.period === 'night') {
      return session.period;
    }
    const ts = session.endedAt || session.startedAt;
    if (ts) return ReadingTracker.getReadingPeriod(ts);
    return 'night';
  }

  function computeStreak(minutesByDate, todayKey) {
    let streak = 0;
    let cursor = todayKey;

    // Si hoy todavía no leíste, empezamos a verificar desde ayer para no mostrar 0 mientras el día sigue en curso
    if ((minutesByDate.get(cursor) || 0) <= 0) {
      cursor = ReadingTracker.addDaysToKey(cursor, -1);
    }

    while ((minutesByDate.get(cursor) || 0) > 0) {
      streak += 1;
      cursor = ReadingTracker.addDaysToKey(cursor, -1);
    }
    return streak;
  }

  function aggregateByItem(sessions, titleLookup) {
    const map = new Map();
    for (const s of sessions) {
      const mins = Number(s.minutes) || 0;
      if (mins <= 0) continue;
      const type = s.type === 'pdf' || s.source === 'pdf' ? 'pdf' : 'epub';
      const itemId = s.itemId || `${type}_legacy`;
      const lookup = titleLookup.get(itemId);
      const title =
        (lookup && lookup.title) ||
        s.itemTitle ||
        (type === 'pdf' ? 'Lectura PDF' : 'Lectura EPUB');

      const existing = map.get(itemId);
      if (existing) {
        existing.minutes += mins;
      } else {
        map.set(itemId, { itemId, title, type, minutes: mins });
      }
    }
    return Array.from(map.values()).sort((a, b) => b.minutes - a.minutes);
  }

  function renderRankList(ulEl, items, emptyMessage) {
    if (!ulEl) return;
    if (!items.length) {
      ulEl.innerHTML = `<li class="reading-rank-item"><span class="hint">${escapeHtml(emptyMessage)}</span></li>`;
      return;
    }
    ulEl.innerHTML = items
      .map(
        (item) => `
          <li class="reading-rank-item">
            <div class="reading-rank-info">
              <span class="type-badge">${item.type === 'pdf' ? 'PDF' : 'EPUB'}</span>
              <span class="reading-rank-title">${escapeHtml(item.title)}</span>
            </div>
            <span class="reading-rank-mins">${ReadingTracker.formatMinutes(item.minutes)}</span>
          </li>`
      )
      .join('');
  }

  function renderPeriodBalance(dayMinutes, nightMinutes) {
    const total = dayMinutes + nightMinutes;
    els.dayMins.textContent = ReadingTracker.formatMinutes(dayMinutes);
    els.nightMins.textContent = ReadingTracker.formatMinutes(nightMinutes);

    if (total <= 0) {
      els.periodVerdict.textContent = 'Sin lectura registrada esta semana';
      els.dayBar.style.width = '50%';
      els.nightBar.style.width = '50%';
      return;
    }

    const dayPct = Math.round((dayMinutes / total) * 100);
    const nightPct = 100 - dayPct;
    els.dayBar.style.width = `${dayPct}%`;
    els.nightBar.style.width = `${nightPct}%`;

    if (dayMinutes > nightMinutes) {
      els.periodVerdict.textContent = `Leés más de día (${dayPct}% día · ${nightPct}% noche)`;
    } else if (nightMinutes > dayMinutes) {
      els.periodVerdict.textContent = `Leés más de noche (${nightPct}% noche · ${dayPct}% día)`;
    } else {
      els.periodVerdict.textContent = 'Balance exacto: 50% de día y 50% de noche';
    }
  }

  function renderWeeklyBars(weekKeys, minutesByDate, todayKey) {
    const values = weekKeys.map((key) => minutesByDate.get(key) || 0);
    const maxVal = Math.max(30, ...values);

    els.weeklyBars.innerHTML = weekKeys
      .map((key, idx) => {
        const mins = values[idx];
        const heightPct = mins > 0 ? Math.max(8, Math.round((mins / maxVal) * 100)) : 4;
        const valText = mins > 0 ? `${mins}m` : '';
        const isToday = key === todayKey;
        return `
          <div class="chart-col">
            <span class="chart-val">${valText}</span>
            <div class="chart-track">
              <div class="chart-bar${isToday ? ' today' : ''}" style="height: ${heightPct}%;"></div>
            </div>
            <span class="chart-lbl">${DAY_LABELS[idx]}</span>
          </div>`;
      })
      .join('');
  }

  async function render() {
    if (!els.todayRead) return;

    const [sessions, books, mangas] = await Promise.all([
      LectorDB.getAllReadingSessions(),
      LectorDB.getAllBooks(),
      LectorDB.getAllMangas()
    ]);

    // Mapa actualizado de títulos (por si renombraste un libro o carpeta PDF)
    const titleLookup = new Map();
    for (const b of books) {
      titleLookup.set(b.id, { title: b.title || 'Libro', type: 'epub' });
    }
    for (const m of mangas) {
      titleLookup.set(m.id, { title: m.name || 'PDF', type: 'pdf' });
    }

    const todayKey = ReadingTracker.getLogicalDateKey();
    const minutesByDate = new Map();
    let totalAllMinutes = 0;

    for (const s of sessions) {
      const mins = Number(s.minutes) || 0;
      if (mins <= 0 || !s.dateKey) continue;
      totalAllMinutes += mins;
      minutesByDate.set(s.dateKey, (minutesByDate.get(s.dateKey) || 0) + mins);
    }

    const todayMinutes = minutesByDate.get(todayKey) || 0;
    const streak = computeStreak(minutesByDate, todayKey);

    els.todayRead.textContent = ReadingTracker.formatMinutes(todayMinutes);
    els.totalRead.textContent = ReadingTracker.formatMinutes(totalAllMinutes);
    els.streakVal.textContent = streak === 1 ? '1 día' : `${streak} días`;

    // Semana seleccionada (Lunes a Domingo)
    const currentMonday = ReadingTracker.getWeekStartKey(todayKey);
    const selectedMonday = ReadingTracker.addDaysToKey(currentMonday, weekOffset * 7);
    const weekKeys = [];
    for (let i = 0; i < 7; i++) {
      weekKeys.push(ReadingTracker.addDaysToKey(selectedMonday, i));
    }
    const weekKeySet = new Set(weekKeys);
    const selectedSunday = weekKeys[6];

    const rangeText = `${formatShortDate(selectedMonday)} – ${formatShortDate(selectedSunday)}`;
    els.weeklyRangeLabel.textContent =
      weekOffset === 0 ? `Esta semana · ${rangeText}` : rangeText;
    els.btnWeekNext.disabled = weekOffset >= 0;

    const weekSessions = sessions.filter((s) => s.dateKey && weekKeySet.has(s.dateKey));
    let weekTotalMins = 0;
    let dayMins = 0;
    let nightMins = 0;

    for (const s of weekSessions) {
      const mins = Number(s.minutes) || 0;
      if (mins <= 0) continue;
      weekTotalMins += mins;
      if (resolveSessionPeriod(s) === 'day') {
        dayMins += mins;
      } else {
        nightMins += mins;
      }
    }

    els.weeklyTotalTime.textContent = ReadingTracker.formatMinutes(weekTotalMins);
    renderPeriodBalance(dayMins, nightMins);
    renderWeeklyBars(weekKeys, minutesByDate, todayKey);

    const weeklyItems = aggregateByItem(weekSessions, titleLookup);
    renderRankList(
      els.weeklyBooksList,
      weeklyItems,
      'Todavía no registraste bloques de 5 min en esta semana.'
    );

    const allTimeItems = aggregateByItem(sessions, titleLookup);
    renderRankList(
      els.alltimeBooksList,
      allTimeItems,
      'Abrí un libro o PDF y leé al menos 5 minutos para empezar a registrar tu avance.'
    );
  }

  function init() {
    cacheEls();
    if (els.btnWeekPrev) {
      els.btnWeekPrev.addEventListener('click', () => {
        weekOffset -= 1;
        render();
      });
    }
    if (els.btnWeekNext) {
      els.btnWeekNext.addEventListener('click', () => {
        if (weekOffset < 0) {
          weekOffset += 1;
          render();
        }
      });
    }
    if (typeof ReadingTracker !== 'undefined') {
      ReadingTracker.onUpdate(() => {
        render();
      });
    }
  }

  return { init, render };
})();
