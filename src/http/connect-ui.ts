import type { PcmConfig, ToolProfile } from '../config.js';
import { AGENT_CAPABILITY_SUMMARY } from '../mcp/scopes.js';
import { getToolsForProfile } from '../mcp/tools.js';
import { escapeHtml, resolvePublicOrigin } from './utils.js';

export const CONNECT_PORTAL_JS = String.raw`(function () {
  var configEl = document.getElementById('portalConfig');
  if (!configEl) return;

  var PROFILE_URLS = {
    core: configEl.getAttribute('data-core-url') || '',
    standard: configEl.getAttribute('data-standard-url') || '',
    full: configEl.getAttribute('data-full-url') || '',
  };
  var PROFILE_SUMMARIES = {
    core: 'Health, context bundle, project list, task list/create/update, memory create/search.',
    standard: 'Core plus pcm_edit, project create/merge/batch update, and memory update/archive/forget.',
    full: 'All PCM tools including decisions, artifacts, receipts, routes, capabilities, knowledge nav, and snapshot export.',
  };

  var currentProfile = configEl.getAttribute('data-default-profile') || 'full';
  var currentSnippetClient = 'cursor';
  var lastGeneratedKey = null;
  var csrfToken = null;
  var signedIn = false;
  var toastTimer = null;

  function $(id) {
    return document.getElementById(id);
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function showToast(message, isError) {
    var el = $('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.toggle('toast-error', Boolean(isError));
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.classList.remove('show');
    }, 2400);
  }

  /* ── Theme Switcher (System / Light / Dark) ───────────────────────── */
  var THEME_KEY = 'zodi0_theme';
  var THEME_ORDER = ['system', 'light', 'dark'];
  var THEME_LABELS = { system: 'Theme: System', light: 'Theme: Light', dark: 'Theme: Dark' };

  function readStoredTheme() {
    try {
      var val = localStorage.getItem(THEME_KEY);
      if (val === 'light' || val === 'dark' || val === 'system') return val;
    } catch (_err) {
      // ignore storage errors
    }
    return 'system';
  }

  function applyTheme(mode, announce) {
    var next = mode === 'light' || mode === 'dark' ? mode : 'system';
    if (next === 'system') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', next);
    }
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch (_err) {
      // ignore storage errors
    }
    var btn = $('themeToggleBtn');
    if (btn) {
      btn.setAttribute('data-theme-mode', next);
      btn.setAttribute('aria-label', THEME_LABELS[next]);
      btn.setAttribute('title', THEME_LABELS[next]);
      var icons = btn.querySelectorAll('[data-theme-icon]');
      for (var i = 0; i < icons.length; i++) {
        icons[i].classList.toggle('hidden', icons[i].getAttribute('data-theme-icon') !== next);
      }
    }
    if (announce) showToast(THEME_LABELS[next]);
  }

  var themeBtn = $('themeToggleBtn');
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      var cur = readStoredTheme();
      var idx = THEME_ORDER.indexOf(cur);
      var next = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
      applyTheme(next, true);
    });
  }
  applyTheme(readStoredTheme(), false);

  /* ── Login Modal ──────────────────────────────────────────────────── */
  function ensureLoginInputsUsable() {
    var emailEl = $('loginEmail');
    var pwEl = $('loginPassword');
    var submitEl = $('loginSubmitBtn');
    if (emailEl) emailEl.disabled = false;
    if (pwEl) pwEl.disabled = false;
    if (submitEl) {
      submitEl.disabled = false;
      submitEl.textContent = 'Sign in';
    }
  }

  function openLoginModal() {
    ensureLoginInputsUsable();
    var errEl = $('loginErr');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
    var modal = $('loginModal');
    if (modal) modal.classList.remove('hidden');
    var emailEl = $('loginEmail');
    if (emailEl) {
      try {
        emailEl.focus();
      } catch (_err) {
        // Ignore focus errors on restricted mobile WebViews.
      }
    }
  }

  function closeLoginModal() {
    var modal = $('loginModal');
    if (modal) modal.classList.add('hidden');
    ensureLoginInputsUsable();
  }

  /* ── Snippet Generator & Profile Selection ────────────────────────── */
  function renderClientSnippet() {
    var url = PROFILE_URLS[currentProfile] || PROFILE_URLS.full;
    var keyPlaceholder = lastGeneratedKey || 'pcm_live_YOUR_KEY';
    var curlEl = $('curlSnippet');
    var jsonEl = $('jsonSnippet');
    var curlText =
      'curl -X POST ' +
      url +
      ' -H "Authorization: Bearer ' +
      keyPlaceholder +
      '" -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -d \'{"jsonrpc":"2.0","id":1,"method":"tools/list"}\'';

    var jsonObj;
    if (currentSnippetClient === 'windsurf') {
      jsonObj = {
        mcpServers: {
          'zodi0-pcm': {
            serverUrl: url,
            headers: {
              Authorization: 'Bearer ' + keyPlaceholder,
            },
          },
        },
      };
    } else {
      jsonObj = {
        mcpServers: {
          'zodi0-pcm': {
            url: url,
            headers: {
              Authorization: 'Bearer ' + keyPlaceholder,
            },
          },
        },
      };
    }
    if (curlEl) curlEl.textContent = curlText;
    if (jsonEl) jsonEl.textContent = JSON.stringify(jsonObj, null, 2);

    var jsonBox = $('jsonSnippetBox');
    var curlBox = $('curlSnippetBox');
    var isCurl = currentSnippetClient === 'curl';
    if (jsonBox) jsonBox.classList.toggle('hidden', isCurl);
    if (curlBox) curlBox.classList.toggle('hidden', !isCurl);

    var tabs = document.querySelectorAll('[data-snippet-client]');
    for (var i = 0; i < tabs.length; i++) {
      var active = tabs[i].getAttribute('data-snippet-client') === currentSnippetClient;
      tabs[i].classList.toggle('active', active);
      tabs[i].setAttribute('aria-pressed', active ? 'true' : 'false');
    }
  }

  function setProfile(profile) {
    var normalized = profile === 'core' || profile === 'standard' || profile === 'full' ? profile : 'full';
    currentProfile = normalized;
    var url = PROFILE_URLS[normalized];
    var mcpUrlEl = $('mcpUrl');
    var claudeCmdEl = $('claudeCmd');
    var summaryEl = $('profileSummary');

    if (mcpUrlEl) mcpUrlEl.textContent = url;
    if (claudeCmdEl) claudeCmdEl.textContent = 'claude mcp add --transport http zodi0-pcm ' + url;
    if (summaryEl) summaryEl.textContent = PROFILE_SUMMARIES[normalized];
    renderClientSnippet();

    var pills = document.querySelectorAll('.pill[data-profile]');
    for (var i = 0; i < pills.length; i++) {
      var isActive = pills[i].getAttribute('data-profile') === normalized;
      pills[i].classList.toggle('active', isActive);
      pills[i].setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }

  var snippetTabs = document.querySelectorAll('[data-snippet-client]');
  for (var st = 0; st < snippetTabs.length; st++) {
    snippetTabs[st].addEventListener('click', function (ev) {
      currentSnippetClient = ev.currentTarget.getAttribute('data-snippet-client') || 'cursor';
      renderClientSnippet();
    });
  }

  /* ── Expand / Collapse All Accordions ─────────────────────────────── */
  var toggleAllBtn = $('toggleAllBtn');
  var accordionStack = $('accordionStack');

  function syncToggleAllState() {
    if (!toggleAllBtn || !accordionStack) return;
    var items = accordionStack.querySelectorAll(':scope > details.accordion');
    var allOpen = items.length > 0;
    for (var i = 0; i < items.length; i++) {
      if (!items[i].open) {
        allOpen = false;
        break;
      }
    }
    toggleAllBtn.setAttribute('aria-expanded', allOpen ? 'true' : 'false');
    toggleAllBtn.textContent = allOpen ? 'Collapse all' : 'Expand all';
  }

  if (toggleAllBtn && accordionStack) {
    toggleAllBtn.addEventListener('click', function () {
      var shouldOpen = toggleAllBtn.getAttribute('aria-expanded') !== 'true';
      var items = accordionStack.querySelectorAll(':scope > details.accordion');
      for (var i = 0; i < items.length; i++) {
        items[i].open = shouldOpen;
      }
      syncToggleAllState();
    });
    accordionStack.addEventListener(
      'toggle',
      function (ev) {
        if (ev.target && ev.target.matches && ev.target.matches('#accordionStack > details.accordion')) {
          syncToggleAllState();
        }
      },
      { capture: true }
    );
    syncToggleAllState();
  }

  /* ── Live Tool Explorer Filter ────────────────────────────────────── */
  var toolSearchEl = $('toolSearch');
  var toolFilterBtns = document.querySelectorAll('[data-tool-filter]');
  var activeToolProfile = 'all';

  function filterTools() {
    var q = toolSearchEl ? toolSearchEl.value.trim().toLowerCase() : '';
    var rows = document.querySelectorAll('#toolList .tool-row');
    var visible = 0;
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      var rowProfile = row.getAttribute('data-tool-profile') || 'full';
      var text = row.getAttribute('data-tool-search') || '';
      var matchProfile =
        activeToolProfile === 'all' ||
        (activeToolProfile === 'core' && rowProfile === 'core') ||
        (activeToolProfile === 'standard' && (rowProfile === 'core' || rowProfile === 'standard')) ||
        activeToolProfile === 'full';
      var matchQuery = !q || text.indexOf(q) !== -1;
      var show = matchProfile && matchQuery;
      row.classList.toggle('hidden', !show);
      if (show) visible++;
    }
    var emptyEl = $('toolEmpty');
    if (emptyEl) emptyEl.classList.toggle('hidden', visible > 0);
    var countEl = $('toolVisibleCount');
    if (countEl) countEl.textContent = visible + ' shown';
  }

  if (toolSearchEl) {
    toolSearchEl.addEventListener('input', filterTools);
  }
  for (var tf = 0; tf < toolFilterBtns.length; tf++) {
    toolFilterBtns[tf].addEventListener('click', function (ev) {
      activeToolProfile = ev.currentTarget.getAttribute('data-tool-filter') || 'all';
      for (var k = 0; k < toolFilterBtns.length; k++) {
        var isAct = toolFilterBtns[k].getAttribute('data-tool-filter') === activeToolProfile;
        toolFilterBtns[k].classList.toggle('active', isAct);
        toolFilterBtns[k].setAttribute('aria-pressed', isAct ? 'true' : 'false');
      }
      filterTools();
    });
  }

  /* ── Live Health & Storage Mini-Card ──────────────────────────────── */
  async function loadHealth() {
    var statusPill = $('statusPill');
    var statusText = $('statusText');
    var runtimeEl = $('healthRuntime');
    var schemaEl = $('healthSchema');
    var profileEl = $('healthProfile');
    try {
      var res = await fetch('/healthz', { method: 'GET', cache: 'no-store' });
      var data = await res.json();
      var ok = res.ok && data && data.status === 'ready';
      if (statusPill) statusPill.classList.toggle('is-warn', !ok);
      if (statusText) statusText.textContent = ok ? 'Ready' : 'Degraded';
      if (runtimeEl) {
        var rt = String(data.runtime || '');
        if (rt.indexOf('cloudflare') !== -1) {
          runtimeEl.textContent = 'Cloudflare DO SQLite';
        } else {
          runtimeEl.textContent = 'SQLite WAL';
        }
      }
      if (schemaEl) schemaEl.textContent = 'v' + (data.schema_version != null ? data.schema_version : '?');
      if (profileEl) profileEl.textContent = String(data.tool_profile || currentProfile);
    } catch (_err) {
      if (statusPill) statusPill.classList.add('is-warn');
      if (statusText) statusText.textContent = 'Offline';
      if (runtimeEl) runtimeEl.textContent = 'Unavailable';
    }
  }

  /* ── Clipboard & Copy Helpers ─────────────────────────────────────── */
  function fallbackCopyText(text) {
    var area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', 'readonly');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (_err) {
      ok = false;
    }
    document.body.removeChild(area);
    return ok;
  }

  async function copyText(text, btn) {
    var prev = btn ? btn.textContent : '';
    var copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      } else {
        copied = fallbackCopyText(text);
      }
    } catch (_err) {
      copied = fallbackCopyText(text);
    }
    if (btn) {
      btn.textContent = copied ? 'Copied' : 'Select & copy';
      btn.classList.toggle('copied', copied);
      setTimeout(function () {
        btn.textContent = prev;
        btn.classList.remove('copied');
      }, 1400);
    }
    showToast(copied ? 'Copied to clipboard' : 'Select text to copy', !copied);
  }

  /* ── Auth & Connected Sessions ────────────────────────────────────── */
  function setSessionCountBadge(text) {
    var badgeEl = $('sessionCountBadge');
    if (!badgeEl) return;
    if (text === null || text === undefined || text === '') {
      badgeEl.classList.add('hidden');
      badgeEl.textContent = '';
      return;
    }
    badgeEl.textContent = String(text);
    badgeEl.classList.remove('hidden');
  }

  function renderAuthState(isAuth) {
    signedIn = isAuth;
    var toggleBtn = $('authToggleBtn');
    var signedOutEl = $('apiKeySignedOut');
    var formEl = $('apiKeyForm');
    if (toggleBtn) toggleBtn.textContent = isAuth ? 'Sign out' : 'Sign in';
    if (signedOutEl) signedOutEl.classList.toggle('hidden', isAuth);
    if (formEl) formEl.classList.toggle('hidden', !isAuth);
    var downloadEl = $('downloadDataBtn');
    var downloadOutEl = $('downloadSignedOut');
    if (downloadEl) downloadEl.classList.toggle('hidden', !isAuth);
    if (downloadOutEl) downloadOutEl.classList.toggle('hidden', isAuth);
    if (!isAuth) setSessionCountBadge(null);
  }

  function renderSignedOutConnected(message) {
    var listEl = $('connectedList');
    if (!listEl) return;
    listEl.className = 'empty-state';
    listEl.innerHTML =
      esc(message || 'Sign in to inspect and revoke connected clients, API keys, and active MCP sessions.') +
      ' <button type="button" class="link-btn" data-open-login="true">Sign in</button>';
    bindOpenLoginTriggers(listEl);
  }

  function bindOpenLoginTriggers(root) {
    var scope = root || document;
    var triggers = scope.querySelectorAll('[data-open-login]');
    for (var i = 0; i < triggers.length; i++) {
      triggers[i].addEventListener('click', function () {
        openLoginModal();
      });
    }
  }

  async function loadSessions() {
    var listEl = $('connectedList');
    var errEl = $('connectedErr');
    if (errEl) {
      errEl.textContent = '';
      errEl.classList.add('hidden');
    }
    if (listEl) {
      listEl.className = 'empty-state';
      listEl.innerHTML = '<span class="spinner" aria-hidden="true"></span>Checking session…';
    }

    try {
      var meRes = await fetch('/api/admin/me', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });

      if (!meRes.ok) {
        csrfToken = null;
        renderAuthState(false);
        ensureLoginInputsUsable();
        if (meRes.status === 401) {
          renderSignedOutConnected(
            'Sign in to inspect and revoke connected clients, API keys, and active MCP sessions.'
          );
        } else {
          renderSignedOutConnected(
            'Could not verify session (HTTP ' + meRes.status + '). Sign in to manage connections.'
          );
        }
        return;
      }

      var me = await meRes.json();
      csrfToken = me.csrf_token || null;
      renderAuthState(true);

      var res = await fetch('/api/admin/sessions', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      });
      if (!res.ok) {
        if (res.status === 401) {
          csrfToken = null;
          renderAuthState(false);
          ensureLoginInputsUsable();
          renderSignedOutConnected('Session expired. Sign in again to view connected clients.');
          return;
        }
        if (listEl) {
          listEl.className = 'alert alert-error';
          listEl.textContent = 'Failed to load connected sessions (HTTP ' + res.status + ').';
        }
        return;
      }

      var data = await res.json();
      var items = [];
      var oauthClients = data.oauth_clients || [];
      var apiKeys = data.api_keys || [];
      var mcpSessions = data.mcp_sessions || [];

      for (var i = 0; i < oauthClients.length; i++) {
        var c = oauthClients[i];
        items.push({
          kind: 'oauth',
          id: c.id,
          title: c.client_name,
          badge: 'OAuth',
          detail:
            c.user_email +
            ' · ' +
            (c.scopes || []).join(' ') +
            (c.active_mcp_sessions ? ' · ' + c.active_mcp_sessions + ' session(s)' : ''),
        });
      }
      for (var j = 0; j < apiKeys.length; j++) {
        var k = apiKeys[j];
        items.push({
          kind: 'api_key',
          id: k.id,
          title: k.label,
          badge: k.is_bootstrap ? 'Env Key' : 'API Key',
          detail:
            k.key_prefix +
            '… · ' +
            (k.scopes || []).join(' ') +
            (k.last_used_at ? ' · used ' + k.last_used_at : ''),
        });
      }
      for (var m = 0; m < mcpSessions.length; m++) {
        var s = mcpSessions[m];
        items.push({
          kind: 'mcp_session',
          id: s.id,
          title: s.client_name,
          badge: s.tool_profile,
          detail: s.auth_method + ' · ' + s.request_count + ' req(s) · last seen ' + s.last_seen_at,
        });
      }

      setSessionCountBadge(items.length);

      if (!listEl) return;
      if (items.length === 0) {
        listEl.className = 'empty-state';
        listEl.textContent = 'No active connections yet.';
        return;
      }

      listEl.className = 'session-list';
      listEl.innerHTML = items
        .map(function (it) {
          return (
            '<div class="session-item">' +
            '<div class="session-meta">' +
            '<div class="session-title"><strong>' +
            esc(it.title) +
            '</strong><span class="badge">' +
            esc(it.badge) +
            '</span></div>' +
            '<small>' +
            esc(it.detail) +
            '</small></div>' +
            '<button type="button" class="revoke-btn" data-kind="' +
            esc(it.kind) +
            '" data-id="' +
            esc(it.id) +
            '">Revoke</button>' +
            '</div>'
          );
        })
        .join('');

      var revokeButtons = listEl.querySelectorAll('.revoke-btn');
      for (var r = 0; r < revokeButtons.length; r++) {
        revokeButtons[r].addEventListener('click', async function (ev) {
          var btn = ev.currentTarget;
          btn.disabled = true;
          try {
            var headers = {};
            if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
            var resp = await fetch(
              '/api/admin/sessions/' +
                encodeURIComponent(btn.getAttribute('data-kind')) +
                '/' +
                encodeURIComponent(btn.getAttribute('data-id')),
              {
                method: 'DELETE',
                credentials: 'same-origin',
                headers: headers,
              }
            );
            if (!resp.ok) {
              if (errEl) {
                errEl.textContent = 'Could not revoke session (HTTP ' + resp.status + ').';
                errEl.classList.remove('hidden');
              }
              showToast('Could not revoke connection', true);
              return;
            }
            showToast('Connection revoked');
            await loadSessions();
          } catch (_err) {
            if (errEl) {
              errEl.textContent = 'Network error while revoking session.';
              errEl.classList.remove('hidden');
            }
            showToast('Network error while revoking', true);
          } finally {
            btn.disabled = false;
          }
        });
      }
    } catch (_err) {
      csrfToken = null;
      renderAuthState(false);
      ensureLoginInputsUsable();
      renderSignedOutConnected('Network error checking session. Tap Sign in to continue.');
    }
  }

  var pills = document.querySelectorAll('.pill[data-profile]');
  for (var p = 0; p < pills.length; p++) {
    pills[p].addEventListener('click', function (ev) {
      setProfile(ev.currentTarget.getAttribute('data-profile'));
    });
  }

  var copyButtons = document.querySelectorAll('[data-copy]');
  for (var cb = 0; cb < copyButtons.length; cb++) {
    copyButtons[cb].addEventListener('click', function (ev) {
      var btn = ev.currentTarget;
      var target = $(btn.getAttribute('data-copy'));
      var text = target ? target.textContent || '' : '';
      void copyText(text, btn);
    });
  }

  bindOpenLoginTriggers(document);

  var authToggleBtn = $('authToggleBtn');
  if (authToggleBtn) {
    authToggleBtn.addEventListener('click', async function () {
      if (signedIn) {
        authToggleBtn.disabled = true;
        try {
          await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' });
          showToast('Signed out');
        } catch (_err) {
          // Proceed to reload session state.
        } finally {
          authToggleBtn.disabled = false;
        }
        await loadSessions();
        return;
      }
      openLoginModal();
    });
  }

  var loginCancel = $('loginCancel');
  if (loginCancel) {
    loginCancel.addEventListener('click', function () {
      closeLoginModal();
    });
  }

  var loginModal = $('loginModal');
  if (loginModal) {
    loginModal.addEventListener('click', function (ev) {
      if (ev.target === loginModal) closeLoginModal();
    });
  }

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'Escape') {
      var modal = $('loginModal');
      if (modal && !modal.classList.contains('hidden')) closeLoginModal();
    }
  });

  var loginForm = $('loginForm');
  if (loginForm) {
    loginForm.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var errEl = $('loginErr');
      var submitEl = $('loginSubmitBtn');
      var emailEl = $('loginEmail');
      var pwEl = $('loginPassword');
      var email = emailEl ? emailEl.value.trim() : '';
      var password = pwEl ? pwEl.value : '';

      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }
      if (submitEl) {
        submitEl.disabled = true;
        submitEl.textContent = 'Signing in…';
      }

      try {
        var res = await fetch('/api/admin/login', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: email, password: password }),
        });
        if (!res.ok) {
          if (pwEl) pwEl.value = '';
          if (errEl) {
            errEl.textContent =
              res.status === 401
                ? 'Invalid email or password.'
                : 'Sign-in failed (HTTP ' + res.status + '). Please try again.';
            errEl.classList.remove('hidden');
          }
          return;
        }
        if (pwEl) pwEl.value = '';
        closeLoginModal();
        showToast('Signed in');
        await loadSessions();
      } catch (_err) {
        if (errEl) {
          errEl.textContent = 'Network error while signing in. Please try again.';
          errEl.classList.remove('hidden');
        }
      } finally {
        ensureLoginInputsUsable();
      }
    });
  }

  var apiKeyForm = $('apiKeyForm');
  if (apiKeyForm) {
    apiKeyForm.addEventListener('submit', async function (ev) {
      ev.preventDefault();
      var errEl = $('apiKeyErr');
      var submitEl = apiKeyForm.querySelector('button[type="submit"]');
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }
      if (submitEl) submitEl.disabled = true;

      try {
        var headers = { 'Content-Type': 'application/json' };
        if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
        var res = await fetch('/api/admin/api-keys', {
          method: 'POST',
          credentials: 'same-origin',
          headers: headers,
          body: JSON.stringify({
            label: $('keyLabel').value,
            scopes: $('keyScope').value.split(' '),
          }),
        });
        if (!res.ok) {
          if (errEl) {
            errEl.textContent =
              res.status === 401 || res.status === 403
                ? 'Session expired or invalid CSRF token. Sign in again.'
                : 'Could not generate API key (HTTP ' + res.status + ').';
            errEl.classList.remove('hidden');
          }
          return;
        }
        var data = await res.json();
        lastGeneratedKey = data.raw_key || null;
        renderClientSnippet();

        var revealEl = $('apiKeyReveal');
        if (revealEl) {
          revealEl.classList.remove('hidden');
          revealEl.innerHTML =
            '<strong>Copy this key now (shown once)</strong><div class="reveal-row"><code id="revealedKey">' +
            esc(data.raw_key) +
            '</code><button type="button" class="copy-btn" data-copy-reveal="true">Copy</button></div>';
          var copyRev = revealEl.querySelector('[data-copy-reveal]');
          if (copyRev) {
            copyRev.addEventListener('click', function () {
              void copyText(data.raw_key || '', copyRev);
            });
          }
        }
        $('keyLabel').value = '';
        showToast('API key created & injected into snippets');
        await loadSessions();
      } catch (_err) {
        if (errEl) {
          errEl.textContent = 'Network error while creating API key.';
          errEl.classList.remove('hidden');
        }
      } finally {
        if (submitEl) submitEl.disabled = false;
      }
    });
  }

  var downloadBtn = $('downloadDataBtn');
  if (downloadBtn) {
    downloadBtn.addEventListener('click', async function () {
      var errEl = $('downloadErr');
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }
      downloadBtn.disabled = true;
      var prevText = downloadBtn.textContent;
      downloadBtn.textContent = 'Preparing export…';
      try {
        var headers = {};
        if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
        var res = await fetch('/api/admin/export', { method: 'POST', credentials: 'same-origin', headers: headers });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var match = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '');
        var link = document.createElement('a');
        link.href = URL.createObjectURL(await res.blob());
        link.download = match ? match[1] : 'pcm-snapshot.json';
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
        showToast('Snapshot download started');
      } catch (err) {
        if (errEl) {
          errEl.textContent = 'Download failed (' + err.message + '). Try signing in again.';
          errEl.classList.remove('hidden');
        }
        showToast('Download failed', true);
      } finally {
        downloadBtn.disabled = false;
        downloadBtn.textContent = prevText;
      }
    });
  }

  ensureLoginInputsUsable();
  setProfile(currentProfile);
  loadHealth();
  loadSessions();
})();
`;

