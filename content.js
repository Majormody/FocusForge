// FocusForge Content Script
// This runs on every page and listens for overlay injection commands

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'REMOVE_OVERLAY') {
    const overlay = document.getElementById('focusforge-overlay');
    if (overlay) overlay.remove();
    sendResponse({ ok: true });
  }
  return true;
});
