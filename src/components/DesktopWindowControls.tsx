import { useEffect, useMemo, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Copy, Minus, Square, X } from 'lucide-react';

function reportWindowError(error: unknown): void {
  console.error('Comando finestra myLife non riuscito:', error);
}

export function DesktopWindowControls() {
  const appWindow = useMemo(() => getCurrentWindow(), []);
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;

    const refresh = async () => {
      const current = await appWindow.isMaximized();
      if (!disposed) setMaximized(current);
    };

    appWindow.onResized(() => {
      void refresh().catch(reportWindowError);
    }).then((stop) => {
      if (disposed) stop();
      else unlisten = stop;
    }).catch(reportWindowError);
    void refresh().catch(reportWindowError);

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [appWindow]);

  const maximizeLabel = maximized ? 'Ripristina dimensioni' : 'Massimizza';
  const MaximizeIcon = maximized ? Copy : Square;

  return (
    <div className="window-controls" role="group" aria-label="Controlli finestra">
      <button
        type="button"
        title="Riduci a icona"
        aria-label="Riduci a icona"
        onClick={() => void appWindow.minimize().catch(reportWindowError)}
      >
        <Minus size={16} aria-hidden="true" />
      </button>
      <button
        type="button"
        title={maximizeLabel}
        aria-label={maximizeLabel}
        onClick={() => void appWindow.toggleMaximize().catch(reportWindowError)}
      >
        <MaximizeIcon size={14} aria-hidden="true" />
      </button>
      <button
        type="button"
        className="window-close-button"
        title="Chiudi myLife"
        aria-label="Chiudi myLife"
        onClick={() => void appWindow.close().catch(reportWindowError)}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

export function DesktopWindowTitleBar() {
  return (
    <header className="desktop-window-title-bar" data-tauri-drag-region>
      <span className="desktop-window-title">
        <img src="./icon-192.png?v=6" alt="" />
        myLife
      </span>
      <DesktopWindowControls />
    </header>
  );
}
