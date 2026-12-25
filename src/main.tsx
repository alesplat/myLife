import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { handleOAuthPopupCallbackIfPresent } from './services/webOAuth';
import { isTauriRuntime } from './services/backend';
import './styles/m3-expressive.css';

const CHUNK_RELOAD_KEY = 'mylife_chunk_reload_at';

function isChunkLoadFailure(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  return (
    /Failed to fetch dynamically imported module/i.test(msg) ||
    /Importing a module script failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /ChunkLoadError/i.test(msg)
  );
}

function trySafeReloadForChunkError(): boolean {
  try {
    const now = Date.now();
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    if (now - last < 30_000) return false;
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

// Recover cleanly when a lazy chunk URL becomes stale right after a new deploy
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  trySafeReloadForChunkError();
});

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    if (isChunkLoadFailure(error)) {
      trySafeReloadForChunkError();
    }
  }

  render() {
    if (!this.state.error) return this.props.children;
    const staleChunk = isChunkLoadFailure(this.state.error);
    return (
      <div className="cloud-gate-screen">
        <div className="cloud-gate-card" role="alert">
          <h2 style={{ margin: '0 0 8px', fontSize: '1.1rem' }}>
            {staleChunk
              ? 'Aggiornamento disponibile'
              : 'Si è verificato un errore imprevisto'}
          </h2>
          <p style={{ margin: '0 0 18px', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
            {staleChunk
              ? "L'app è stata aggiornata mentre questa scheda era aperta. Ricarica la pagina per continuare senza perdere i dati."
              : 'Ricarica la pagina per ripristinare correttamente l’interfaccia.'}
          </p>
          <button
            type="button"
            className="pill-btn primary"
            onClick={() => window.location.reload()}
          >
            Ricarica pagina
          </button>
        </div>
      </div>
    );
  }
}

// If this window was opened as an OAuth popup redirect, hand token back to opener and close.
const isPopupCallback = handleOAuthPopupCallbackIfPresent();

if (!isPopupCallback) {
  // Register PWA Service Worker when running in browser/Edge/Chrome and keep it fresh
  if (!isTauriRuntime() && 'serviceWorker' in navigator) {
    const bootedAt = Date.now();
    const SW_UPDATE_RELOAD_KEY = 'mylife_sw_update_reload_at';
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data?.type !== 'MYLIFE_APP_UPDATED') return;
      // Only auto-refresh right after opening the app when user is not editing or in a dialog
      if (Date.now() - bootedAt > 15_000) return;
      const active = document.activeElement as HTMLElement | null;
      if (
        active &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('.modal-overlay, dialog[open]')) return;
      try {
        const now = Date.now();
        const last = Number(sessionStorage.getItem(SW_UPDATE_RELOAD_KEY) || '0');
        if (now - last < 20_000) return;
        sessionStorage.setItem(SW_UPDATE_RELOAD_KEY, String(now));
        window.location.reload();
      } catch {
        // ignore storage errors
      }
    });

    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('./sw.js', { updateViaCache: 'none' })
        .then((reg) => {
          reg.update().catch(() => {});
          window.addEventListener('focus', () => {
            reg.update().catch(() => {});
          });
        })
        .catch(() => {});
    });
  }

  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </React.StrictMode>
  );

  if (typeof window !== 'undefined' && window.location.search.includes('kbdebug=1')) {
    const wrap = document.createElement('div');
    wrap.style.cssText =
      'position:fixed;top:54px;left:8px;right:8px;z-index:999999;display:flex;flex-direction:column;gap:4px;';
    const testInput = document.createElement('input');
    testInput.type = 'text';
    testInput.value = 'test uno due tre quattro cinque';
    testInput.style.cssText =
      'width:100%;box-sizing:border-box;font-size:16px;padding:6px 10px;border:2px solid #0a0;border-radius:8px;background:#fff;color:#000;-webkit-user-select:text;user-select:text;';
    const pre = document.createElement('pre');
    pre.style.cssText =
      'max-height:130px;overflow:auto;background:rgba(0,0,0,0.88);color:#8f8;font:10px/1.25 monospace;padding:6px;border-radius:8px;pointer-events:none;white-space:pre-wrap;margin:0;';
    wrap.appendChild(testInput);
    wrap.appendChild(pre);
    document.body.appendChild(wrap);
    const lines: string[] = ['kbdebug v15 ready'];
    let lastT = performance.now();
    const push = (m: string) => {
      const now = performance.now();
      const dt = Math.round(now - lastT);
      lastT = now;
      lines.unshift(`+${dt}ms ${m}`);
      if (lines.length > 12) lines.pop();
      pre.textContent = lines.join('\n');
    };
    const tag = (t: EventTarget | null) =>
      t instanceof HTMLElement ? `${t.tagName.toLowerCase()}.${(t.className || '').toString().slice(0, 14)}` : '?';
    window.addEventListener('keydown', (e) => push(`CAP kd ${e.key} rep=${e.repeat} tgt=${tag(e.target)}`), true);
    window.addEventListener('keydown', (e) => push(`BUB kd ${e.key} def=${e.defaultPrevented}`), false);
    window.addEventListener('beforeinput', (e) => push(`CAP bi ${(e as InputEvent).inputType} def=${e.defaultPrevented}`), true);
    window.addEventListener('beforeinput', (e) => push(`BUB bi ${(e as InputEvent).inputType} def=${e.defaultPrevented}`), false);
    window.addEventListener('input', (e) => push(`in ${(e as InputEvent).inputType}`), true);
    window.addEventListener('keyup', (e) => push(`ku ${e.key}`), true);
    window.addEventListener('blur', (e) => push(`blur ${tag(e.target)}`), true);
    window.addEventListener('focus', (e) => push(`focus ${tag(e.target)}`), true);
    document.addEventListener('selectionchange', () => push(`selchg`));
    window.addEventListener('scroll', (e) => push(`scr ${tag(e.target)}`), { capture: true, passive: true });
    window.visualViewport?.addEventListener('resize', () => push(`vv:res h=${Math.round(window.visualViewport!.height)}`));
    window.visualViewport?.addEventListener('scroll', () => push(`vv:scr top=${Math.round(window.visualViewport!.offsetTop)}`));
  }
}
