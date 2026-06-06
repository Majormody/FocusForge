// ============================================================
// FocusForge Popup Script  v1.1
// Fixes:
//   - Toggle OFF→ON broken: attachHandlers() was re-registering
//     the toggle listener on every render(), stacking handlers
//     that fired with stale closure state. Now the toggle listener
//     is attached once on init and never re-attached.
//   - Full DOM wipe on every STATE_UPDATE: render() now diffs the
//     current phase against the rendered phase and only rebuilds
//     main-content when the phase changes. Timer digits/ring are
//     updated in-place every tick.
//   - fetchTabs() failed silently because GET_CURRENT_TABS case
//     was dead code in background.js (now fixed there too).
//   - escapeHtml applied consistently to all tab title/url output.
// ============================================================

let state = null;
let timerInterval = null;
let selectedStudyTabs = new Set();
let allTabs = [];
let renderedPhase = null;   // tracks what is currently in #main-content
let toggleListenerAttached = false;

// ── Init ────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  attachToggleListener();

  // Reset so first render always rebuilds DOM fresh regardless of prior state
  renderedPhase = null;

  // Show loading immediately so popup never appears blank
  const content = document.getElementById('main-content');
  if (content) {
    content.innerHTML = '<div style="text-align:center;padding:60px 20px;color:#6666aa;font-size:13px;font-family:Space Mono,monospace;letter-spacing:1px;">Loading...</div>';
  }

  const resp = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (!resp || !resp.state) return;
  state = resp.state;
  await fetchTabs();
  renderAll();
});

chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'STATE_UPDATE') {
    // Only act if we have already done our initial render
    // (guards against messages arriving before DOMContentLoaded finishes)
    if (!state) return;
    state = msg.state;
    renderAll();
  }
});

async function fetchTabs() {
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_CURRENT_TABS' });
    allTabs = (resp && resp.tabs) ? resp.tabs : [];
  } catch (e) {
    allTabs = [];
  }
}

// ── Toggle (attached once, never duplicated) ─────────────────
function attachToggleListener() {
  const toggle = document.getElementById('power-toggle');
  if (!toggle || toggleListenerAttached) return;
  toggleListenerAttached = true;

  toggle.addEventListener('click', async () => {
    if (!state) return;
    if (!state.disabled && (state.phase === 'study' || state.phase === 'rest')) {
      if (!confirm('Disabling will pause your active session without penalty. Continue?')) return;
    }
    await chrome.runtime.sendMessage({ type: 'TOGGLE_DISABLED' });
  });
}

// ── Master Render ────────────────────────────────────────────
function renderAll() {
  if (!state) return;
  // Clamp numeric fields defensively before rendering
  state.hp           = Math.max(0, Math.min(state.maxHp || 10, state.hp || 0));
  state.studyMinutes = Math.max(5, Math.min(120, state.studyMinutes || 25));
  state.restMinutes  = Math.max(1, Math.min(60,  state.restMinutes  || 5));
  state.level        = Math.max(1, state.level || 1);
  state.xp           = Math.max(0, state.xp || 0);
  renderHeader();
  renderHpBar();
  renderXpBar();
  renderMainIfChanged();
}

function renderHeader() {
  document.getElementById('level-badge').textContent = `LVL ${state.level}`;
  document.getElementById('xp-display').textContent = `${state.xp} XP`;

  const track = document.getElementById('toggle-track');
  const label = document.getElementById('toggle-label');
  if (!track || !label) return;
  if (state.disabled) {
    track.classList.add('off');
    label.textContent = 'OFF';
    label.classList.add('off');
  } else {
    track.classList.remove('off');
    label.textContent = 'ON';
    label.classList.remove('off');
  }
}

