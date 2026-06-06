// ============================================================
// FocusForge Background Service Worker  v1.3
// Key fix: MV3 service workers are killed after ~30s idle.
// On wake, stateReady=false. All listeners must await ensureReady()
// before checking state — never bail with an early return.
// ============================================================

const DEFAULT_STATE = {
  phase: 'idle',
  studyMinutes: 25,
  restMinutes: 5,
  startTime: null,
  endTime: null,
  studyTabs: [],
  hp: 5,
  maxHp: 5,
  streak: 0,
  totalSessions: 0,
  xp: 0,
  level: 1,
  blockedAttempts: 0,
  sessionBlockedAttempts: 0,
  pendingTabReview: false,
  disabled: false,
};

let state = { ...DEFAULT_STATE };
let stateReady = false;
let loadingPromise = null;  // ensures loadState only runs once at a time

// Sets of tab IDs used for blocking
const flaggedNewTabs  = new Set(); // tabs opened during study, awaiting load
const pendingChallenge = new Set(); // tabs currently showing challenge

// ── State Loading ────────────────────────────────────────────
// ensureReady() is called at the top of EVERY event handler.
// If the service worker was killed and just woke up, this
// reloads state from storage before any logic runs.
function ensureReady() {
  if (stateReady) return Promise.resolve();
  if (loadingPromise) return loadingPromise;
  loadingPromise = _loadState();
  return loadingPromise;
}


// ── State Sanitization ───────────────────────────────────────
// Validates and clamps all fields loaded from storage.
// Prevents prototype pollution and out-of-range values.
function sanitizeState(raw) {
  const VALID_PHASES = ['idle', 'study', 'rest'];
  return {
    phase:                  VALID_PHASES.includes(raw.phase) ? raw.phase : 'idle',
    studyMinutes:           clampInt(raw.studyMinutes, 5, 120, 25),
    restMinutes:            clampInt(raw.restMinutes, 1, 60, 5),
    startTime:              Number.isFinite(raw.startTime) ? raw.startTime : null,
    endTime:                Number.isFinite(raw.endTime)   ? raw.endTime   : null,
    studyTabs:              Array.isArray(raw.studyTabs) ? raw.studyTabs.filter(Number.isInteger) : [],
    hp:                     clampInt(raw.hp, 0, 10, 5),
    maxHp:                  clampInt(raw.maxHp, 1, 10, 5),
    streak:                 clampInt(raw.streak, 0, Infinity, 0),
    totalSessions:          clampInt(raw.totalSessions, 0, Infinity, 0),
    xp:                     clampInt(raw.xp, 0, Infinity, 0),
    level:                  clampInt(raw.level, 1, Infinity, 1),
    blockedAttempts:        clampInt(raw.blockedAttempts, 0, Infinity, 0),
    sessionBlockedAttempts: clampInt(raw.sessionBlockedAttempts, 0, Infinity, 0),
    pendingTabReview:       raw.pendingTabReview === true,
    disabled:               raw.disabled === true,
  };
}

