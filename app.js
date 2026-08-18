(function () {
  if (typeof DATA === 'undefined') {
    throw new Error('Timetable data is not loaded.');
  }

  const COURSES = DATA.courses || {};
  const PERIOD_TIMES = DATA.periodTimes || {};
  const DAYS = DATA.days || ['MON', 'TUE', 'WED', 'THU', 'FRI'];
  const PERIODS = Object.keys(PERIOD_TIMES);
  const MORNING_PERIODS = new Set(['P1', 'P2', 'P3', 'P4', 'P5', 'P6']);

  function selectableOptions(course) {
    if (!course) return [];
    const source = course.type === 'slot_only' ? (course.options || []) : (course.faculty || []);
    return source.filter((option) => Array.isArray(option.occupied) && option.occupied.length > 0);
  }

  const COURSE_SEQUENCE = Object.values(COURSES).filter((course) => selectableOptions(course).length > 0);
  const COURSE_CODES = COURSE_SEQUENCE.map((course) => course.code);
  const COURSE_BY_CODE = new Map(COURSE_SEQUENCE.map((course) => [course.code, course]));
  const OPTIONS_BY_CODE = new Map(COURSE_SEQUENCE.map((course) => [course.code, selectableOptions(course)]));
  const OPTION_META_BY_CODE = new Map(
    COURSE_SEQUENCE.map((course) => [
      course.code,
      (OPTIONS_BY_CODE.get(course.code) || []).map((option, optionIndex) => ({
        option,
        optionIndex,
        latestPeriodIndex: optionLatestPeriodIndex(option),
      })),
    ]),
  );
  const EARLY_EXIT_ORDER = [...COURSE_CODES].sort((a, b) => {
    const aCount = (OPTIONS_BY_CODE.get(a) || []).length;
    const bCount = (OPTIONS_BY_CODE.get(b) || []).length;
    if (aCount !== bCount) return aCount - bCount;

    const aBest = getCourseBestLatestIndex(a);
    const bBest = getCourseBestLatestIndex(b);
    if (aBest !== bBest) return aBest - bBest;

    return a.localeCompare(b);
  });

  const state = {
    selections: Object.fromEntries(COURSE_CODES.map((code) => [code, null])),
  };

  const els = {
    timetableGrid: document.getElementById('timetableGrid'),
    coursesGrid: document.getElementById('coursesGrid'),
    statSlots: document.getElementById('statSlots'),
    statMorning: document.getElementById('statMorning'),
    statExit: document.getElementById('statExit'),
    statCourses: document.getElementById('statCourses'),
    statusLine: document.getElementById('statusLine'),
    btnRandom: document.getElementById('btnRandom'),
    btnEarlyExit: document.getElementById('btnEarlyExit'),
    btnClear: document.getElementById('btnClear'),
  };

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function truncate(value, maxLength) {
    const text = String(value ?? '');
    return text.length > maxLength ? `${text.slice(0, maxLength)}…` : text;
  }

  function slotKey(entry) {
    return `${entry.day}|${entry.period}`;
  }

  function optionLatestPeriodIndex(option) {
    let latest = -1;
    for (const entry of option.occupied || []) {
      const periodIndex = PERIODS.indexOf(entry.period);
      if (periodIndex > latest) latest = periodIndex;
    }
    return latest;
  }

  function getCourseBestLatestIndex(courseCode) {
    const meta = OPTION_META_BY_CODE.get(courseCode) || [];
    if (!meta.length) return Infinity;

    let best = Infinity;
    for (const item of meta) {
      if (item.latestPeriodIndex < best) best = item.latestPeriodIndex;
    }
    return best;
  }

  function getSelectedOption(courseCode) {
    const course = COURSE_BY_CODE.get(courseCode);
    if (!course) return null;
    const options = OPTIONS_BY_CODE.get(courseCode) || [];
    const index = state.selections[courseCode];
    if (!Number.isInteger(index) || index < 0 || index >= options.length) {
      return null;
    }
    return options[index];
  }

  function buildOccupiedSet(excludeCourseCode = null) {
    const occupied = new Set();

    for (const course of COURSE_SEQUENCE) {
      if (course.code === excludeCourseCode) continue;
      const option = getSelectedOption(course.code);
      if (!option) continue;
      for (const entry of option.occupied || []) {
        occupied.add(slotKey(entry));
      }
    }

    return occupied;
  }

  function buildSnapshot() {
    const occupiedSet = new Set();
    const occupiedMap = new Map();
    let selectedCourses = 0;
    let totalSlots = 0;
    let morningSlots = 0;
    let latestPeriodIndex = -1;

    for (const course of COURSE_SEQUENCE) {
      const option = getSelectedOption(course.code);
      if (!option) continue;
      selectedCourses += 1;

      const optionLabel = course.type === 'slot_only'
        ? option.label
        : option.name;
      const details = course.type === 'slot_only'
        ? option.slots
        : [option.theory, option.lab].filter(Boolean).join(' | ');

      for (const entry of option.occupied || []) {
        const key = slotKey(entry);
        occupiedSet.add(key);
        occupiedMap.set(key, {
          courseCode: course.code,
          courseTitle: course.title,
          courseType: course.type,
          optionLabel,
          details,
          kind: entry.slot && entry.slot.startsWith('L') ? 'lab' : (course.type === 'slot_only' ? 'slot' : 'theory'),
          slot: entry.slot || '',
          facultyName: option.name || '',
        });

        totalSlots += 1;
        if (MORNING_PERIODS.has(entry.period)) morningSlots += 1;
        const periodIndex = PERIODS.indexOf(entry.period);
        if (periodIndex > latestPeriodIndex) latestPeriodIndex = periodIndex;
      }
    }

    return {
      occupiedSet,
      occupiedMap,
      selectedCourses,
      totalSlots,
      morningSlots,
      latestPeriodIndex,
    };
  }

  function optionClashes(option, occupiedSet) {
    for (const entry of option.occupied || []) {
      if (occupiedSet.has(slotKey(entry))) return true;
    }
    return false;
  }

  function setStatus(message, tone = 'neutral') {
    if (!els.statusLine) return;
    els.statusLine.textContent = message || '';
    els.statusLine.className = `status-line ${tone}`;
  }

  function renderGrid(snapshot) {
    const cells = [];
    cells.push('<div class="grid-header-cell grid-header-corner"></div>');

    for (const period of PERIODS) {
      const meta = PERIOD_TIMES[period];
      const label = meta && meta.is_lunch ? 'LUNCH' : period;
      const time = meta && meta.is_lunch ? 'Break' : (meta ? meta.label : '');
      cells.push(`
        <div class="grid-header-cell">
          <span class="grid-period-label">${escapeHtml(label)}</span>
          <span class="grid-period-time">${escapeHtml(time)}</span>
        </div>
      `);
    }

    for (const day of DAYS) {
      cells.push(`<div class="grid-day-label">${escapeHtml(day)}</div>`);

      for (const period of PERIODS) {
        const meta = PERIOD_TIMES[period] || {};
        if (meta.is_lunch) {
          cells.push(`
            <div class="grid-cell lunch-cell">
              <span class="cell-label">🍽️</span>
            </div>
          `);
          continue;
        }

        const cell = snapshot.occupiedMap.get(`${day}|${period}`);
        if (!cell) {
          cells.push('<div class="grid-cell empty"><span class="cell-label">—</span></div>');
          continue;
        }

        const kindClass = cell.kind === 'lab' ? 'lab-cell' : cell.kind === 'slot' ? 'slot-cell' : 'theory-cell';
                const typeLabel = cell.kind === 'slot' ? 'slot' : cell.kind;
        const detailText = cell.courseType === 'slot_only' ? cell.optionLabel : cell.facultyName;
        const displaySlot = cell.slot || typeLabel;
        const tooltip = `${cell.courseCode} — ${cell.courseTitle}
${detailText} (${displaySlot})`;

        cells.push(`
          <div class="grid-cell filled ${kindClass}" title="${escapeHtml(tooltip)}">
            <span class="cell-code">${escapeHtml(cell.courseCode)}</span>
            <span class="cell-faculty">${escapeHtml(truncate(detailText, 15))}</span>
            <span class="cell-type" style="color:var(--accent); font-weight:bold;">${escapeHtml(displaySlot)}</span>
          </div>
        `);
      }
    }

    els.timetableGrid.innerHTML = cells.join('');
  }

  function renderCourseCards() {
    const cards = [];

    for (const course of COURSE_SEQUENCE) {
      const options = OPTIONS_BY_CODE.get(course.code) || [];
      const selectedIndex = state.selections[course.code];
      const selected = Number.isInteger(selectedIndex);
      const occupiedByOthers = buildOccupiedSet(course.code);
      const badge = course.type === 'slot_only'
        ? `${course.category || 'Slot'} · Slot Only`
        : (course.category || '');

      cards.push(`
        <article class="course-card ${selected ? 'selected' : ''}" id="card-${escapeHtml(course.code)}">
          <header class="card-header">
            <div class="card-code">${escapeHtml(course.code)}</div>
            <div class="card-title">${escapeHtml(course.title)}</div>
            ${badge ? `<span class="card-category">${escapeHtml(badge)}</span>` : ''}
          </header>
          <div class="card-body">
      `);

      if (!options.length) {
        cards.push('<div class="card-empty">No selectable options.</div>');
      } else if (course.type === 'slot_only') {
        options.forEach((option, index) => {
          const active = selectedIndex === index;
          const clash = !active && optionClashes(option, occupiedByOthers);
          const disabled = !active && clash;

          cards.push(`
            <button
              type="button"
              class="faculty-option slot-option ${active ? 'active' : ''} ${disabled ? 'disabled' : ''}"
              data-course="${escapeHtml(course.code)}"
              data-option="${index}"
              ${disabled ? 'disabled' : ''}
              aria-pressed="${active ? 'true' : 'false'}"
              title="${escapeHtml(option.label || option.slots || '')}"
            >
              <span class="radio-dot"></span>
              <span class="option-copy">
                <span class="slot-label">${escapeHtml(option.label || option.slots || '')}</span>
                <span class="slot-slots">${escapeHtml(option.slots || '')}</span>
              </span>
              <span class="clash-icon">⚠️</span>
            </button>
          `);
        });
      } else {
        options.forEach((option, index) => {
          const active = selectedIndex === index;
          const clash = !active && optionClashes(option, occupiedByOthers);
          const disabled = !active && clash;
          const slotText = [option.theory, option.lab].filter(Boolean).join(' | ');
          const colorClass = `color-${option.color || 'gray'}`;

          cards.push(`
            <button
              type="button"
              class="faculty-option ${active ? 'active' : ''} ${disabled ? 'disabled' : ''}"
              data-course="${escapeHtml(course.code)}"
              data-option="${index}"
              ${disabled ? 'disabled' : ''}
              aria-pressed="${active ? 'true' : 'false'}"
              title="${escapeHtml(option.deduction_category || '')}"
            >
              <span class="radio-dot"></span>
              <span class="option-copy">
                <span class="faculty-name ${colorClass}">${escapeHtml(option.name || '')}</span>
                ${option.deduction_category ? `<span class="faculty-deduction">${escapeHtml(option.deduction_category)}</span>` : ''}
                <span class="faculty-slots">${escapeHtml(slotText)}</span>
              </span>
              <span class="clash-icon">⚠️</span>
            </button>
          `);
        });
      }

      cards.push('</div></article>');
    }

    els.coursesGrid.innerHTML = cards.join('');
  }

  function updateStats(snapshot) {
    els.statSlots.textContent = String(snapshot.totalSlots);
    els.statCourses.textContent = `${snapshot.selectedCourses} / ${COURSE_CODES.length}`;

    if (snapshot.totalSlots > 0) {
      const morningPct = Math.round((snapshot.morningSlots / snapshot.totalSlots) * 100);
      els.statMorning.textContent = `${morningPct}%`;
    } else {
      els.statMorning.textContent = '—';
    }

    if (snapshot.latestPeriodIndex >= 0) {
      const period = PERIODS[snapshot.latestPeriodIndex];
      els.statExit.textContent = PERIOD_TIMES[period]?.end || '—';
    } else {
      els.statExit.textContent = '—';
    }
  }

  function render() {
    const snapshot = buildSnapshot();
    renderGrid(snapshot);
    renderCourseCards();
    updateStats(snapshot);
  }

  function toggleSelection(courseCode, optionIndex) {
    const course = COURSE_BY_CODE.get(courseCode);
    if (!course) return;

    const options = OPTIONS_BY_CODE.get(courseCode) || [];
    const option = options[optionIndex];
    if (!option) return;

    if (state.selections[courseCode] === optionIndex) {
      state.selections[courseCode] = null;
      setStatus('', 'neutral');
      render();
      return;
    }

    const occupiedByOthers = buildOccupiedSet(courseCode);
    if (optionClashes(option, occupiedByOthers)) {
      setStatus('That option clashes with the current timetable.', 'error');
      return;
    }

    state.selections[courseCode] = optionIndex;
    setStatus('', 'neutral');
    render();
  }

  function clearAll(silent = false) {
    for (const code of COURSE_CODES) {
      state.selections[code] = null;
    }
    if (!silent) {
      setStatus('Selections cleared.', 'neutral');
    }
    render();
  }

  function solveRandomTimetable() {
    const courseOrder = [...COURSE_CODES];
    shuffleArray(courseOrder);

    const selectionDraft = Object.fromEntries(COURSE_CODES.map((code) => [code, null]));

    function backtrack(index, occupiedSet) {
      if (index >= courseOrder.length) {
        return true;
      }

      const courseCode = courseOrder[index];
      const options = shuffleArray((OPTIONS_BY_CODE.get(courseCode) || []).map((option, optionIndex) => ({
        option,
        optionIndex,
      })));

      for (const { option, optionIndex } of options) {
        if (optionClashes(option, occupiedSet)) continue;

        selectionDraft[courseCode] = optionIndex;
        const nextOccupied = new Set(occupiedSet);
        for (const entry of option.occupied || []) {
          nextOccupied.add(slotKey(entry));
        }

        if (backtrack(index + 1, nextOccupied)) {
          return true;
        }

        selectionDraft[courseCode] = null;
      }

      return false;
    }

    return backtrack(0, new Set()) ? selectionDraft : null;
  }

  function generateRandom() {
    setStatus('Searching for a clash-free timetable…', 'neutral');
    clearAll(true);

    window.requestAnimationFrame(() => {
      const result = solveRandomTimetable();
      if (!result) {
        setStatus('No clash-free timetable could be generated from the available options.', 'error');
        return;
      }

      for (const code of COURSE_CODES) {
        state.selections[code] = result[code];
      }

      render();
      setStatus('Random clash-free timetable generated.', 'success');
    });
  }

    function solveConstrainedTimetable(maxPeriodIndex) {
    const courseOrder = [...COURSE_CODES];
    shuffleArray(courseOrder);

    const selectionDraft = Object.fromEntries(COURSE_CODES.map((code) => [code, null]));

    function backtrack(index, occupiedSet) {
      if (index >= courseOrder.length) {
        return true;
      }

      const courseCode = courseOrder[index];
      const options = shuffleArray((OPTIONS_BY_CODE.get(courseCode) || []).map((option, optionIndex) => ({
        option,
        optionIndex,
        latestPeriodIndex: optionLatestPeriodIndex(option)
      })));

      for (const { option, optionIndex, latestPeriodIndex } of options) {
        if (latestPeriodIndex > maxPeriodIndex) continue;
        if (optionClashes(option, occupiedSet)) continue;

        selectionDraft[courseCode] = optionIndex;
        const nextOccupied = new Set(occupiedSet);
        for (const entry of option.occupied || []) {
          nextOccupied.add(slotKey(entry));
        }

        if (backtrack(index + 1, nextOccupied)) {
          return true;
        }

        selectionDraft[courseCode] = null;
      }

      return false;
    }

    return backtrack(0, new Set()) ? selectionDraft : null;
  }

  function generateEarlyExit() {
    setStatus('Searching for a timetable with NO classes after 3:45 PM...', 'neutral');
    clearAll(true);

    window.requestAnimationFrame(() => {
      const result = solveConstrainedTimetable(8); // P9 is index 8
      if (!result) {
        setStatus('Failed! No clash-free timetable exists with this strict early exit constraint.', 'error');
        return;
      }

      for (const code of COURSE_CODES) {
        state.selections[code] = result[code];
      }

      render();
      setStatus('Success: Strict Early Exit timetable generated.', 'success');
    });
  }

  function generateMidExit() {
    setStatus('Searching for a timetable with NO classes after 5:35 PM...', 'neutral');
    clearAll(true);

    window.requestAnimationFrame(() => {
      const result = solveConstrainedTimetable(10); // P11 is index 10
      if (!result) {
        setStatus('Failed! No clash-free timetable exists with this strict mid exit constraint.', 'error');
        return;
      }

      for (const code of COURSE_CODES) {
        state.selections[code] = result[code];
      }

      render();
      setStatus('Success: Strict Mid Exit timetable generated.', 'success');
    });
  }

  function shuffleArray(array) {

    for (let i = array.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }

  els.coursesGrid.addEventListener('click', (event) => {
    const button = event.target.closest('[data-course][data-option]');
    if (!button || button.disabled) return;
    toggleSelection(button.dataset.course, Number(button.dataset.option));
  });

    if (els.btnRandom) {
    els.btnRandom.addEventListener('click', generateRandom);
  }
  if (els.btnEarlyExit) {
    els.btnEarlyExit.addEventListener('click', generateEarlyExit);
  }
  const btnMidExit = document.getElementById('btnMidExit');
  if (btnMidExit) {
    btnMidExit.addEventListener('click', generateMidExit);
  }
  if (els.btnClear) {
    els.btnClear.addEventListener('click', clearAll);
  }

    window.toggleSelection = toggleSelection;
  window.clearAll = clearAll;
  window.generateRandom = generateRandom;
  window.generateEarlyExit = generateEarlyExit;
  window.generateMidExit = generateMidExit;
  window.timetableApp = {
    courses: COURSE_SEQUENCE,
    solveRandomTimetable,
    solveEarlyExitTimetable,
    buildSnapshot,
  };

  setStatus('Select any teacher or slot path to start.', 'neutral');
  render();
})();