function renderHpBar() {
  const container = document.getElementById('hearts-container');
  if (!container) return;

  // Only rebuild if HP or maxHp changed
  const current = container.dataset.hp + '/' + container.dataset.maxHp;
  const next = state.hp + '/' + state.maxHp;
  if (current === next) return;
  container.dataset.hp = state.hp;
  container.dataset.maxHp = state.maxHp;

  container.innerHTML = '';
  for (let i = 0; i < state.maxHp; i++) {
    const h = document.createElement('div');
    h.className = 'heart ' + (i < state.hp ? 'full' : 'empty');
    container.appendChild(h);
  }
  document.getElementById('streak-badge').textContent = `🔥 ${state.streak}`;
}

function renderXpBar() {
  const fill = document.getElementById('xp-bar-fill');
  if (!fill) return;
  const pct = Math.min(100, (state.xp / (state.level * 100)) * 100);
  fill.style.width = pct + '%';
}

// ── Smart Main Render ────────────────────────────────────────
// Determines a "render key" for the current state.
// Only rebuilds #main-content when the key changes.
// Timer digits/ring are updated in-place via updateTimerDisplay().
function getPhaseKey() {
  if (state.disabled)            return 'disabled';
  if (state.pendingTabReview && state.phase === 'idle') return 'tab-review';
  return state.phase; // 'idle' | 'study' | 'rest'
}

function renderMainIfChanged() {
  const key = getPhaseKey();

  if (key !== renderedPhase) {
    stopTimerLoop();
    renderedPhase = key;
    const content = document.getElementById('main-content');
    switch (key) {
      case 'disabled':    content.innerHTML = renderDisabledScreen(); break;
      case 'tab-review':  content.innerHTML = renderTabReviewPhase(); break;
      case 'idle':        content.innerHTML = renderIdlePhase();      break;
      case 'study':
        content.innerHTML = renderActivePhase('study');
        startTimerLoop();
        break;
      case 'rest':
        content.innerHTML = renderActivePhase('rest');
        startTimerLoop();
        break;
    }
    attachPhaseHandlers(key);
  } else {
    // Same phase — just patch dynamic values in-place
    updateTimerDisplay();
    updateSessionStats();
  }
}

// Patch stats cards without rebuilding DOM
function updateSessionStats() {
  const sessions = document.getElementById('stat-sessions');
  const streak   = document.getElementById('stat-streak');
  const blocked  = document.getElementById('stat-blocked');
  if (sessions) sessions.textContent = state.totalSessions;
  if (streak)   streak.textContent   = state.streak;
  if (blocked)  blocked.textContent  = state.blockedAttempts;

  const attempts = document.getElementById('session-attempts');
  if (attempts) attempts.textContent = state.sessionBlockedAttempts;
}

// ── Phase Templates ──────────────────────────────────────────
function renderDisabledScreen() {
  return `
    <div class="section fade-in">
      <div class="phase-banner">
        <div class="phase-label idle">EXTENSION DISABLED</div>
      </div>
      <div class="timer-container">
        <div class="timer-ring-wrap">
          <svg class="timer-svg" width="160" height="160" viewBox="0 0 160 160">
            <circle class="timer-track" cx="80" cy="80" r="68"/>
            <circle class="timer-progress idle" cx="80" cy="80" r="68"
              stroke-dasharray="427" stroke-dashoffset="427"/>
          </svg>
          <div class="timer-text">
            <div class="timer-digits idle" style="font-size:20px;">PAUSED</div>
            <div class="timer-sub">toggle ON to use</div>
          </div>
        </div>
      </div>
      <div class="disabled-banner">
        🔇 FocusForge is off — tab blocking and timers are suspended.<br>
        Flip the toggle in the header to re-enable.
      </div>
      ${renderStatsRow()}
    </div>`;
}