function clampInt(val, min, max, fallback) {
  const n = parseInt(val, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

async function _loadState() {
  try {
    const saved = await chrome.storage.local.get('focusforge_state');
    if (saved.focusforge_state) {
      state = { ...DEFAULT_STATE, ...sanitizeState(saved.focusforge_state) };
      // If a session was running when the browser closed, check if it expired
      if (state.phase === 'study' || state.phase === 'rest') {
        const now = Date.now();
        if (!state.endTime || now >= state.endTime) {
          state.phase = 'idle';
          await _saveState();
        } else {
          rescheduleAlarms();
        }
      }
    }
  } catch (e) {
    console.error('FocusForge: failed to load state', e);
  }
  stateReady = true;
  loadingPromise = null;
}

// Call ensureReady on service worker boot too
ensureReady();

chrome.runtime.onInstalled.addListener(() => {
  stateReady = false;
  loadingPromise = null;
  ensureReady();
});

chrome.runtime.onStartup.addListener(() => {
  stateReady = false;
  loadingPromise = null;
  ensureReady();
});

// ── Message Router ───────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  // Security: only accept messages from this extension's own pages
  // (popup, content scripts). Reject messages from external web pages.
  if (sender.origin && !sender.origin.startsWith('chrome-extension://') && !sender.origin.startsWith('edge-extension://')) {
    sendResponse({ error: 'Unauthorized sender' });
    return false;
  }
  (async () => {
    await ensureReady();
    switch (msg.type) {

      case 'GET_STATE':
        sendResponse({ state: getPublicState() });
        break;

      case 'START_SESSION': {
        const studyMins = clampInt(msg.studyMinutes, 5, 120, 25);
        const restMins  = clampInt(msg.restMinutes, 1, 60, 5);
        const tabs = Array.isArray(msg.studyTabs) ? msg.studyTabs.filter(Number.isInteger) : [];
        await startSession(studyMins, restMins, tabs);
        sendResponse({ state: getPublicState() });
        break;
      }

      case 'STOP_SESSION':
        await stopSession();
        sendResponse({ state: getPublicState() });
        break;

      case 'TAB_REVIEW_DONE':
        await finishTabReview(msg.studyTabs);
        sendResponse({ state: getPublicState() });
        break;

      case 'SKIP_REST':
        await skipRest();
        sendResponse({ state: getPublicState() });
        break;

      case 'CHALLENGE_RESULT': {
        const tabId = sender.tab && sender.tab.id;
        // Security: only process results from tabs we actually challenged
        if (!tabId || !pendingChallenge.has(tabId)) {
          sendResponse({ error: 'No pending challenge for this tab' });
          break;
        }
        // Security: passed must be a boolean, not a truthy value
        const passed = msg.passed === true;
        await handleChallengeResult(passed, tabId);
        sendResponse({ state: getPublicState() });
        break;
      }

      case 'TOGGLE_DISABLED':
        state.disabled = !state.disabled;
        if (!state.disabled && state.phase !== 'idle') {
          if (state.endTime && Date.now() >= state.endTime) {
            state.phase = 'idle';
            await chrome.alarms.clearAll();
          }
        }
        await _saveState();
        broadcastState();
        sendResponse({ state: getPublicState() });
        break;

      case 'GET_CURRENT_TABS': {
        const tabs = await chrome.tabs.query({ currentWindow: true });
        sendResponse({
          tabs: tabs
            .filter(t => t.url && !isInternalUrl(t.url))
            .map(t => ({
              id: t.id,
              title: t.title || t.url,
              url: t.url,
              favIconUrl: t.favIconUrl || '',
            })),
        });
        break;
      }

      default:
        sendResponse({ error: 'Unknown message type' });
    }
  })();
  return true;
});

// ── Session Lifecycle ────────────────────────────────────────
async function startSession(studyMinutes, restMinutes, studyTabs) {
  state.phase = 'study';
  state.studyMinutes = studyMinutes;
  state.restMinutes = restMinutes;
  state.studyTabs = studyTabs || [];
  state.startTime = Date.now();
  state.endTime = Date.now() + studyMinutes * 60 * 1000;
  state.sessionBlockedAttempts = 0;
  pendingChallenge.clear();
  flaggedNewTabs.clear();

  await chrome.alarms.clearAll();
  chrome.alarms.create('study_end', { when: state.endTime });

  await _saveState();
  broadcastState();
}

async function endStudy() {
  state.phase = 'rest';
  state.startTime = Date.now();
  state.endTime = Date.now() + state.restMinutes * 60 * 1000;
  state.totalSessions += 1;
  state.streak += 1;
  const xpGained = 50 + state.streak * 10;
  state.xp += xpGained;
  checkLevelUp();

  await chrome.alarms.clearAll();
  chrome.alarms.create('rest_end', { when: state.endTime });
  const warningTime = state.endTime - 60 * 1000;
  if (warningTime > Date.now()) {
    chrome.alarms.create('rest_warning', { when: warningTime });
  }

  await _saveState();
  broadcastState();

  chrome.notifications.create('study_done', {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: '🎉 Study session complete!',
    message: `Great work! You earned ${xpGained} XP. Rest time: ${state.restMinutes} min.`,
    priority: 2,
  });
}

async function showTabReviewNotification() {
  state.pendingTabReview = true;
  await _saveState();
  broadcastState();
  chrome.notifications.create('rest_warning_notif', {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: '⏰ Rest ending in 1 minute!',
    message: 'Open FocusForge to choose your study tabs for the next session.',
    priority: 2,
  });
}

