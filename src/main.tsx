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
    const hasFix = window.location.search.includes('fix=1');
    if (hasFix) {
      const st = document.createElement('style');
      st.textContent = `
        .workspace, .giornata-sheet, .editor-sheet, .giornata-feed-scroll, .editor-body-scroll {
          overflow-anchor: auto !important;
          overscroll-behavior: auto !important;
          overscroll-behavior-x: auto !important;
          overscroll-behavior-y: auto !important;
          -webkit-overflow-scrolling: auto !important;
        }
        .giornata-feed-scroll, .editor-body-scroll {
          overflow-x: auto !important;
        }
      `;
      document.head.appendChild(st);
    }
    const badge = document.createElement('div');
    badge.textContent = hasFix ? 'kbdebug v17+fix' : 'kbdebug v17';
    badge.style.cssText =
      'position:fixed;bottom:4px;right:8px;z-index:999999;background:rgba(0,0,0,0.8);color:#8f8;font:10px monospace;padding:2px 6px;border-radius:4px;pointer-events:none;';
    document.body.appendChild(badge);
  }
}