function renderIdlePhase() {
  const s = state.studyMinutes, r = state.restMinutes;
  return `
    <div class="section fade-in">
      <div class="phase-banner">
        <div class="phase-label idle">READY TO FORGE FOCUS</div>
      </div>
      <div class="timer-container">
        <div class="timer-ring-wrap">
          <svg class="timer-svg" width="160" height="160" viewBox="0 0 160 160">
            <circle class="timer-track" cx="80" cy="80" r="68"/>
            <circle class="timer-progress idle" cx="80" cy="80" r="68"
              stroke-dasharray="427" stroke-dashoffset="0"/>
          </svg>
          <div class="timer-text">
            <div class="timer-digits idle">${pad(s)}:00</div>
            <div class="timer-sub">study time</div>
          </div>
        </div>
      </div>
      <div class="controls">
        <div class="config-panel">
          <div class="config-group">
            <label>Study</label>
            <div class="stepper">
              <button class="stepper-btn" id="study-minus">−</button>
              <div class="stepper-val" id="study-val">${s}</div>
              <span class="stepper-unit">min</span>
              <button class="stepper-btn" id="study-plus">+</button>
            </div>
          </div>
          <div class="config-group">
            <label>Rest</label>
            <div class="stepper">
              <button class="stepper-btn" id="rest-minus">−</button>
              <div class="stepper-val" id="rest-val">${r}</div>
              <span class="stepper-unit">min</span>
              <button class="stepper-btn" id="rest-plus">+</button>
            </div>
          </div>
        </div>
        <div class="tab-selector">
          <h3>Study Tabs (select to allow)</h3>
          <div class="select-hint">📌 Select which tabs are for studying. All others will trigger a challenge.</div>
          <div class="tab-list" id="tab-list-idle">${renderTabList()}</div>
        </div>
        <button class="btn-primary" id="btn-start">⚔ Start Focus Session</button>
      </div>
      ${renderStatsRow()}
    </div>`;
}

function renderActivePhase(phase) {
  const isStudy = phase === 'study';
  const circumference = 2 * Math.PI * 68;
  const now = Date.now();
  const total = (isStudy ? state.studyMinutes : state.restMinutes) * 60 * 1000;
  const remaining = Math.max(0, state.endTime - now);
  const offset = circumference * (1 - remaining / total);
  const digits = formatTime(remaining);

  const tabsInfo = isStudy && state.studyTabs.length > 0
    ? `<div style="padding:0 20px;margin-bottom:10px;">
        <div style="font-size:11px;color:var(--muted);letter-spacing:1px;text-transform:uppercase;margin-bottom:6px;">Allowed Tabs</div>
        ${renderAllowedTabs()}
       </div>`
    : (isStudy ? `<div style="text-align:center;font-size:11px;color:var(--muted);margin-bottom:12px;">All tabs allowed (no restrictions set)</div>` : '');

  return `
    <div class="section fade-in">
      <div class="phase-banner">
        <div class="phase-label ${phase}">${isStudy ? 'STUDY SESSION ACTIVE' : 'REST TIME'}</div>
      </div>
      <div class="timer-container">
        <div class="timer-ring-wrap">
          <svg class="timer-svg" width="160" height="160" viewBox="0 0 160 160">
            <circle class="timer-track" cx="80" cy="80" r="68"/>
            <circle class="timer-progress ${phase}" cx="80" cy="80" r="68"
              stroke-dasharray="${circumference.toFixed(2)}"
              stroke-dashoffset="${offset.toFixed(2)}"
              id="timer-progress-ring"/>
          </svg>
          <div class="timer-text">
            <div class="timer-digits ${phase}" id="timer-digits">${digits}</div>
            <div class="timer-sub">${isStudy ? 'remaining' : 'rest remaining'}</div>
          </div>
        </div>
      </div>
      ${isStudy ? `<div style="text-align:center;font-size:11px;color:var(--muted);margin-bottom:10px;">Blocked this session: <span id="session-attempts" style="color:var(--accent);font-weight:700;">${state.sessionBlockedAttempts}</span></div>` : ''}
      ${tabsInfo}
      <div class="controls">
        <button class="btn-primary ${isStudy ? 'stop-mode' : 'rest-mode'}" id="${isStudy ? 'btn-stop' : 'btn-skip-rest'}">
          ${isStudy ? '✕ Abandon Session (−1 HP)' : '⏩ Skip Rest'}
        </button>
      </div>
      ${renderStatsRow()}
    </div>`;
}