async function endRest() {
  state.pendingTabReview = true;
  state.phase = 'idle';
  await _saveState();
  broadcastState();
  chrome.notifications.create('rest_done', {
    type: 'basic',
    iconUrl: 'icons/icon128.png',
    title: '⚡ Rest time over!',
    message: 'Open FocusForge to review your tabs and start the next session.',
    priority: 2,
  });
  chrome.action.openPopup().catch(() => {});
}

async function finishTabReview(studyTabs) {
  state.studyTabs = studyTabs || [];
  state.pendingTabReview = false;
  await _saveState();
  broadcastState();
}

async function stopSession() {
  if (state.phase === 'study') {
    state.streak = 0;
    state.hp = Math.max(0, state.hp - 1);
  }
  state.phase = 'idle';
  state.startTime = null;
  state.endTime = null;
  state.sessionBlockedAttempts = 0;
  pendingChallenge.clear();
  flaggedNewTabs.clear();
  await chrome.alarms.clearAll();
  await _saveState();
  broadcastState();
}

async function skipRest() {
  state.phase = 'idle';
  state.startTime = null;
  state.endTime = null;
  await chrome.alarms.clearAll();
  await _saveState();
  broadcastState();
}

// ── Alarms ───────────────────────────────────────────────────
chrome.alarms.onAlarm.addListener(async (alarm) => {
  await ensureReady();
  if (alarm.name === 'study_end')         await endStudy();
  else if (alarm.name === 'rest_warning') await showTabReviewNotification();
  else if (alarm.name === 'rest_end')     await endRest();
});

function rescheduleAlarms() {
  const now = Date.now();
  if (state.phase === 'study' && state.endTime > now) {
    chrome.alarms.create('study_end', { when: state.endTime });
  } else if (state.phase === 'rest' && state.endTime > now) {
    chrome.alarms.create('rest_end', { when: state.endTime });
    const warningTime = state.endTime - 60 * 1000;
    if (warningTime > now) chrome.alarms.create('rest_warning', { when: warningTime });
  }
}

// ── Tab Blocking ─────────────────────────────────────────────
chrome.tabs.onCreated.addListener(async (tab) => {
  await ensureReady();
  if (state.phase !== 'study' || state.disabled) return;
  flaggedNewTabs.add(tab.id);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await ensureReady();
  if (state.phase !== 'study' || state.disabled) return;
  if (changeInfo.status !== 'complete') return;

  const url = tab.url || '';

  // If the tab is still on an internal/newtab URL, keep the flag alive
  // and wait — the user is about to type a real URL.
  if (isInternalUrl(url)) {
    return; // do NOT delete from flaggedNewTabs
  }

  const wasFlaggedNewTab = flaggedNewTabs.has(tabId);
  flaggedNewTabs.delete(tabId);

  const allowed = isTabAllowed(tabId);
  const pending = pendingChallenge.has(tabId);

  if (allowed) return;
  if (pending) return;

  pendingChallenge.add(tabId);
  state.sessionBlockedAttempts++;
  state.blockedAttempts++;
  await _saveState();
  broadcastState();

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: injectChallengeOverlay,
      args: [state.hp, state.maxHp, state.sessionBlockedAttempts],
    });
  } catch (e) {
    console.error('[FF] inject FAILED tab=' + tabId + ' err=' + e.message);
    pendingChallenge.delete(tabId);
    chrome.tabs.remove(tabId).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  pendingChallenge.delete(tabId);
  flaggedNewTabs.delete(tabId);
});

// ── Helpers ──────────────────────────────────────────────────
function isTabAllowed(tabId) {
  if (state.studyTabs.length === 0) return false;
  return state.studyTabs.includes(tabId);
}

function isInternalUrl(url) {
  if (!url) return true;
  return (
    url === 'about:blank' ||
    url.startsWith('chrome://') ||
    url.startsWith('chrome-extension://') ||
    url.startsWith('edge://') ||
    url.startsWith('edge-extension://') ||
    url.startsWith('about:') ||
    url.startsWith('brave://')
  );
}

