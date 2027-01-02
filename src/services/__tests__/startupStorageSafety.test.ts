import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ write: vi.fn(), read: vi.fn(async () => ({})) }));
vi.mock('../webNoteStore', () => ({ createWebNoteStore: () => store }));

describe('Startup with blocked localStorage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
    store.write.mockClear();
  });

  it('loads settings defaults and rejects archive access when storage is denied', async () => {
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new DOMException('Blocked storage', 'SecurityError'); },
    });
    const { backend } = await import('../backend');
    expect(backend.getUiSettings()).toMatchObject({
      theme: 'light', sectionSortMode: 'manual', sidebarWidth: 196, notesColWidth: 266,
    });
    await expect(backend.getAuthStatus()).rejects.toThrow('memoria locale');
    await expect(backend.listAllNotes()).rejects.toThrow('memoria locale');
    expect(store.write).not.toHaveBeenCalled();
  });

  it('renders the login screen and an actionable error instead of crashing on startup', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('localStorage', {
      getItem: () => { throw new DOMException('Blocked storage', 'SecurityError'); },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, configured: true }), { status: 200 })));
    const backendModule = await import('../backend');
    vi.spyOn(backendModule, 'preloadGoogleIdentityServices').mockImplementation(() => {});
    const { App } = await import('../../App');
    const node = document.createElement('div');
    document.body.appendChild(node);
    const root = createRoot(node);
    try {
      await act(async () => { root.render(createElement(App)); });
      expect(node.textContent).toContain('Accedi per iniziare la tua giornata');
      expect(node.querySelector('[role="alert"]')?.textContent).toContain('memoria locale');
      const offlineButton = [...node.querySelectorAll('button')].find((button) =>
        button.textContent?.includes('Continua in modalità locale'))!;
      await act(async () => { offlineButton.click(); });
      expect(node.querySelector('[role="alert"]')?.textContent).toContain('memoria locale');
      expect(store.write).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      node.remove();
    }
  }, 20000);

  it('never initializes an empty archive when the legacy data cannot be read', async () => {
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => {
        if (key.endsWith('notes_v1')) throw new DOMException('Blocked archive', 'SecurityError');
        return null;
      },
    });
    const { backend } = await import('../backend');
    await expect(backend.listAllNotes()).rejects.toThrow('archivio locale');
    expect(store.write).not.toHaveBeenCalled();
  });

  it('requires reload if account storage becomes available after blocked startup', async () => {
    let blocked = true;
    vi.stubGlobal('localStorage', {
      getItem: () => {
        if (blocked) throw new DOMException('Blocked storage', 'SecurityError');
        return null;
      },
    });
    const { assertWebAccountContext, hasWebAccountContextChanged } = await import('../webOAuth');
    expect(() => assertWebAccountContext()).toThrow('memoria locale');
    blocked = false;
    expect(hasWebAccountContextChanged()).toBe(true);
    expect(() => assertWebAccountContext()).toThrow('Ricarica myLife');
  });
});
