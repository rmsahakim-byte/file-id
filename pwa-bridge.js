(function () {
  'use strict';

  const CONFIG_KEY = 'fileid.pwa.config.v2';
  const AUTH_KEY = 'fileid.pwa.access.v2';
  const INSTALL_DISMISSED_KEY = 'fileid.pwa.installDismissed.v1';

  let deferredInstallPrompt = null;
  let onReadyCallback = null;
  let booted = false;

  function readSavedConfig() {
    try {
      return JSON.parse(localStorage.getItem(CONFIG_KEY) || '{}') || {};
    } catch (_) {
      return {};
    }
  }

  function getConfig() {
    const base = window.FILE_ID_CONFIG || {};
    const saved = readSavedConfig();
    return {
      GAS_WEBAPP_URL: String(saved.GAS_WEBAPP_URL || base.GAS_WEBAPP_URL || '').trim()
    };
  }

  function saveLocalConfig(gasUrl) {
    localStorage.setItem(
      CONFIG_KEY,
      JSON.stringify({
        GAS_WEBAPP_URL: String(gasUrl || '').trim()
      })
    );
  }

  function clearLocalConfig() {
    localStorage.removeItem(CONFIG_KEY);
  }

  function isConfigured() {
    const cfg = getConfig();
    return /^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(?:\?.*)?$/i.test(cfg.GAS_WEBAPP_URL);
  }

  function readAuth() {
    try {
      return JSON.parse(localStorage.getItem(AUTH_KEY) || 'null');
    } catch (_) {
      return null;
    }
  }

  function saveAuth(accessKey, email) {
    const data = {
      accessKey: String(accessKey || '').trim(),
      email: String(email || '').trim()
    };
    localStorage.setItem(AUTH_KEY, JSON.stringify(data));
    return data;
  }

  function clearAuth() {
    localStorage.removeItem(AUTH_KEY);
  }

  function isAuthValid() {
    const auth = readAuth();
    return Boolean(auth && auth.accessKey);
  }

  function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));
  }

  function isStandalone() {
    return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  }

  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) && !window.MSStream;
  }

  function ensureOverlay() {
    let el = document.getElementById('pwaAuthOverlay');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'pwaAuthOverlay';
    el.className = 'pwa-overlay';
    document.body.appendChild(el);
    return el;
  }

  function hideOverlay() {
    const el = document.getElementById('pwaAuthOverlay');
    if (el) el.hidden = true;
  }

  function showAuthOverlay(statusMessage, forceConfig) {
    const el = ensureOverlay();
    el.hidden = false;
    const cfg = getConfig();
    const needsConfig = forceConfig || !isConfigured();

    if (needsConfig) {
      el.innerHTML = `
        <div class="pwa-card">
          <div class="pwa-brand">▣ File_ID</div>
          <h2>Hubungkan ke Server Apps Script</h2>
          <p class="pwa-muted">Tempelkan link Web App Google Apps Script Anda (akhiran <code>/exec</code>). Pengaturan ini tersimpan hanya di HP/browser ini.</p>
          ${statusMessage ? `<p class="pwa-alert">${esc(statusMessage)}</p>` : ''}
          <form id="pwaConfigForm">
            <label>
              Link Web App Apps Script
              <input name="gasUrl" type="url" required placeholder="https://script.google.com/macros/s/.../exec" value="${esc(cfg.GAS_WEBAPP_URL)}">
            </label>
            <div class="pwa-actions">
              <button type="submit">Simpan & Lanjutkan</button>
              ${isConfigured() ? `<button type="button" class="secondary" id="pwaCancelConfig">Batal</button>` : ''}
            </div>
          </form>
        </div>
      `;
      el.querySelector('#pwaConfigForm').onsubmit = (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const gasUrl = String(fd.get('gasUrl') || '').trim();
        if (!/^https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec(?:\?.*)?$/i.test(gasUrl)) {
          showAuthOverlay('Link harus berupa Web App Google Apps Script (berakhiran /exec).', true);
          return;
        }
        saveLocalConfig(gasUrl);
        showAuthOverlay('', false);
      };
      const cancelBtn = el.querySelector('#pwaCancelConfig');
      if (cancelBtn) cancelBtn.onclick = () => showAuthOverlay('', false);
      return;
    }

    el.innerHTML = `
      <div class="pwa-card">
        <div class="pwa-brand">▣ File_ID</div>
        <h2>Masukkan Kunci Akses Pribadi</h2>
        <p class="pwa-muted">Masukkan kunci rahasia yang sudah Anda pasang di Apps Script. Setelah berhasil, HP ini akan mengingatnya secara lokal.</p>
        ${statusMessage ? `<p class="pwa-alert">${esc(statusMessage)}</p>` : ''}
        <form id="pwaKeyForm">
          <label>
            Kunci Akses Pribadi
            <input id="pwaKeyInput" name="accessKey" type="password" required autocomplete="current-password" placeholder="Masukkan kunci akses Anda…">
          </label>
          <label style="display:flex;align-items:center;gap:8px;margin:-4px 0 14px;font-size:13px">
            <input type="checkbox" id="pwaShowKey"> Tampilkan kunci akses
          </label>
          <div class="pwa-actions">
            <button type="button" class="secondary" id="pwaEditCfgBtn">Ganti Link Server</button>
            <button type="submit" id="pwaKeySubmitBtn">Masuk</button>
          </div>
        </form>
      </div>
    `;

    const keyInput = el.querySelector('#pwaKeyInput');
    const showKey = el.querySelector('#pwaShowKey');
    const submitBtn = el.querySelector('#pwaKeySubmitBtn');

    showKey.onchange = () => {
      keyInput.type = showKey.checked ? 'text' : 'password';
    };

    el.querySelector('#pwaEditCfgBtn').onclick = () => showAuthOverlay('', true);

    el.querySelector('#pwaKeyForm').onsubmit = async (ev) => {
      ev.preventDefault();
      const key = String(keyInput.value || '').trim();
      if (!key) return;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Memeriksa…';
      try {
        const res = await rawCallApiWithKey('verifyAuth', [], key);
        saveAuth(key, res?.email || '');
        hideOverlay();
        if (!booted && typeof onReadyCallback === 'function') {
          booted = true;
          onReadyCallback();
        } else if (typeof window.render === 'function' && typeof state !== 'undefined' && state) {
          window.render();
        }
      } catch (err) {
        clearAuth();
        showAuthOverlay(err?.message || 'Kunci akses salah.', false);
      }
    };

    setTimeout(() => keyInput.focus(), 50);
  }

  async function rawCallApiWithKey(action, args, overrideKey) {
    const cfg = getConfig();
    if (!isConfigured()) {
      showAuthOverlay('Masukkan link Web App Apps Script terlebih dahulu.', true);
      throw new Error('Link server PWA belum diisi.');
    }

    const accessKey = overrideKey || readAuth()?.accessKey || '';
    if (!accessKey) {
      clearAuth();
      showAuthOverlay('Silakan masukkan Kunci Akses Pribadi Anda.', false);
      throw new Error('Kunci akses diperlukan.');
    }

    let res;
    try {
      res = await fetch(cfg.GAS_WEBAPP_URL, {
        method: 'POST',
        redirect: 'follow',
        credentials: 'omit',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8'
        },
        body: JSON.stringify({
          action,
          args: Array.isArray(args) ? args : [],
          accessKey
        })
      });
    } catch (_) {
      throw new Error('Tidak dapat terhubung ke server Apps Script. Periksa koneksi internet Anda.');
    }

    const text = await res.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch (_) {
      throw new Error(
        "Respons server bukan JSON. Pastikan Code.gs sudah di-deploy ulang dengan akses 'Anyone' dan Execute as 'Me'."
      );
    }

    if (data && data.authError) {
      clearAuth();
      showAuthOverlay(data.error || 'Kunci akses tidak cocok.', false);
      throw new Error(data.error || 'Akses ditolak.');
    }

    if (!data || data.ok !== true) {
      throw new Error((data && data.error) || 'Permintaan server gagal.');
    }

    return data.result;
  }

  function createRunner(opts) {
    const runnerState = {
      onSuccess: opts?.onSuccess || null,
      onFailure: opts?.onFailure || null,
      userObject: opts?.userObject
    };

    return new Proxy(
      {},
      {
        get(_, prop) {
          if (prop === 'withSuccessHandler') {
            return (fn) => createRunner({ ...runnerState, onSuccess: fn });
          }
          if (prop === 'withFailureHandler') {
            return (fn) => createRunner({ ...runnerState, onFailure: fn });
          }
          if (prop === 'withUserObject') {
            return (obj) => createRunner({ ...runnerState, userObject: obj });
          }
          return (...args) => {
            rawCallApiWithKey(String(prop), args)
              .then((result) => {
                if (typeof runnerState.onSuccess === 'function') {
                  runnerState.onSuccess(result, runnerState.userObject);
                }
              })
              .catch((err) => {
                if (typeof runnerState.onFailure === 'function') {
                  runnerState.onFailure(err, runnerState.userObject);
                } else {
                  console.error('[File_ID PWA]', err);
                }
              });
          };
        }
      }
    );
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch((err) => {
        console.warn('Service worker registration failed:', err);
      });
    }
  }

  window.addEventListener('beforeinstallprompt', (ev) => {
    ev.preventDefault();
    deferredInstallPrompt = ev;
    renderInstallBanner();
    if (typeof window.render === 'function' && typeof state !== 'undefined' && state && typeof page !== 'undefined' && page === 'settings') {
      window.render();
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    const banner = document.getElementById('pwaInstallBanner');
    if (banner) banner.remove();
  });

  function renderInstallBanner() {
    if (isStandalone()) return;
    if (localStorage.getItem(INSTALL_DISMISSED_KEY) === '1') return;
    if (!deferredInstallPrompt && !isIOS()) return;

    let banner = document.getElementById('pwaInstallBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'pwaInstallBanner';
      banner.className = 'pwa-install-banner';
      const main = document.querySelector('main');
      if (!main) return;
      main.prepend(banner);
    }

    if (deferredInstallPrompt) {
      banner.innerHTML = `
        <span>Pasang <strong>File_ID</strong> di layar utama HP Anda untuk akses cepat.</span>
        <div class="pwa-install-actions">
          <button type="button" id="pwaBannerInstallBtn">Install</button>
          <button type="button" class="secondary" id="pwaBannerDismissBtn">Nanti</button>
        </div>
      `;
      banner.querySelector('#pwaBannerInstallBtn').onclick = () => window.installFileIdPWA();
    } else if (isIOS()) {
      banner.innerHTML = `
        <span>Untuk pasang di iPhone/iPad: ketuk tombol <strong>Bagikan (Share)</strong> lalu pilih <strong>Tambahkan ke Layar Utama</strong>.</span>
        <div class="pwa-install-actions">
          <button type="button" class="secondary" id="pwaBannerDismissBtn">Tutup</button>
        </div>
      `;
    }

    const dismissBtn = banner.querySelector('#pwaBannerDismissBtn');
    if (dismissBtn) {
      dismissBtn.onclick = () => {
        localStorage.setItem(INSTALL_DISMISSED_KEY, '1');
        banner.remove();
      };
    }
  }

  window.installFileIdPWA = async function () {
    if (!deferredInstallPrompt) return false;
    deferredInstallPrompt.prompt();
    const choice = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    if (choice && choice.outcome === 'accepted') {
      const banner = document.getElementById('pwaInstallBanner');
      if (banner) banner.remove();
    }
    return true;
  };

  window.fileIdSignOut = function () {
    clearAuth();
    booted = false;
    showAuthOverlay('Aplikasi dikunci. Masukkan Kunci Akses Pribadi untuk membuka kembali.', false);
  };

  window.fileIdOpenConfig = function () {
    showAuthOverlay('', true);
  };

  window.fileIdResetLocalConfig = function () {
    clearLocalConfig();
    clearAuth();
    booted = false;
    showAuthOverlay('Pengaturan lokal dihapus.', !isConfigured());
  };

  window.getFileIdPwaInfo = function () {
    const auth = readAuth();
    const cfg = getConfig();
    return {
      email: auth?.email || '',
      hasKey: Boolean(auth?.accessKey),
      standalone: isStandalone(),
      canInstallPrompt: Boolean(deferredInstallPrompt),
      isIOS: isIOS(),
      gasUrl: cfg.GAS_WEBAPP_URL,
      hasLocalOverride: Boolean(readSavedConfig().GAS_WEBAPP_URL)
    };
  };

  window.bootFileIdPWA = function (startFn) {
    onReadyCallback = startFn;
    registerServiceWorker();
    renderInstallBanner();

    if (!isConfigured()) {
      showAuthOverlay('', true);
      return;
    }

    if (!isAuthValid()) {
      clearAuth();
      showAuthOverlay('', false);
      return;
    }

    hideOverlay();
    booted = true;
    startFn();
  };

  window.google = window.google || {};
  window.google.script = window.google.script || {};
  window.google.script.run = createRunner({});
})();