function renderTabReviewPhase() {
  return `
    <div class="section fade-in">
      <div class="phase-banner">
        <div class="phase-label review">📋 TAB REVIEW</div>
      </div>
      <div style="padding:0 20px 8px;">
        <div class="notif-banner">⏰ Rest ending soon! Select tabs to allow in your next study session.</div>
        <div style="font-size:10px;color:var(--muted);letter-spacing:2px;text-transform:uppercase;margin-bottom:6px;">Select Study Tabs</div>
        <div class="tab-list" id="tab-list-review">${renderTabList()}</div>
      </div>
      <div class="controls">
        <button class="btn-primary" id="btn-confirm-tabs">✓ Confirm &amp; Start Next Session</button>
        <button class="btn-secondary" id="btn-skip-to-idle">Skip — go to idle</button>
      </div>
    </div>`;
}

// ── Tab List Rendering ────────────────────────────────────────
function renderTabList() {
  if (!allTabs.length) return `<div class="no-tabs">No open tabs found.</div>`;
  return allTabs.map(tab => {
    const sel   = selectedStudyTabs.has(tab.id) ? 'selected' : '';
    const check = sel ? '✓' : '';
    const fav   = tab.favIconUrl
      ? `<img class="tab-favicon" src="${escapeAttr(tab.favIconUrl)}" onerror="this.style.display='none'">`
      : `<div class="tab-favicon-placeholder">🌐</div>`;
    return `
      <div class="tab-item ${sel}" data-tab-id="${parseInt(tab.id, 10)}">
        ${fav}
        <div class="tab-title">${escapeHtml(tab.title || tab.url || 'Untitled')}</div>
        <div class="tab-check">${check}</div>
      </div>`;
  }).join('');
}

function renderAllowedTabs() {
  const allowed = allTabs.filter(t => state.studyTabs.includes(t.id));
  if (!allowed.length) return `<div style="font-size:11px;color:var(--muted);">None set</div>`;
  return allowed.map(tab => {
    const fav = tab.favIconUrl
      ? `<img class="tab-favicon" src="${escapeAttr(tab.favIconUrl)}" onerror="this.style.display='none'">`
      : `<div class="tab-favicon-placeholder">🌐</div>`;
    return `<div style="display:flex;align-items:center;gap:8px;font-size:11px;color:var(--green);margin-bottom:4px;">
      ${fav}
      <span style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:260px;">${escapeHtml(tab.title || tab.url)}</span>
    </div>`;
  }).join('');
}

function renderStatsRow() {
  return `
    <div class="stats-row">
      <div class="stat-card">
        <div class="stat-val gold" id="stat-sessions">${state.totalSessions}</div>
        <div class="stat-label">Sessions</div>
      </div>
      <div class="stat-card">
        <div class="stat-val green" id="stat-streak">${state.streak}</div>
        <div class="stat-label">Streak</div>
      </div>
      <div class="stat-card">
        <div class="stat-val red" id="stat-blocked">${state.blockedAttempts}</div>
        <div class="stat-label">Blocked</div>
      </div>
    </div>`;
}