async function handleChallengeResult(passed, tabId) {
  pendingChallenge.delete(tabId);
  if (!passed) {
    state.hp = Math.max(0, state.hp - 1);
    await _saveState();
    broadcastState();
    if (state.hp === 0) {
      await stopSession();
      chrome.notifications.create('hp_zero', {
        type: 'basic',
        iconUrl: 'icons/icon128.png',
        title: '💀 Focus broken!',
        message: 'You ran out of HP. Session ended.',
        priority: 2,
      });
    } else {
      chrome.tabs.remove(tabId).catch(() => {});
    }
  } else {
    state.studyTabs.push(tabId);
    await _saveState();
    broadcastState();
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        func: () => {
          const o = document.getElementById('focusforge-overlay');
          if (o) o.remove();
          document.body.style.overflow = '';
        },
      });
    } catch (e) {}
  }
}

// ── XP & Levels ──────────────────────────────────────────────
function checkLevelUp() {
  while (state.xp >= state.level * 100) {
    state.xp -= state.level * 100;
    state.level += 1;
    state.maxHp = Math.min(10, state.maxHp + 1);
    state.hp = state.maxHp;
    chrome.notifications.create(`level_up_${state.level}`, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: `⬆️ Level Up! You're now Level ${state.level}`,
      message: `Max HP increased to ${state.maxHp}. Keep grinding!`,
      priority: 2,
    });
  }
}

function getPublicState() { return { ...state }; }

async function _saveState() {
  await chrome.storage.local.set({ focusforge_state: state });
}

function broadcastState() {
  chrome.runtime.sendMessage({ type: 'STATE_UPDATE', state: getPublicState() })
    .catch(() => {});
}

