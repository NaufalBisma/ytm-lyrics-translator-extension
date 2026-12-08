/**
 * Extension Settings Menu Script (opened via right-click -> Extension Settings / Options).
 *
 * Manages:
 * - Real-time toggles for translation, romanization, live sync, and external lyrics fallback.
 * - Target language & translation provider settings (Google, DeepL, LibreTranslate)
 *   with optional host permission requests.
 * - Translation cache statistics & clearing.
 */

const els = {
  form: document.getElementById('settings-form'),
  statusDot: document.getElementById('status-dot'),
  enableTranslation: document.getElementById('enable-translation'),
  enableRomanization: document.getElementById('enable-romanization'),
  enableLiveSync: document.getElementById('enable-live-sync'),
  enableExternalLyrics: document.getElementById('enable-external-lyrics'),
  targetLanguage: document.getElementById('target-language'),
  provider: document.getElementById('provider'),
  deeplConfig: document.getElementById('deepl-config'),
  deeplApiKey: document.getElementById('deepl-api-key'),
  deeplUsePro: document.getElementById('deepl-use-pro'),
  toggleDeeplKey: document.getElementById('toggle-deepl-key'),
  libreConfig: document.getElementById('libre-config'),
  libreUrl: document.getElementById('libre-url'),
  libreApiKey: document.getElementById('libre-api-key'),
  cacheStats: document.getElementById('cache-stats'),
  clearCacheBtn: document.getElementById('clear-cache-btn'),
  debugMode: document.getElementById('debug-mode'),
  toast: document.getElementById('toast')
};

let toastTimer = null;

function showToast(message, isError = false) {
  els.toast.textContent = message;
  els.toast.classList.toggle('error', isError);
  els.toast.classList.remove('hidden');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.classList.add('hidden');
  }, 3200);
}

function sendMessage(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(res || { ok: false });
    });
  });
}

function updateProviderVisibility() {
  const provider = els.provider.value;
  els.deeplConfig.classList.toggle('hidden', provider !== 'deepl');
  els.libreConfig.classList.toggle('hidden', provider !== 'libretranslate');
}

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function refreshCacheStats() {
  const res = await sendMessage({ type: 'GET_CACHE_STATS' });
  if (res?.ok && res.stats) {
    els.cacheStats.textContent = `${res.stats.count} lines cached (${formatBytes(res.stats.approxBytes)})`;
  } else {
    els.cacheStats.textContent = 'Unable to load cache stats.';
  }
}

async function ensureProviderHostPermission(settings) {
  if (!chrome.permissions || typeof chrome.permissions.request !== 'function') {
    return true;
  }

  let originPattern = null;
  if (settings.provider === 'deepl') {
    const isPro = settings.deeplUsePro && !settings.deeplApiKey.trim().endsWith(':fx');
    originPattern = isPro ? 'https://api.deepl.com/*' : 'https://api-free.deepl.com/*';
  } else if (settings.provider === 'libretranslate') {
    try {
      const parsed = new URL(settings.libreTranslateUrl || 'https://libretranslate.com');
      originPattern = `${parsed.origin}/*`;
    } catch (_err) {
      showToast('Invalid LibreTranslate URL.', true);
      return false;
    }
  } else {
    return true;
  }

  const alreadyGranted = await chrome.permissions.contains({ origins: [originPattern] });
  if (alreadyGranted) return true;

  try {
    const granted = await chrome.permissions.request({ origins: [originPattern] });
    if (!granted) {
      showToast(`Permission denied for ${originPattern}.`, true);
    }
    return granted;
  } catch (err) {
    showToast(`Failed to request host permission: ${err?.message || err}`, true);
    return false;
  }
}

function collectSettingsFromForm() {
  return {
    enableTranslation: els.enableTranslation.checked,
    enableRomanization: els.enableRomanization.checked,
    enableLiveSync: els.enableLiveSync.checked,
    enableExternalLyrics: els.enableExternalLyrics.checked,
    targetLanguage: els.targetLanguage.value,
    provider: els.provider.value,
    deeplApiKey: els.deeplApiKey.value.trim(),
    deeplUsePro: els.deeplUsePro.checked,
    libreTranslateUrl: els.libreUrl.value.trim() || 'https://libretranslate.com',
    libreTranslateApiKey: els.libreApiKey.value.trim(),
    debugMode: els.debugMode.checked
  };
}

async function persistSettings(partial, { requestPermission = false, silent = false } = {}) {
  const full = { ...collectSettingsFromForm(), ...(partial || {}) };

  if (requestPermission) {
    if (full.provider === 'deepl' && !full.deeplApiKey) {
      showToast('Please enter your DeepL API Key first.', true);
      return;
    }
    const granted = await ensureProviderHostPermission(full);
    if (!granted) return;
  }

  const res = await sendMessage({ type: 'SAVE_SETTINGS', payload: full });
  if (res?.ok) {
    if (!silent) showToast('Settings saved & applied.');
  } else {
    showToast('Failed to save settings.', true);
  }
}

async function initPopup() {
  const ping = await sendMessage({ type: 'PING' });
  if (ping?.ok) {
    els.statusDot.classList.add('online');
    els.statusDot.title = 'Service worker active';
  } else {
    els.statusDot.classList.add('offline');
    els.statusDot.title = 'Service worker unavailable';
  }

  const res = await sendMessage({ type: 'GET_SETTINGS' });
  if (res?.ok && res.settings) {
    const s = res.settings;
    els.enableTranslation.checked = Boolean(s.enableTranslation);
    els.enableRomanization.checked = Boolean(s.enableRomanization);
    els.enableLiveSync.checked = s.enableLiveSync !== false;
    els.enableExternalLyrics.checked = s.enableExternalLyrics !== false;
    els.targetLanguage.value = s.targetLanguage || 'en';
    els.provider.value = s.provider || 'google';
    els.deeplApiKey.value = s.deeplApiKey || '';
    els.deeplUsePro.checked = Boolean(s.deeplUsePro);
    els.libreUrl.value = s.libreTranslateUrl || 'https://libretranslate.com';
    els.libreApiKey.value = s.libreTranslateApiKey || '';
    els.debugMode.checked = Boolean(s.debugMode);
    updateProviderVisibility();
  }

  await refreshCacheStats();

  els.provider.addEventListener('change', updateProviderVisibility);

  els.enableTranslation.addEventListener('change', () => persistSettings({}, { silent: false }));
  els.enableRomanization.addEventListener('change', () => persistSettings({}, { silent: false }));
  els.enableLiveSync.addEventListener('change', () => persistSettings({}, { silent: false }));
  els.enableExternalLyrics.addEventListener('change', () => persistSettings({}, { silent: false }));
  els.debugMode.addEventListener('change', () => persistSettings({}, { silent: false }));

  els.toggleDeeplKey.addEventListener('click', () => {
    els.deeplApiKey.type = els.deeplApiKey.type === 'password' ? 'text' : 'password';
  });

  els.form.addEventListener('submit', async (event) => {
    event.preventDefault();
    await persistSettings({}, { requestPermission: true, silent: false });
  });

  els.clearCacheBtn.addEventListener('click', async () => {
    const clearRes = await sendMessage({ type: 'CLEAR_CACHE' });
    if (clearRes?.ok) {
      showToast(`Cache cleared (${clearRes.removed || 0} entries removed).`);
      await refreshCacheStats();
    } else {
      showToast('Failed to clear cache.', true);
    }
  });
}

initPopup();