// ── Phase-specific Event Handlers ────────────────────────────
function attachPhaseHandlers(key) {
  bindStepper('study-minus', 'study-plus', 'study-val', 5, 120, 5, 'studyMinutes');
  bindStepper('rest-minus',  'rest-plus',  'rest-val',  1,  60, 5, 'restMinutes');

  on('btn-start', async () => {
    if (selectedStudyTabs.size === 0) {
      // Warn user that ALL tabs will be blocked if none are selected
      const confirmed = confirm(
        'No study tabs selected.\n\n' +
        'ALL new tab navigations will trigger a challenge during your session.\n\n' +
        'Start anyway?'
      );
      if (!confirmed) return;
    }
    await chrome.runtime.sendMessage({
      type: 'START_SESSION',
      studyMinutes: state.studyMinutes,
      restMinutes:  state.restMinutes,
      studyTabs:    [...selectedStudyTabs],
    });
  });

  on('btn-stop', async () => {
    if (confirm('Abandon this session? You will lose 1 HP and your streak.')) {
      await chrome.runtime.sendMessage({ type: 'STOP_SESSION' });
    }
  });

  on('btn-skip-rest', async () => {
    await chrome.runtime.sendMessage({ type: 'SKIP_REST' });
  });

  on('btn-confirm-tabs', async () => {
    const tabs = [...selectedStudyTabs];
    await chrome.runtime.sendMessage({ type: 'TAB_REVIEW_DONE', studyTabs: tabs });
    await chrome.runtime.sendMessage({
      type: 'START_SESSION',
      studyMinutes: state.studyMinutes,
      restMinutes:  state.restMinutes,
      studyTabs:    tabs,
    });
  });

  on('btn-skip-to-idle', async () => {
    await chrome.runtime.sendMessage({ type: 'TAB_REVIEW_DONE', studyTabs: [] });
  });

  document.querySelectorAll('.tab-item').forEach(item => {
    item.addEventListener('click', () => {
      const tabId = parseInt(item.dataset.tabId, 10);
      if (!Number.isFinite(tabId)) return; // guard against invalid data
      if (selectedStudyTabs.has(tabId)) {
        selectedStudyTabs.delete(tabId);
        item.classList.remove('selected');
        item.querySelector('.tab-check').textContent = '';
      } else {
        selectedStudyTabs.add(tabId);
        item.classList.add('selected');
        item.querySelector('.tab-check').textContent = '✓';
      }
    });
  });
}

function bindStepper(minusId, plusId, valId, min, max, step, key) {
  const valEl = document.getElementById(valId);
  const minus = document.getElementById(minusId);
  const plus  = document.getElementById(plusId);
  if (!valEl || !minus || !plus) return;

  minus.addEventListener('click', () => {
    if (state[key] - step >= min) {
      state[key] -= step;
      valEl.textContent = state[key];
      if (key === 'studyMinutes') {
        const el = document.querySelector('.timer-digits');
        if (el) el.textContent = `${pad(state.studyMinutes)}:00`;
      }
    }
  });
  plus.addEventListener('click', () => {
    if (state[key] + step <= max) {
      state[key] += step;
      valEl.textContent = state[key];
      if (key === 'studyMinutes') {
        const el = document.querySelector('.timer-digits');
        if (el) el.textContent = `${pad(state.studyMinutes)}:00`;
      }
    }
  });
}

function on(id, fn) {
  const el = document.getElementById(id);
  if (el) el.addEventListener('click', fn);
}

// ── Timer Loop ────────────────────────────────────────────────
function startTimerLoop() {
  stopTimerLoop();
  updateTimerDisplay();
  timerInterval = setInterval(updateTimerDisplay, 1000);
}

function stopTimerLoop() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null; }
}

function updateTimerDisplay() {
  if (!state || (state.phase !== 'study' && state.phase !== 'rest')) {
    stopTimerLoop();
    return;
  }
  const now          = Date.now();
  const remaining    = Math.max(0, state.endTime - now);
  const total        = (state.phase === 'study' ? state.studyMinutes : state.restMinutes) * 60 * 1000;
  const circumference = 2 * Math.PI * 68;
  const offset       = circumference * (1 - remaining / total);

  const digitsEl = document.getElementById('timer-digits');
  const ringEl   = document.getElementById('timer-progress-ring');
  if (digitsEl) digitsEl.textContent = formatTime(remaining);
  if (ringEl)   ringEl.setAttribute('stroke-dashoffset', offset.toFixed(2));

  if (remaining === 0) stopTimerLoop();
}

// ── Helpers ───────────────────────────────────────────────────
function formatTime(ms) {
  const total = Math.ceil(ms / 1000);
  return `${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}

function pad(n) { return String(n).padStart(2, '0'); }

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// For use in HTML attribute values (src, href)
function escapeAttr(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E');
}
