/* Módulo de Hábitos, Estadísticas de Lectura (14 días), Calendario estilo GitHub y Reporte PDF */
const HabitsModule = (() => {
  const DEFAULT_HABITS = [
    { id: 'read_focus', label: 'Lectura / Estudio (>= 10 min)', icon: '📖', isAutoRead: true },
    { id: 'no_distractions', label: 'Bloque sin distracciones', icon: '🎯' },
    { id: 'review_notes', label: 'Repaso de Códices / Apuntes', icon: '📜' },
    { id: 'sleep_routine', label: 'Cierre de pantallas antes de dormir', icon: '🌙' }
  ];

  let customHabits = [];
  let habitLogsMap = new Map(); // dateKey -> log
  let readingByDateMap = new Map(); // dateKey -> total minutes
  let selectedDateKey = null;
  let initialized = false;

  const MONTHS_ES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const DAYS_ES = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

  function getTodayKey() {
    return ReadingTracker.getLogicalDateKey();
  }

  function parseDateKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }

  function formatShortDate(key) {
    const dt = parseDateKey(key);
    return `${DAYS_ES[dt.getDay()]} ${dt.getDate()}/${dt.getMonth() + 1}`;
  }

  function formatFriendlyDay(key, todayKey) {
    if (key === todayKey) return 'Hoy';
    if (key === ReadingTracker.addDaysToKey(todayKey, -1)) return 'Ayer';
    return formatShortDate(key);
  }

  function getAllHabitDefs() {
    return [
      ...DEFAULT_HABITS,
      ...customHabits.map((h) => ({
        id: h.id,
        label: h.label,
        icon: h.icon || '✦',
        custom: true
      }))
    ];
  }

  function getOrCreateLog(dateKey) {
    const existing = habitLogsMap.get(dateKey);
    if (existing) {
      return {
        dateKey,
        checks: { ...(existing.checks || {}) },
        morningBonus: Boolean(existing.morningBonus),
        note: existing.note || ''
      };
    }
    return {
      dateKey,
      checks: {},
      morningBonus: false,
      note: ''
    };
  }

  function computeDayStats(dateKey) {
    const defs = getAllHabitDefs();
    const log = getOrCreateLog(dateKey);
    const readMins = readingByDateMap.get(dateKey) || 0;

    let completed = 0;
    for (const def of defs) {
      const checked = def.isAutoRead
        ? Boolean(log.checks[def.id] || readMins >= 10)
        : Boolean(log.checks[def.id]);
      if (checked) completed++;
    }

    const total = defs.length || 1;
    const ratio = completed / total;
    const bonus = Boolean(log.morningBonus);
    const allDone = completed === total;

    // Nivel 0..4 estilo GitHub
    let level = 0;
    if (completed > 0 || readMins >= 10 || bonus) {
      if (ratio >= 1 && (bonus || readMins >= 30)) level = 4;
      else if (ratio >= 0.75) level = 3;
      else if (ratio >= 0.45) level = 2;
      else level = 1;
    }

    // Estrellas y bordes plateados / dorados
    // - Estrella: si hizo bono matutino (7:30-8:00) o completó 100%
    // - Borde dorado: 100% hábitos + bono matutino (o >= 45 min lectura + 100%)
    // - Borde plateado: 100% hábitos (o bono + >= 50% hábitos)
    const hasGoldBorder = allDone && (bonus || readMins >= 45);
    const hasSilverBorder = !hasGoldBorder && (allDone || (bonus && ratio >= 0.5));
    const hasStar = bonus || hasGoldBorder;

    return {
      dateKey,
      completed,
      total,
      ratio,
      readMins,
      bonus,
      level,
      hasStar,
      hasSilverBorder,
      hasGoldBorder
    };
  }

  function computeStreak() {
    const today = getTodayKey();
    let streak = 0;
    for (let i = 0; i < 365; i++) {
      const key = ReadingTracker.addDaysToKey(today, -i);
      const st = computeDayStats(key);
      if (st.completed > 0 || st.readMins >= 10 || st.bonus) {
        streak++;
      } else {
        // Si hoy todavía no registró nada, no cortar la racha que venía hasta ayer
        if (i === 0) continue;
        break;
      }
    }
    return streak;
  }

  async function refreshData() {
    const [logs, customs, sessions] = await Promise.all([
      LectorDB.getAllHabitLogs(),
      LectorDB.getAllCustomHabits(),
      LectorDB.getAllReadingSessions()
    ]);

    habitLogsMap = new Map();
    for (const l of logs) {
      if (l && l.dateKey) habitLogsMap.set(l.dateKey, l);
    }

    customHabits = customs || [];

    readingByDateMap = new Map();
    for (const s of sessions) {
      if (!s || !s.dateKey) continue;
      readingByDateMap.set(s.dateKey, (readingByDateMap.get(s.dateKey) || 0) + (Number(s.minutes) || 0));
    }

    const today = getTodayKey();
    const valid5Days = getLast5DateKeys();
    if (!selectedDateKey || !valid5Days.includes(selectedDateKey)) {
      selectedDateKey = today;
    }

    renderAll();
  }

  function getLast5DateKeys() {
    const today = getTodayKey();
    const arr = [];
    for (let i = 0; i < 5; i++) {
      arr.push(ReadingTracker.addDaysToKey(today, -i));
    }
    return arr;
  }

  function renderAll() {
    renderDaySelector();
    renderSummaryBanner();
    renderChecklist();
    renderGithubCalendar();
    render14DayChart();
    renderCustomHabitsManager();
  }

  function renderDaySelector() {
    const container = document.getElementById('habits-day-pills');
    if (!container) return;
    const today = getTodayKey();
    const keys = getLast5DateKeys();

    container.innerHTML = '';
    for (const key of keys) {
      const st = computeDayStats(key);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-pill' + (key === selectedDateKey ? ' active' : '');
      if (st.hasGoldBorder) btn.classList.add('pill-gold');
      else if (st.hasSilverBorder) btn.classList.add('pill-silver');

      const label = formatFriendlyDay(key, today);
      const starHtml = st.hasStar ? ' <span class="pill-star">★</span>' : '';
      btn.innerHTML = `<span class="day-pill-name">${label}${starHtml}</span><span class="day-pill-meta">${st.completed}/${st.total}</span>`;
      btn.addEventListener('click', () => {
        selectedDateKey = key;
        renderAll();
      });
      container.appendChild(btn);
    }
  }

  function renderSummaryBanner() {
    const today = getTodayKey();
    const st = computeDayStats(selectedDateKey || today);
    const streak = computeStreak();

    const elRead = document.getElementById('habits-today-read');
    const elStreak = document.getElementById('habits-streak-val');
    const elScore = document.getElementById('habits-day-score');
    const elDateLabel = document.getElementById('habits-selected-date-label');

    if (elRead) elRead.textContent = ReadingTracker.formatMinutes(st.readMins);
    if (elStreak) elStreak.textContent = `${streak} ${streak === 1 ? 'día' : 'días'}`;
    if (elScore) elScore.textContent = `${st.completed}/${st.total}`;
    if (elDateLabel) {
      elDateLabel.textContent =
        selectedDateKey === today
          ? `Hoy (${selectedDateKey}) · corte 03:00 AM`
          : `Editando ${formatShortDate(selectedDateKey)} (${selectedDateKey})`;
    }
  }

  function renderChecklist() {
    const listEl = document.getElementById('habits-checklist');
    const bonusBtn = document.getElementById('btn-morning-bonus');
    const bonusStatus = document.getElementById('morning-bonus-status');
    if (!listEl) return;

    const dateKey = selectedDateKey || getTodayKey();
    const log = getOrCreateLog(dateKey);
    const readMins = readingByDateMap.get(dateKey) || 0;
    const defs = getAllHabitDefs();

    listEl.innerHTML = '';
    for (const def of defs) {
      const autoDone = def.isAutoRead && readMins >= 10;
      const isChecked = autoDone || Boolean(log.checks[def.id]);

      const item = document.createElement('label');
      item.className = 'habit-item' + (isChecked ? ' checked' : '');

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = isChecked;
      cb.addEventListener('change', async () => {
        const updated = getOrCreateLog(dateKey);
        updated.checks[def.id] = cb.checked;
        await LectorDB.saveHabitLog(updated);
        habitLogsMap.set(dateKey, updated);
        renderAll();
      });

      const iconSpan = document.createElement('span');
      iconSpan.className = 'habit-icon';
      iconSpan.textContent = def.icon || '✦';

      const textWrap = document.createElement('span');
      textWrap.className = 'habit-text';
      textWrap.textContent = def.label;

      if (def.isAutoRead) {
        const badge = document.createElement('span');
        badge.className = 'habit-auto-badge';
        badge.textContent = readMins > 0 ? ReadingTracker.formatMinutes(readMins) : 'Automático';
        textWrap.appendChild(badge);
      }

      item.appendChild(cb);
      item.appendChild(iconSpan);
      item.appendChild(textWrap);
      listEl.appendChild(item);
    }

    if (bonusBtn && bonusStatus) {
      const active = Boolean(log.morningBonus);
      bonusBtn.classList.toggle('active', active);
      bonusStatus.textContent = active ? '★ Bono 7:30–8:00 hs activado' : 'Activar bono matutino (7:30–8:00 hs)';
    }
  }

  function renderGithubCalendar() {
    const grid = document.getElementById('github-calendar-grid');
    const monthsRow = document.getElementById('github-calendar-months');
    const detailEl = document.getElementById('github-day-detail');
    if (!grid) return;

    const today = getTodayKey();
    const totalDays = 84; // 12 semanas completas
    const startKey = ReadingTracker.addDaysToKey(today, -(totalDays - 1));

    // Alinear el inicio al domingo anterior para columnas de 7 filas (Dom-Sáb)
    const startDt = parseDateKey(startKey);
    const padBefore = startDt.getDay();
    const firstCellKey = ReadingTracker.addDaysToKey(startKey, -padBefore);

    const cells = [];
    let cursor = firstCellKey;
    while (cursor <= today) {
      cells.push(cursor);
      cursor = ReadingTracker.addDaysToKey(cursor, 1);
    }

    grid.innerHTML = '';
    if (monthsRow) {
      monthsRow.innerHTML = '';
      const seenMonths = new Set();
      const totalCols = Math.ceil(cells.length / 7);
      for (let col = 0; col < totalCols; col++) {
        const key = cells[col * 7];
        const dt = parseDateKey(key);
        const mKey = `${dt.getFullYear()}-${dt.getMonth()}`;
        const span = document.createElement('span');
        span.className = 'gh-month-label';
        if (!seenMonths.has(mKey)) {
          seenMonths.add(mKey);
          span.textContent = MONTHS_ES[dt.getMonth()];
        }
        monthsRow.appendChild(span);
      }
    }

    for (const key of cells) {
      const st = computeDayStats(key);
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `gh-cell lv-${st.level}`;
      if (st.hasGoldBorder) cell.classList.add('border-gold');
      else if (st.hasSilverBorder) cell.classList.add('border-silver');
      if (key === selectedDateKey) cell.classList.add('selected');

      cell.title = `${key}: ${st.completed}/${st.total} hábitos · ${ReadingTracker.formatMinutes(st.readMins)}${st.bonus ? ' · ★ Bono 7:30-8:00' : ''}`;
      if (st.hasStar) {
        cell.innerHTML = '<span class="gh-star" aria-hidden="true">★</span>';
      }

      cell.addEventListener('click', () => {
        if (detailEl) {
          detailEl.textContent = `${formatShortDate(key)} (${key}): ${st.completed}/${st.total} hábitos · Lectura: ${ReadingTracker.formatMinutes(st.readMins)}${st.bonus ? ' · ★ Bono 7:30–8:00' : ''}`;
        }
        if (getLast5DateKeys().includes(key)) {
          selectedDateKey = key;
          renderAll();
        }
      });

      grid.appendChild(cell);
    }

    if (detailEl && !detailEl.textContent) {
      const st = computeDayStats(selectedDateKey || today);
      detailEl.textContent = `${formatShortDate(st.dateKey)}: ${st.completed}/${st.total} hábitos · Lectura: ${ReadingTracker.formatMinutes(st.readMins)}${st.bonus ? ' · ★ Bono 7:30–8:00' : ''}`;
    }
  }

  async function render14DayChart() {
    const container = document.getElementById('reading-chart-14d');
    const totalEl = document.getElementById('reading-14d-total');
    const avgEl = document.getElementById('reading-14d-avg');
    if (!container) return;

    const summary = await ReadingTracker.getLastNDaysSummary(14);
    const maxMins = Math.max(30, ...summary.map((d) => d.minutes));
    const totalMins = summary.reduce((acc, d) => acc + d.minutes, 0);
    const avgMins = Math.round(totalMins / 14);

    if (totalEl) totalEl.textContent = ReadingTracker.formatMinutes(totalMins);
    if (avgEl) avgEl.textContent = `${ReadingTracker.formatMinutes(avgMins)}/día`;

    container.innerHTML = '';
    for (const day of summary) {
      const dt = parseDateKey(day.dateKey);
      const pct = Math.min(100, Math.round((day.minutes / maxMins) * 100));

      const col = document.createElement('div');
      col.className = 'chart-col';
      col.title = `${formatShortDate(day.dateKey)}: ${ReadingTracker.formatMinutes(day.minutes)}`;

      const val = document.createElement('span');
      val.className = 'chart-val';
      val.textContent = day.minutes > 0 ? `${day.minutes}` : '';

      const track = document.createElement('div');
      track.className = 'chart-track';

      const bar = document.createElement('div');
      bar.className = 'chart-bar' + (day.minutes >= 30 ? ' strong' : '');
      bar.style.height = `${day.minutes > 0 ? Math.max(8, pct) : 2}%`;

      const lbl = document.createElement('span');
      lbl.className = 'chart-lbl';
      lbl.textContent = `${dt.getDate()}`;

      track.appendChild(bar);
      col.appendChild(val);
      col.appendChild(track);
      col.appendChild(lbl);
      container.appendChild(col);
    }
  }

  function renderCustomHabitsManager() {
    const list = document.getElementById('custom-habits-list');
    if (!list) return;
    list.innerHTML = '';

    if (customHabits.length === 0) {
      list.innerHTML = '<li class="hint">Sin hábitos personalizados todavía.</li>';
      return;
    }

    for (const h of customHabits) {
      const li = document.createElement('li');
      li.className = 'manage-item';
      const span = document.createElement('span');
      span.textContent = `${h.icon || '✦'} ${h.label}`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-danger-outline btn-xs';
      del.textContent = 'Quitar';
      del.addEventListener('click', async () => {
        await LectorDB.deleteCustomHabit(h.id);
        await refreshData();
        if (typeof showToast === 'function') showToast('Hábito eliminado.');
      });
      li.appendChild(span);
      li.appendChild(del);
      list.appendChild(li);
    }
  }

  /* ================== EXPORTADOR PDF PURO (100% OFFLINE + ANDROID BRIDGE) ================== */
  function escapePdfText(str) {
    // Normalizar acentos básicos a ASCII limpio para fuente Helvetica estándar PDF Type1
    const clean = String(str || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7E]/g, ' ');
    return clean.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  }

  function buildSimplePdfBytes(lines) {
    // Genera un PDF válido 1.4 de 1 o varias páginas (A4: 595 x 842 pt) sin librerías externas
    const pageWidth = 595;
    const pageHeight = 842;
    const marginLeft = 48;
    const startY = 790;
    const lineHeight = 16;
    const maxLinesPerPage = 44;

    const pages = [];
    for (let i = 0; i < lines.length; i += maxLinesPerPage) {
      pages.push(lines.slice(i, i + maxLinesPerPage));
    }
    if (pages.length === 0) pages.push([{ text: 'Reporte vacio', size: 12 }]);

    const objects = [];
    const addObj = (body) => {
      objects.push(body);
      return objects.length;
    };

    const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
    const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

    const pageIds = [];
    const pagesPlaceholderId = addObj(''); // se rellena al final

    for (const pageLines of pages) {
      let stream = 'BT\n';
      let y = startY;
      for (const item of pageLines) {
        const fontRef = item.bold ? `/F2` : `/F1`;
        const size = item.size || 11;
        stream += `${fontRef} ${size} Tf\n`;
        stream += `1 0 0 1 ${marginLeft} ${y} Tm\n`;
        stream += `(${escapePdfText(item.text)}) Tj\n`;
        y -= item.gap || lineHeight;
      }
      stream += 'ET\n';
      const contentId = addObj(`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
      const pageId = addObj(
        `<< /Type /Page /Parent ${pagesPlaceholderId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`
      );
      pageIds.push(pageId);
    }

    objects[pagesPlaceholderId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;
    const catalogId = addObj(`<< /Type /Catalog /Pages ${pagesPlaceholderId} 0 R >>`);

    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    for (let i = 0; i < objects.length; i++) {
      offsets.push(pdf.length);
      pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    }
    const xrefStart = pdf.length;
    pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (let i = 1; i <= objects.length; i++) {
      pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
    }
    pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

    const bytes = new Uint8Array(pdf.length);
    for (let i = 0; i < pdf.length; i++) {
      bytes[i] = pdf.charCodeAt(i) & 0xff;
    }
    return bytes;
  }

  function uint8ToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function exportReportPdf() {
    const today = getTodayKey();
    const summary14 = await ReadingTracker.getLastNDaysSummary(14);
    const totalMins14 = summary14.reduce((a, b) => a + b.minutes, 0);
    const streak = computeStreak();

    const lines = [
      { text: 'Lector Simple V2.0 - Reporte de Lectura y Habitos', size: 15, bold: true, gap: 22 },
      { text: `Generado: ${new Date().toLocaleString('es-AR')} (Dia logico: ${today})`, size: 10, gap: 20 },
      { text: `Racha actual: ${streak} dias   |   Lectura ultimos 14 dias: ${ReadingTracker.formatMinutes(totalMins14)}`, size: 11, bold: true, gap: 22 },
      { text: 'Detalle de los ultimos 14 dias:', size: 12, bold: true, gap: 18 },
      { text: 'Fecha        | Lectura      | Habitos | Bono 7:30-8:00 | Nivel', size: 10, bold: true, gap: 16 },
      { text: '--------------------------------------------------------------------', size: 10, gap: 14 }
    ];

    for (const day of summary14) {
      const st = computeDayStats(day.dateKey);
      const readStr = ReadingTracker.formatMinutes(st.readMins).padEnd(12, ' ');
      const habStr = `${st.completed}/${st.total}`.padEnd(7, ' ');
      const bonusStr = (st.bonus ? 'SI (*)' : 'No').padEnd(14, ' ');
      const badge = st.hasGoldBorder ? 'ORO' : st.hasSilverBorder ? 'PLATA' : `N${st.level}`;
      lines.push({
        text: `${day.dateKey}   | ${readStr} | ${habStr} | ${bonusStr} | ${badge}`,
        size: 10,
        gap: 15
      });
    }

    lines.push({ text: '', size: 10, gap: 12 });
    lines.push({ text: 'Habitos configurados:', size: 12, bold: true, gap: 18 });
    for (const d of getAllHabitDefs()) {
      lines.push({ text: `- ${d.label}`, size: 10, gap: 15 });
    }

    const bytes = buildSimplePdfBytes(lines);
    const filename = `LectorSimple-Reporte-${today}.pdf`;

    if (window.LectorAndroid && typeof window.LectorAndroid.saveBase64File === 'function') {
      const b64 = uint8ToBase64(bytes);
      const ok = window.LectorAndroid.saveBase64File(filename, 'application/pdf', b64);
      if (typeof showToast === 'function') {
        showToast(ok ? `PDF guardado en Descargas: ${filename}` : 'No se pudo guardar el PDF en Descargas.');
      }
      return;
    }

    const blob = new Blob([bytes], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    if (typeof showToast === 'function') showToast(`Reporte descargado: ${filename}`);
  }

  function bindEvents() {
    const bonusBtn = document.getElementById('btn-morning-bonus');
    if (bonusBtn) {
      bonusBtn.addEventListener('click', async () => {
        const key = selectedDateKey || getTodayKey();
        const log = getOrCreateLog(key);
        log.morningBonus = !log.morningBonus;
        await LectorDB.saveHabitLog(log);
        habitLogsMap.set(key, log);
        renderAll();
        if (typeof showToast === 'function') {
          showToast(log.morningBonus ? '★ Bono 7:30–8:00 hs registrado.' : 'Bono matutino desmarcado.');
        }
      });
    }

    const formManual = document.getElementById('form-manual-reading');
    if (formManual) {
      formManual.addEventListener('submit', async (e) => {
        e.preventDefault();
        const input = document.getElementById('manual-reading-mins');
        const mins = Number(input.value);
        if (!Number.isFinite(mins) || mins <= 0 || mins > 600) {
          if (typeof showToast === 'function') showToast('Ingresá entre 1 y 600 minutos.');
          return;
        }
        const key = selectedDateKey || getTodayKey();
        await ReadingTracker.addManualMinutes(mins, key, 'manual');
        input.value = '';
        await refreshData();
        if (typeof showToast === 'function') showToast(`+${mins} min sumados a ${formatFriendlyDay(key, getTodayKey())}.`);
      });
    }

    const formCustom = document.getElementById('form-custom-habit');
    if (formCustom) {
      formCustom.addEventListener('submit', async (e) => {
        e.preventDefault();
        const labelEl = document.getElementById('custom-habit-label');
        const iconEl = document.getElementById('custom-habit-icon');
        const label = (labelEl.value || '').trim();
        if (!label) return;
        const icon = (iconEl.value || '✦').trim().slice(0, 2);
        await LectorDB.saveCustomHabit({
          id: LectorDB.genId('hab'),
          label,
          icon,
          createdAt: Date.now()
        });
        labelEl.value = '';
        await refreshData();
        if (typeof showToast === 'function') showToast('Hábito propio agregado.');
      });
    }

    const pdfBtn = document.getElementById('btn-export-habits-pdf');
    if (pdfBtn) {
      pdfBtn.addEventListener('click', () => {
        exportReportPdf();
      });
    }
  }

  async function init() {
    if (!initialized) {
      initialized = true;
      selectedDateKey = getTodayKey();
      bindEvents();
      ReadingTracker.onUpdate(() => {
        refreshData();
      });
    }
    await refreshData();
  }

  return {
    init,
    refreshData,
    exportReportPdf
  };
})();