// ── Challenge Overlay (injected into blocked pages) ──────────
function injectChallengeOverlay(hp, maxHp, attempts) {
  // If already showing, don't add another
  if (document.getElementById('focusforge-overlay')) return;

  const QUESTIONS = [
    { q: 'What is 17 × 8?',                  a: '136' },
    { q: 'Square root of 144?',              a: '12'  },
    { q: 'Seconds in 3.5 minutes?',          a: '210' },
    { q: 'What is 256 ÷ 16?',               a: '16'  },
    { q: 'What is 13² − 100?',              a: '69'  },
    { q: 'Type exactly: I choose to focus',  a: 'I choose to focus' },
    { q: 'What is 7³?',                     a: '343' },
    { q: 'Days in 3 weeks?',                a: '21'  },
    { q: 'What is 15% of 200?',             a: '30'  },
    { q: 'What is 9 × 9 − 11?',            a: '70'  },
    { q: 'Minutes in 2.5 hours?',           a: '150' },
    { q: 'What is 2⁸?',                    a: '256' },
    { q: 'What is 6 × 7 + 3?',            a: '45'  },
    { q: 'Type exactly: back to work',      a: 'back to work' },
  ];

  const q = QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)];

  // Overlay wrapper
  const overlay = document.createElement('div');
  overlay.id = 'focusforge-overlay';
  Object.assign(overlay.style, {
    position: 'fixed', top: '0', left: '0',
    width: '100vw', height: '100vh',
    background: 'rgba(7,7,16,0.97)',
    zIndex: '2147483647',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontFamily: "'Courier New', monospace",
    boxSizing: 'border-box',
  });

  // Card
  const card = document.createElement('div');
  Object.assign(card.style, {
    background: 'linear-gradient(135deg,#0f0f23,#1a1a3e)',
    border: '2px solid #ff3c5a',
    borderRadius: '16px',
    padding: '36px',
    maxWidth: '480px',
    width: '90%',
    boxShadow: '0 0 60px rgba(255,60,90,0.3)',
    textAlign: 'center',
    color: '#fff',
    boxSizing: 'border-box',
  });

  function el(tag, styles, text) {
    const e = document.createElement(tag);
    if (styles) Object.assign(e.style, styles);
    if (text !== undefined) e.textContent = text;
    return e;
  }

  card.appendChild(el('div', { fontSize:'12px', color:'#ff3c5a', letterSpacing:'3px', marginBottom:'8px', textTransform:'uppercase' }, '⚠ Focus Breach Detected'));
  card.appendChild(el('div', { fontSize:'24px', fontWeight:'bold', marginBottom:'6px' }, 'CHALLENGE REQUIRED'));
  card.appendChild(el('div', { fontSize:'11px', color:'#888', marginBottom:'16px' }, `Attempt #${attempts} this session`));

  // Hearts
  const heartsRow = el('div', { display:'flex', justifyContent:'center', gap:'5px', marginBottom:'4px' });
  for (let i = 0; i < maxHp; i++) {
    heartsRow.appendChild(el('div', {
      width:'16px', height:'16px', borderRadius:'3px',
      background: i < hp ? '#ff3c5a' : '#2a1a2a',
      boxShadow: i < hp ? '0 0 5px rgba(255,60,90,0.5)' : 'none',
      flexShrink: '0',
    }));
  }
  card.appendChild(heartsRow);
  card.appendChild(el('div', { fontSize:'11px', color:'#888', marginBottom:'18px', fontFamily:'monospace' }, `HP: ${hp} / ${maxHp}`));

  // Question
  const qBox = el('div', { background:'rgba(255,60,90,0.08)', border:'1px solid rgba(255,60,90,0.25)', borderRadius:'10px', padding:'14px', marginBottom:'16px' });
  qBox.appendChild(el('div', { fontSize:'18px', fontWeight:'bold', color:'#ffd700', lineHeight:'1.4' }, q.q));
  card.appendChild(qBox);

  // Input
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Your answer...';
  input.autocomplete = 'off';
  input.spellcheck = false;
  Object.assign(input.style, {
    width:'100%', padding:'11px 14px', borderRadius:'8px',
    border:'2px solid #444', background:'#0a0a1a', color:'#fff',
    fontSize:'15px', fontFamily:'inherit',
    boxSizing:'border-box', outline:'none', marginBottom:'12px',
    display:'block',
  });
  card.appendChild(input);

  // Buttons
  const btnRow = el('div', { display:'flex', gap:'10px', justifyContent:'center' });
  const submitBtn = el('button', {
    background:'linear-gradient(135deg,#ff3c5a,#cc1a3a)', border:'none',
    borderRadius:'8px', padding:'11px 24px', color:'#fff',
    fontSize:'13px', fontWeight:'bold', cursor:'pointer', fontFamily:'inherit',
  }, 'Submit Answer');
  const backBtn = el('button', {
    background:'transparent', border:'2px solid #444', borderRadius:'8px',
    padding:'11px 18px', color:'#888', fontSize:'13px', cursor:'pointer', fontFamily:'inherit',
  }, '← Go Back');
  btnRow.appendChild(submitBtn);
  btnRow.appendChild(backBtn);
  card.appendChild(btnRow);

  // Feedback
  const feedback = el('div', { marginTop:'12px', fontSize:'13px', minHeight:'18px', fontWeight:'bold', fontFamily:'monospace' });
  card.appendChild(feedback);

  card.appendChild(el('div', { marginTop:'16px', fontSize:'10px', color:'#555', lineHeight:'1.6' },
    'Correct → tab whitelisted   |   Wrong → −1 HP   |   0 HP → session ends'));

  overlay.appendChild(card);

  // Insert into page
  const target = document.body || document.documentElement;
  target.insertBefore(overlay, target.firstChild);
  document.documentElement.style.overflow = 'hidden';

  setTimeout(() => input.focus(), 50);

  let answered = false;

  function checkAnswer() {
    if (answered) return;
    const ans = input.value.trim().toLowerCase();
    const correct = q.a.toLowerCase();
    if (ans === correct) {
      answered = true;
      feedback.style.color = '#00e887';
      feedback.textContent = '✓ Correct! Tab whitelisted.';
      submitBtn.disabled = true;
      chrome.runtime.sendMessage({ type: 'CHALLENGE_RESULT', passed: true });
      setTimeout(() => {
        document.documentElement.style.overflow = '';
        overlay.remove();
      }, 700);
    } else {
      feedback.style.color = '#ff3c5a';
      feedback.textContent = '✗ Wrong — you lost 1 HP.';
      input.value = '';
      setTimeout(() => { feedback.textContent = ''; input.focus(); }, 1500);
      chrome.runtime.sendMessage({ type: 'CHALLENGE_RESULT', passed: false });
    }
  }

  submitBtn.addEventListener('click', checkAnswer);
  input.addEventListener('keydown', e => { if (e.key === 'Enter') checkAnswer(); });
  backBtn.addEventListener('click', () => {
    document.documentElement.style.overflow = '';
    overlay.remove();
    history.back();
  });
}