export function renderConnectPortalHtml(config: PcmConfig): string {
  const origin = resolvePublicOrigin(config);
  const coreUrl = `${origin}/api/mcp?profile=core`;
  const standardUrl = `${origin}/api/mcp?profile=standard`;
  const fullUrl = `${origin}/api/mcp?profile=full`;
  const defaultProfile: ToolProfile = config.toolProfile;

  const filterOverrides = {
    extraTools: config.extraTools,
    disabledTools: config.disabledTools,
  };
  const coreTools = getToolsForProfile('core', filterOverrides);
  const standardTools = getToolsForProfile('standard', filterOverrides);
  const fullTools = getToolsForProfile('full', filterOverrides);

  const coreCount = coreTools.length;
  const standardCount = standardTools.length;
  const fullCount = fullTools.length;

  const coreSet = new Set(coreTools.map((t) => t.name));
  const standardSet = new Set(standardTools.map((t) => t.name));

  const toolRowsHtml = fullTools
    .map((tool) => {
      const effectiveTier: ToolProfile = coreSet.has(tool.name)
        ? 'core'
        : standardSet.has(tool.name)
          ? 'standard'
          : 'full';
      const accessLabel = tool.readOnlyHint ? 'Read' : 'Write';
      const accessClass = tool.readOnlyHint ? 'tag-read' : 'tag-write';
      const searchBlob = `${tool.name} ${tool.description} ${effectiveTier} ${accessLabel}`.toLowerCase();
      return `<div class="tool-row" data-tool-profile="${effectiveTier}" data-tool-search="${escapeHtml(searchBlob)}">
          <div class="tool-head">
            <code class="tool-name">${escapeHtml(tool.name)}</code>
            <div class="tool-tags">
              <span class="tag">${effectiveTier}</span>
              <span class="tag ${accessClass}">${accessLabel}</span>
            </div>
          </div>
          <p class="tool-desc">${escapeHtml(tool.description)}</p>
        </div>`;
    })
    .join('\n');

  const initialUrl =
    defaultProfile === 'core' ? coreUrl : defaultProfile === 'standard' ? standardUrl : fullUrl;
  const initialSummary =
    defaultProfile === 'core'
      ? 'Health, context bundle, project list, task list/create/update, memory create/search.'
      : defaultProfile === 'standard'
        ? 'Core plus project create/merge/batch update and memory update/archive/forget.'
        : 'All PCM tools including decisions, artifacts, receipts, routes, capabilities, knowledge nav, and snapshot export.';

  const initialJsonSnippet = JSON.stringify(
    {
      mcpServers: {
        'zodi0-pcm': {
          url: initialUrl,
          headers: {
            Authorization: 'Bearer pcm_live_YOUR_KEY',
          },
        },
      },
    },
    null,
    2
  );

  const overridesNoteParts: string[] = [];
  if (config.extraTools.length > 0) {
    overridesNoteParts.push(`+${config.extraTools.join(', ')}`);
  }
  if (config.disabledTools.length > 0) {
    overridesNoteParts.push(`-${config.disabledTools.join(', ')}`);
  }
  const overridesBanner =
    overridesNoteParts.length > 0
      ? `<p class="override-note">Overrides: <code>${escapeHtml(overridesNoteParts.join(' · '))}</code></p>`
      : '';

  const capsHtml = AGENT_CAPABILITY_SUMMARY.map(
    (item) =>
      `<li><span class="check" aria-hidden="true">&#10003;</span><span>${escapeHtml(item.text)}</span></li>`
  ).join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>MCP — Zodi0 PCM</title>
<style>
  :root{
    color-scheme:light dark;
    --bg:#fafafa;--surface:#ffffff;--subtle:#f4f4f5;--subtle-hover:#e4e4e7;
    --line:#e4e4e7;--line-strong:#d4d4d8;
    --text:#09090b;--text-secondary:#52525b;--muted:#71717a;
    --primary:#18181b;--primary-ink:#fafafa;--primary-hover:#27272a;
    --ok:#059669;--ok-bg:#ecfdf5;--ok-line:#a7f3d0;
    --warn:#b45309;--warn-bg:#fffbeb;--warn-line:#fde68a;
    --danger:#dc2626;--danger-bg:#fef2f2;--danger-line:#fecaca;
    --shadow:0 1px 2px rgba(9,9,11,.04),0 4px 16px rgba(9,9,11,.03);
    --modal-shadow:0 24px 64px rgba(9,9,11,.18);
    --overlay:rgba(9,9,11,.42);
    --radius:14px;--radius-sm:9px;
  }
  @media (prefers-color-scheme: dark){
    :root:not([data-theme="light"]){
      --bg:#09090b;--surface:#111113;--subtle:#18181b;--subtle-hover:#27272a;
      --line:#27272a;--line-strong:#3f3f46;
      --text:#fafafa;--text-secondary:#a1a1aa;--muted:#71717a;
      --primary:#fafafa;--primary-ink:#09090b;--primary-hover:#e4e4e7;
      --ok:#34d399;--ok-bg:rgba(16,185,129,.1);--ok-line:rgba(52,211,153,.28);
      --warn:#fbbf24;--warn-bg:rgba(245,158,11,.1);--warn-line:rgba(251,191,36,.3);
      --danger:#f87171;--danger-bg:rgba(239,68,68,.1);--danger-line:rgba(248,113,113,.28);
      --shadow:0 1px 2px rgba(0,0,0,.35);
      --modal-shadow:0 24px 64px rgba(0,0,0,.65);
      --overlay:rgba(0,0,0,.68);
    }
  }
  :root[data-theme="dark"]{
    color-scheme:dark;
    --bg:#09090b;--surface:#111113;--subtle:#18181b;--subtle-hover:#27272a;
    --line:#27272a;--line-strong:#3f3f46;
    --text:#fafafa;--text-secondary:#a1a1aa;--muted:#71717a;
    --primary:#fafafa;--primary-ink:#09090b;--primary-hover:#e4e4e7;
    --ok:#34d399;--ok-bg:rgba(16,185,129,.1);--ok-line:rgba(52,211,153,.28);
    --warn:#fbbf24;--warn-bg:rgba(245,158,11,.1);--warn-line:rgba(251,191,36,.3);
    --danger:#f87171;--danger-bg:rgba(239,68,68,.1);--danger-line:rgba(248,113,113,.28);
    --shadow:0 1px 2px rgba(0,0,0,.35);
    --modal-shadow:0 24px 64px rgba(0,0,0,.65);
    --overlay:rgba(0,0,0,.68);
  }
  :root[data-theme="light"]{
    color-scheme:light;
  }
  *{box-sizing:border-box}
  body{
    margin:0;min-height:100vh;background:var(--bg);color:var(--text);
    font:14.5px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Inter,Helvetica,Arial,sans-serif;
    -webkit-font-smoothing:antialiased;padding:24px 16px 76px;
  }
  .wrap{max-width:600px;margin:0 auto}

  /* Header */
  header{
    display:flex;align-items:center;justify-content:space-between;gap:12px;
    padding:4px 0 20px;border-bottom:1px solid var(--line);margin-bottom:16px;
  }
  .brand{display:flex;align-items:center;gap:10px;min-width:0}
  .mark{
    width:30px;height:30px;border-radius:8px;flex-shrink:0;
    background:var(--primary);color:var(--primary-ink);
    display:flex;align-items:center;justify-content:center;
    font-weight:700;font-size:13px;letter-spacing:-.04em;
  }
  .brand-text{display:flex;flex-direction:column;min-width:0}
  .brand-title{font-weight:650;font-size:15px;letter-spacing:-.015em;line-height:1.2}
  .brand-sub{font-size:12px;color:var(--muted);line-height:1.25;margin-top:2px}
  .header-actions{display:flex;align-items:center;gap:7px;flex-shrink:0}
  .status-pill{
    display:inline-flex;align-items:center;gap:6px;
    padding:5px 9px;border-radius:999px;font-size:11.5px;font-weight:500;
    color:var(--text-secondary);background:var(--surface);border:1px solid var(--line);
  }
  .status-dot{width:6px;height:6px;border-radius:50%;background:var(--ok)}
  .status-pill.is-warn .status-dot{background:var(--warn)}

  /* Health Strip */
  .health-strip{
    display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin-bottom:14px;
  }
  .health-cell{
    background:var(--surface);border:1px solid var(--line);border-radius:11px;
    padding:9px 12px;display:flex;flex-direction:column;gap:2px;min-width:0;
  }
  .health-label{font-size:11px;font-weight:500;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
  .health-value{
    font:600 12.5px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;
    color:var(--text);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  }

  /* Buttons */
  .icon-btn{
    width:32px;height:32px;padding:0;display:inline-flex;align-items:center;justify-content:center;
    background:var(--surface);color:var(--text-secondary);border:1px solid var(--line);
    border-radius:var(--radius-sm);cursor:pointer;transition:background .15s,border-color .15s,color .15s;
  }
  .icon-btn:hover{background:var(--subtle);border-color:var(--line-strong);color:var(--text)}
  .icon-btn svg{width:15px;height:15px}
  .btn-secondary{
    background:var(--surface);color:var(--text);border:1px solid var(--line);
    border-radius:var(--radius-sm);padding:7px 12px;font:500 13px/1 inherit;
    cursor:pointer;transition:background .15s,border-color .15s;
  }
  .btn-secondary:hover{background:var(--subtle);border-color:var(--line-strong)}
  .btn-secondary:disabled{opacity:.55;cursor:not-allowed}
  .btn-primary{
    width:100%;margin-top:14px;padding:10px 14px;border-radius:var(--radius-sm);
    border:none;background:var(--primary);color:var(--primary-ink);
    font:600 13.5px/1.2 inherit;cursor:pointer;transition:background .15s;
  }
  .btn-primary:hover{background:var(--primary-hover)}
  .btn-primary:disabled{opacity:.55;cursor:not-allowed}
  .link-btn{
    background:none;border:none;color:var(--text);font:inherit;font-weight:550;
    padding:0;cursor:pointer;text-decoration:underline;text-underline-offset:3px;
    text-decoration-color:var(--line-strong);
  }
  .link-btn:hover{text-decoration-color:var(--text)}
  .text-action{
    background:none;border:none;padding:2px 4px;font:500 12px/1 inherit;
    color:var(--muted);cursor:pointer;border-radius:6px;transition:color .15s,background .15s;
  }
  .text-action:hover{color:var(--text);background:var(--subtle)}

  /* Section Toolbar */
  .section-bar{
    display:flex;align-items:center;justify-content:space-between;gap:8px;
    margin:18px 2px 8px;
  }
  .section-label{
    font-size:11.5px;font-weight:600;color:var(--muted);
    text-transform:uppercase;letter-spacing:.05em;
  }

  /* Cards & Accordions */
  .panel{
    background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);
    padding:20px;margin-bottom:12px;box-shadow:var(--shadow);
  }
  .panel-header{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px}
  h2{margin:0;font-size:15px;font-weight:650;letter-spacing:-.015em}
  .lead{margin:0 0 16px;color:var(--text-secondary);font-size:13.5px}

  .accordion{
    background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);
    margin-bottom:12px;box-shadow:var(--shadow);overflow:hidden;
  }
  .accordion > summary{
    list-style:none;cursor:pointer;padding:15px 20px;
    display:flex;align-items:center;justify-content:space-between;gap:12px;
    user-select:none;border-bottom:1px solid transparent;
    transition:background .15s,border-color .22s ease;
  }
  .accordion > summary:hover{background:var(--subtle)}
  .accordion > summary::-webkit-details-marker{display:none}
  .summary-left{display:flex;flex-direction:column;gap:1px;min-width:0}
  .summary-title{font-size:14px;font-weight:600;letter-spacing:-.01em;color:var(--text)}
  .summary-desc{font-size:12.5px;color:var(--muted)}
  .chevron{width:16px;height:16px;color:var(--muted);flex-shrink:0}
  .accordion[open] > summary .chevron{transform:rotate(180deg)}
  .accordion[open] > summary{border-bottom-color:var(--line)}
  .accordion::details-content{
    interpolate-size:allow-keywords;
    overflow:clip;
    contain:layout;
    opacity:1;
  }
  .accordion:not([open])::details-content{
    block-size:0;
    opacity:0;
  }
  .accordion-body{
    padding:16px 20px 18px;
    opacity:1;transform:translateY(0);
  }
  .accordion:not([open]) > .accordion-body{
    opacity:0;transform:translateY(-4px);
  }
  @media (prefers-reduced-motion: no-preference){
    .chevron{transition:transform .26s cubic-bezier(.22,1,.36,1)}
    .accordion::details-content{
      transition:block-size .3s cubic-bezier(.22,1,.36,1),opacity .22s ease,content-visibility .3s,display .3s;
      transition-behavior:allow-discrete;
    }
    .accordion-body{
      transition:opacity .24s ease,transform .28s cubic-bezier(.22,1,.36,1);
    }
  }

  /* Segmented Control */
  .segmented{
    display:grid;grid-template-columns:repeat(3,1fr);gap:4px;
    background:var(--subtle);border:1px solid var(--line);
    border-radius:10px;padding:3px;margin-bottom:10px;
  }
  .pill{
    padding:7px 8px;border-radius:7px;border:1px solid transparent;
    background:transparent;color:var(--text-secondary);
    font:500 12.5px/1.2 inherit;cursor:pointer;text-align:center;
    transition:all .15s ease;white-space:nowrap;
  }
  .pill:hover{color:var(--text)}
  .pill.active{
    background:var(--surface);border-color:var(--line);color:var(--text);
    font-weight:600;box-shadow:0 1px 2px rgba(9,9,11,.06);
  }
  .profile-summary{margin:0 0 14px;color:var(--muted);font-size:12.5px;line-height:1.45}
  .override-note{
    margin:0 0 12px;padding:8px 10px;border-radius:8px;
    background:var(--subtle);border:1px solid var(--line);
    font-size:12px;color:var(--text-secondary);
  }
  .override-note code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--text)}

  /* Code / Copy boxes */
  .copy-box{
    display:flex;align-items:center;gap:10px;
    background:var(--subtle);border:1px solid var(--line);
    border-radius:10px;padding:9px 10px 9px 12px;
  }
  .copy-box-pre{align-items:flex-start}
  .copy-box-tight{margin-top:8px;margin-bottom:6px}
  .copy-box-top{margin-top:10px}
  .copy-box code{
    flex:1;min-width:0;
    font:500 12.5px/1.45 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;
    color:var(--text);overflow-x:auto;white-space:nowrap;
  }
  .copy-box pre{
    flex:1;min-width:0;margin:0;
    font:500 12px/1.5 ui-monospace,SFMono-Regular,Menlo,Monaco,Consolas,monospace;
    color:var(--text);overflow-x:auto;white-space:pre;
  }
  .copy-btn{
    flex-shrink:0;background:var(--surface);border:1px solid var(--line);
    color:var(--text-secondary);border-radius:7px;padding:5px 10px;
    font:500 12px/1 inherit;cursor:pointer;transition:all .15s ease;
  }
  .copy-btn:hover{border-color:var(--line-strong);color:var(--text)}
  .copy-btn.copied{color:var(--ok);border-color:var(--ok-line);background:var(--ok-bg)}

  /* Snippet Tabs */
  .snippet-tabs-wrap{margin-top:16px;padding-top:14px;border-top:1px solid var(--line)}
  .mini-tabs{
    display:inline-flex;gap:3px;padding:3px;border-radius:9px;
    background:var(--subtle);border:1px solid var(--line);
  }
  .mini-tab{
    border:1px solid transparent;background:transparent;color:var(--text-secondary);
    padding:4px 9px;border-radius:6px;font:500 11.5px/1.2 inherit;cursor:pointer;
    transition:all .15s ease;
  }
  .mini-tab:hover{color:var(--text)}
  .mini-tab.active{
    background:var(--surface);border-color:var(--line);color:var(--text);font-weight:600;
  }

  /* Tool Explorer */
  .tool-controls{
    display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;
    margin-bottom:10px;
  }
  .tool-search{
    flex:1;min-width:180px;padding:8px 11px;border-radius:var(--radius-sm);
    border:1px solid var(--line);background:var(--bg);color:var(--text);
    font:13px/1.3 inherit;outline:none;transition:border-color .15s,box-shadow .15s;
  }
  .tool-search:focus{border-color:var(--text-secondary);box-shadow:0 0 0 3px var(--subtle)}
  .tool-count{font-size:11.5px;color:var(--muted);white-space:nowrap}
  .tool-list{
    max-height:320px;overflow-y:auto;border:1px solid var(--line);
    border-radius:10px;background:var(--bg);padding:0 12px;
  }
  .tool-row{padding:10px 0;border-bottom:1px solid var(--line)}
  .tool-row:last-child{border-bottom:none}
  .tool-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
  .tool-name{font:600 12.5px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--text)}
  .tool-tags{display:flex;align-items:center;gap:4px;flex-shrink:0}
  .tag{
    font-size:10.5px;font-weight:500;padding:1.5px 6px;border-radius:999px;
    background:var(--subtle);color:var(--text-secondary);border:1px solid var(--line);
    text-transform:lowercase;
  }
  .tag-read{color:var(--ok);background:var(--ok-bg);border-color:var(--ok-line)}
  .tag-write{color:var(--text-secondary)}
  .tool-desc{margin:3px 0 0;font-size:12px;color:var(--muted);line-height:1.4}

  /* Expandable Guide Rows */
  .guide-list{display:flex;flex-direction:column}
  .guide-item{border-bottom:1px solid var(--line);padding:12px 0}
  .guide-item:first-child{padding-top:2px}
  .guide-item:last-child{border-bottom:none;padding-bottom:2px}
  .guide-item strong{display:block;font-size:13.5px;font-weight:600;margin-bottom:2px}
  .guide-item span{display:block;font-size:13px;color:var(--text-secondary)}
  .guide-item code{
    font:500 12px ui-monospace,SFMono-Regular,Menlo,monospace;
    background:var(--subtle);border:1px solid var(--line);
    border-radius:5px;padding:1px 5px;color:var(--text);
  }
  .guide-item .copy-box code{background:transparent;border:none;padding:0;font-size:12px}

  /* Forms */
  .field{margin-top:12px}
  .field label{display:block;font-size:12.5px;font-weight:500;color:var(--text-secondary);margin-bottom:5px}
  .field input,.field select{
    width:100%;padding:9px 11px;border-radius:var(--radius-sm);
    border:1px solid var(--line);background:var(--bg);color:var(--text);
    font:14px/1.4 inherit;outline:none;transition:border-color .15s,box-shadow .15s;
  }
  .field input:focus,.field select:focus{
    border-color:var(--text-secondary);
    box-shadow:0 0 0 3px var(--subtle);
  }

  /* Key reveal */
  .key-reveal{
    margin-top:12px;padding:12px;border-radius:var(--radius-sm);
    background:var(--ok-bg);border:1px solid var(--ok-line);
    color:var(--ok);font-size:12.5px;
  }
  .key-reveal strong{display:block;margin-bottom:6px;font-weight:600}
  .reveal-row{display:flex;align-items:center;gap:8px}
  .reveal-row code{
    flex:1;min-width:0;word-break:break-all;color:var(--text);
    font:500 12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;
  }

  /* Sessions */
  .session-list{margin-top:4px}
  .session-item{
    display:flex;align-items:center;justify-content:space-between;gap:12px;
    padding:12px 0;border-bottom:1px solid var(--line);
  }
  .session-item:last-child{border-bottom:none;padding-bottom:0}
  .session-meta{min-width:0}
  .session-title{display:flex;align-items:center;gap:7px;flex-wrap:wrap}
  .session-title strong{font-size:13.5px;font-weight:600}
  .session-meta small{display:block;margin-top:2px;font-size:12px;color:var(--muted);word-break:break-word}
  .badge{
    display:inline-flex;align-items:center;font-size:11px;font-weight:500;
    padding:2px 7px;border-radius:999px;line-height:1.3;
    background:var(--subtle);color:var(--text-secondary);border:1px solid var(--line);
  }
  .count-badge{
    display:inline-flex;align-items:center;justify-content:center;
    min-width:20px;height:20px;padding:0 6px;border-radius:999px;
    font-size:11px;font-weight:600;background:var(--subtle);
    color:var(--text-secondary);border:1px solid var(--line);
  }
  .revoke-btn{
    flex-shrink:0;background:transparent;color:var(--danger);
    border:1px solid var(--danger-line);border-radius:7px;
    padding:5px 10px;font:500 12px/1 inherit;cursor:pointer;
    transition:background .15s;
  }
  .revoke-btn:hover{background:var(--danger-bg)}
  .revoke-btn:disabled{opacity:.55;cursor:not-allowed}

  /* Capabilities */
  .caps{list-style:none;padding:0;margin:0}
  .caps li{display:flex;gap:10px;padding:7px 0;font-size:13px;color:var(--text-secondary)}
  .check{
    display:inline-flex;align-items:center;justify-content:center;
    width:17px;height:17px;flex-shrink:0;border-radius:50%;
    background:var(--subtle);border:1px solid var(--line);
    color:var(--text);font-size:10.5px;font-weight:700;margin-top:2px;
  }

  /* Misc */
  .empty-state{color:var(--muted);font-size:13px;margin-top:6px}
  .note{margin:0;color:var(--muted);font-size:12.5px;line-height:1.5}
  .note-spaced{margin-top:12px;padding-top:12px;border-top:1px solid var(--line)}
  .note code{font:500 12px ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--text)}
  .alert{margin-top:10px;padding:9px 11px;border-radius:var(--radius-sm);font-size:12.5px}
  .alert-error{color:var(--danger);background:var(--danger-bg);border:1px solid var(--danger-line)}
  .err{color:var(--danger);font-size:12.5px;margin-top:8px}
  .spinner{
    display:inline-block;width:12px;height:12px;margin-right:7px;
    border:1.8px solid var(--line-strong);border-top-color:var(--text);
    border-radius:50%;animation:pcmSpin .75s linear infinite;vertical-align:-2px;
  }
  @keyframes pcmSpin{to{transform:rotate(360deg)}}
  .hidden{display:none !important}

  footer{
    margin-top:24px;padding-top:16px;border-top:1px solid var(--line);
    display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;
    font-size:12px;color:var(--muted);
  }
  footer code{font:500 11.5px ui-monospace,SFMono-Regular,Menlo,monospace}

  /* Modal (animated with @starting-style) */
  .modal-bg{
    position:fixed;inset:0;z-index:100;background:var(--overlay);
    backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;
    opacity:1;
  }
  .modal{
    width:100%;max-width:380px;max-height:calc(100vh - 32px);overflow-y:auto;
    background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);
    padding:22px;box-shadow:var(--modal-shadow);
    opacity:1;transform:translateY(0) scale(1);
  }
  .modal-lead{margin:4px 0 8px;color:var(--text-secondary);font-size:13px}
  .modal-cancel{width:100%;margin-top:8px}
  @media (prefers-reduced-motion: no-preference){
    .modal-bg{
      transition:opacity .2s ease,display .2s;
      transition-behavior:allow-discrete;
    }
    .modal{
      transition:opacity .22s ease,transform .24s cubic-bezier(.22,1,.36,1);
    }
    .modal-bg:not(.hidden){
      @starting-style{opacity:0}
    }
    .modal-bg:not(.hidden) .modal{
      @starting-style{opacity:0;transform:translateY(8px) scale(.97)}
    }
  }

  /* Toast */
  .toast{
    position:fixed;left:50%;bottom:20px;z-index:200;
    transform:translate(-50%,12px);opacity:0;pointer-events:none;
    background:var(--primary);color:var(--primary-ink);
    padding:8px 14px;border-radius:999px;font:500 12.5px/1.2 inherit;
    box-shadow:0 8px 24px rgba(0,0,0,.2);white-space:nowrap;
  }
  .toast.toast-error{background:var(--danger);color:#fff}
  .toast.show{opacity:1;transform:translate(-50%,0)}
  @media (prefers-reduced-motion: no-preference){
    .toast{transition:opacity .2s ease,transform .24s cubic-bezier(.22,1,.36,1)}
  }

  @media (max-width:480px){
    body{padding:16px 12px 64px}
    .panel,.accordion-body{padding:16px}
    .accordion > summary{padding:14px 16px}
    .segmented,.health-strip{grid-template-columns:1fr}
    .status-pill{display:none}
  }
</style>
<script src="/connect.js" defer></script>
</head>
<body>
<div
  id="portalConfig"
  class="wrap"
  data-core-url="${escapeHtml(coreUrl)}"
  data-standard-url="${escapeHtml(standardUrl)}"
  data-full-url="${escapeHtml(fullUrl)}"
  data-default-profile="${escapeHtml(defaultProfile)}"
>
  <header>
    <div class="brand">
      <div class="mark" aria-hidden="true">Z0</div>
      <div class="brand-text">
        <span class="brand-title">Zodi0 PCM</span>
        <span class="brand-sub">Persistent Context MCP Server</span>
      </div>
    </div>
    <div class="header-actions">
      <span id="statusPill" class="status-pill"><span class="status-dot" aria-hidden="true"></span><span id="statusText">Ready</span></span>
      <button id="themeToggleBtn" class="icon-btn" type="button" data-theme-mode="system" aria-label="Theme: System" title="Theme: System">
        <svg data-theme-icon="system" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>
        <svg data-theme-icon="light" class="hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><line x1="12" y1="2" x2="12" y2="4"></line><line x1="12" y1="20" x2="12" y2="22"></line><line x1="4.93" y1="4.93" x2="6.34" y2="6.34"></line><line x1="17.66" y1="17.66" x2="19.07" y2="19.07"></line><line x1="2" y1="12" x2="4" y2="12"></line><line x1="20" y1="12" x2="22" y2="12"></line><line x1="4.93" y1="19.07" x2="6.34" y2="17.66"></line><line x1="17.66" y1="6.34" x2="19.07" y2="4.93"></line></svg>
        <svg data-theme-icon="dark" class="hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>
      </button>
      <button id="authToggleBtn" class="btn-secondary" type="button">Sign in</button>
    </div>
  </header>

  <div class="health-strip" aria-label="Server status">
    <div class="health-cell">
      <span class="health-label">Runtime</span>
      <span id="healthRuntime" class="health-value">Checking…</span>
    </div>
    <div class="health-cell">
      <span class="health-label">Schema</span>
      <span id="healthSchema" class="health-value">—</span>
    </div>
    <div class="health-cell">
      <span class="health-label">Default Profile</span>
      <span id="healthProfile" class="health-value">${escapeHtml(defaultProfile)}</span>
    </div>
  </div>

  <section class="panel">
    <h2>Connect your client</h2>
    <p class="lead">Select a tool profile, copy the endpoint URL, and sign in with OAuth 2.1 when prompted.</p>

    <div class="segmented" role="group" aria-label="Tool budget profile">
      <button type="button" class="pill ${defaultProfile === 'core' ? 'active' : ''}" data-profile="core" aria-pressed="${defaultProfile === 'core' ? 'true' : 'false'}">Core · ${coreCount} tools</button>
      <button type="button" class="pill ${defaultProfile === 'standard' ? 'active' : ''}" data-profile="standard" aria-pressed="${defaultProfile === 'standard' ? 'true' : 'false'}">Standard · ${standardCount} tools</button>
      <button type="button" class="pill ${defaultProfile === 'full' ? 'active' : ''}" data-profile="full" aria-pressed="${defaultProfile === 'full' ? 'true' : 'false'}">Full · ${fullCount} tools</button>
    </div>
    <p id="profileSummary" class="profile-summary">${escapeHtml(initialSummary)}</p>
    ${overridesBanner}

    <div class="copy-box">
      <code id="mcpUrl">${escapeHtml(initialUrl)}</code>
      <button class="copy-btn" type="button" data-copy="mcpUrl">Copy</button>
    </div>
  </section>

  <div class="section-bar">
    <span class="section-label">Explore</span>
    <button id="toggleAllBtn" class="text-action" type="button" aria-expanded="false">Expand all</button>
  </div>

  <div id="accordionStack">
    <details class="accordion">
      <summary>
        <span class="summary-left">
          <span class="summary-title">Client setup guides</span>
          <span class="summary-desc">Claude, ChatGPT, Grok, Gemini, Antigravity &amp; Claude Code</span>
        </span>
        <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
      </summary>
      <div class="accordion-body">
        <div class="guide-list">
          <div class="guide-item">
            <strong>Claude (claude.ai &amp; Claude Desktop)</strong>
            <span>Settings → Connectors → Add custom connector. Paste the URL above, then click Connect.</span>
          </div>
          <div class="guide-item">
            <strong>ChatGPT</strong>
            <span>Settings → Connectors → Create (Developer Mode enabled). Paste the URL, then authorize.</span>
          </div>
          <div class="guide-item">
            <strong>Grok</strong>
            <span>Add a custom MCP connector with the URL above, then sign in when asked.</span>
          </div>
          <div class="guide-item">
            <strong>Google Gemini &amp; Antigravity</strong>
            <span>Connect as a custom MCP server with the URL above, then authorize via OAuth.</span>
          </div>
          <div class="guide-item">
            <strong>Claude Code</strong>
            <div class="copy-box copy-box-tight">
              <code id="claudeCmd">claude mcp add --transport http zodi0-pcm ${escapeHtml(initialUrl)}</code>
              <button class="copy-btn" type="button" data-copy="claudeCmd">Copy</button>
            </div>
            <span>Run <code>/mcp</code> inside Claude Code to sign in.</span>
          </div>
          <div class="guide-item">
            <strong>Other OAuth 2.1 clients</strong>
            <span>Any MCP client supporting OAuth 2.1 + PKCE (<code>S256</code>) works with the same URL. Unrecognized callback hosts show a warning banner on the consent screen.</span>
          </div>
        </div>
      </div>
    </details>

    <details class="accordion">
      <summary>
        <span class="summary-left">
          <span class="summary-title">Tool explorer</span>
          <span class="summary-desc">Browse &amp; filter all ${fullCount} pcm_* tools by profile and access</span>
        </span>
        <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
      </summary>
      <div class="accordion-body">
        <div class="tool-controls">
          <input id="toolSearch" class="tool-search" type="search" placeholder="Filter tools by name or description…" aria-label="Filter tools" />
          <div class="mini-tabs" role="group" aria-label="Filter tools by profile">
            <button type="button" class="mini-tab active" data-tool-filter="all" aria-pressed="true">All</button>
            <button type="button" class="mini-tab" data-tool-filter="core" aria-pressed="false">Core</button>
            <button type="button" class="mini-tab" data-tool-filter="standard" aria-pressed="false">Std</button>
            <button type="button" class="mini-tab" data-tool-filter="full" aria-pressed="false">Full</button>
          </div>
          <span id="toolVisibleCount" class="tool-count">${fullCount} shown</span>
        </div>
        <div id="toolList" class="tool-list">
          ${toolRowsHtml}
        </div>
        <p id="toolEmpty" class="empty-state hidden">No tools match your filter.</p>
      </div>
    </details>

    <details class="accordion">
      <summary>
        <span class="summary-left">
          <span class="summary-title">Need a key instead?</span>
          <span class="summary-desc">Scoped API keys &amp; ready-to-paste JSON for Cursor, Windsurf &amp; VS Code</span>
        </span>
        <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
      </summary>
      <div class="accordion-body">
        <p class="note">Create a scoped Bearer API key (<code>pcm_live_...</code>). Keys are stored as SHA-256 hashes and shown once.</p>
        <div id="apiKeySignedOut" class="empty-state" style="margin-top:10px">Sign in to manage API keys. <button type="button" class="link-btn" data-open-login="true">Sign in</button></div>
        <form id="apiKeyForm" class="hidden">
          <div class="field">
            <label for="keyLabel">Key label</label>
            <input id="keyLabel" type="text" placeholder="e.g. Cursor laptop" required maxlength="128" />
          </div>
          <div class="field">
            <label for="keyScope">Scope</label>
            <select id="keyScope">
              <option value="pcm:read pcm:write">Read + Write (recommended)</option>
              <option value="pcm:read">Read only</option>
            </select>
          </div>
          <button class="btn-primary" type="submit">Generate API Key</button>
        </form>
        <div id="apiKeyErr" class="err hidden"></div>
        <div id="apiKeyReveal" class="key-reveal hidden"></div>

        <div class="snippet-tabs-wrap">
          <div class="mini-tabs" role="group" aria-label="Client config snippet format">
            <button type="button" class="mini-tab active" data-snippet-client="cursor" aria-pressed="true">Cursor / VS Code</button>
            <button type="button" class="mini-tab" data-snippet-client="windsurf" aria-pressed="false">Windsurf</button>
            <button type="button" class="mini-tab" data-snippet-client="curl" aria-pressed="false">cURL</button>
          </div>
          <div id="jsonSnippetBox" class="copy-box copy-box-pre copy-box-top">
            <pre id="jsonSnippet">${escapeHtml(initialJsonSnippet)}</pre>
            <button class="copy-btn" type="button" data-copy="jsonSnippet">Copy</button>
          </div>
          <div id="curlSnippetBox" class="copy-box copy-box-top hidden">
            <code id="curlSnippet">curl -X POST ${escapeHtml(initialUrl)} -H "Authorization: Bearer pcm_live_YOUR_KEY" -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'</code>
            <button class="copy-btn" type="button" data-copy="curlSnippet">Copy</button>
          </div>
        </div>
      </div>
    </details>

    <details class="accordion">
      <summary>
        <span class="summary-left">
          <span class="summary-title">Agent capabilities &amp; security</span>
          <span class="summary-desc">Permissions, durability, and tenant isolation guarantees</span>
        </span>
        <svg class="chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>
      </summary>
      <div class="accordion-body">
        <ul class="caps">${capsHtml}</ul>
        <p class="note note-spaced">State persists across conversations, model swaps, and serverless sleep/wake cycles using SQLite WAL with optimistic version locking and atomic operational receipts.</p>
      </div>
    </details>
  </div>

  <section class="panel" style="margin-top:12px">
    <div class="panel-header">
      <h2>Connected now</h2>
      <span id="sessionCountBadge" class="count-badge hidden">0</span>
    </div>
    <div id="connectedList" class="empty-state">Sign in to inspect and revoke connected clients, API keys, and active MCP sessions. <button type="button" class="link-btn" data-open-login="true">Sign in</button></div>
    <div id="connectedErr" class="err hidden"></div>
  </section>

  <section class="panel" style="margin-top:12px">
    <div class="panel-header">
      <h2>Your data</h2>
    </div>
    <p class="lead">Download your projects, tasks, memories, and other saved entries as one JSON file. Secrets are redacted.</p>
    <button id="downloadDataBtn" class="btn-secondary hidden" type="button" style="margin-top:12px">Download all data</button>
    <div id="downloadSignedOut" class="empty-state" style="margin-top:8px">Sign in to download a redacted snapshot. <button type="button" class="link-btn" data-open-login="true">Sign in</button></div>
    <div id="downloadErr" class="err hidden"></div>
  </section>

  <footer>
    <span>Zodi0 PCM · v4.0.0</span>
    <span><code>OAuth 2.1</code> · <code>PKCE S256</code> · <code>Streamable HTTP</code></span>
  </footer>
</div>

<div id="loginModal" class="modal-bg hidden" role="dialog" aria-modal="true" aria-labelledby="loginTitle">
  <form id="loginForm" class="modal" novalidate>
    <h2 id="loginTitle">Sign in to Zodi0 PCM</h2>
    <p class="modal-lead">Use your PCM admin credentials to manage API keys and connected sessions.</p>
    <div class="field"><label for="loginEmail">Email</label><input id="loginEmail" name="email" type="email" required autocomplete="username" autocapitalize="none" spellcheck="false" /></div>
    <div class="field"><label for="loginPassword">Password</label><input id="loginPassword" name="password" type="password" required autocomplete="current-password" /></div>
    <div id="loginErr" class="err hidden"></div>
    <button id="loginSubmitBtn" class="btn-primary" type="submit">Sign in</button>
    <button id="loginCancel" class="btn-secondary modal-cancel" type="button">Cancel</button>
  </form>
</div>

<div id="toast" class="toast" role="status" aria-live="polite"></div>
</body>
</html>`;
}
