import React, { useEffect, useState } from 'react';
import {
  Search,
  Cloud,
  CloudOff,
  RefreshCw,
  Menu,
  X,
} from 'lucide-react';
import { isTauriRuntime } from '../services/backend';
import { DesktopWindowControls } from './DesktopWindowControls';
import type { AuthStatus } from '../types';

interface TopBarProps {
  auth: AuthStatus;
  online?: boolean;
  syncState: 'idle' | 'syncing' | 'synced' | 'error';
  lastSyncedLabel: string | null;
  needsReconnect: boolean;
  needsPermission: boolean;
  pendingSync: boolean;
  pendingSyncCount?: number;
  onSyncNow: () => void;
  onOpenSearch: () => void;
  onOpenSettings: (tab?: 'preferences' | 'account') => void;
  mobileMenuOpen?: boolean;
  onToggleMobileMenu?: () => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  auth,
  online = true,
  syncState,
  lastSyncedLabel,
  needsReconnect,
  needsPermission,
  pendingSync,
  pendingSyncCount = 0,
  onSyncNow,
  onOpenSearch,
  onOpenSettings,
  mobileMenuOpen = false,
  onToggleMobileMenu,
}) => {
  const isDesktop = isTauriRuntime();
  const dragRegion = isDesktop ? '' : undefined;
  const [avatarFailed, setAvatarFailed] = useState(false);

  useEffect(() => {
    setAvatarFailed(false);
  }, [auth.google.avatarUrl]);

  const initials =
    auth.google.name
      ?.trim()
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .slice(0, 2)
      .join('')
      .toUpperCase() || 'G';

  const dotClass = !auth.google.connected
    ? ''
    : !online
      ? 'offline'
      : syncState === 'syncing'
        ? 'syncing'
        : syncState === 'error'
          ? 'error'
          : 'online';

  const countSuffix = pendingSyncCount > 0 ? ` (${pendingSyncCount})` : '';
  const driveLabel = !online
    ? `Offline${countSuffix}`
    : needsReconnect ? 'Riconnetti Drive'
      : needsPermission ? 'Autorizza Drive'
        : pendingSync ? `Sync in attesa${countSuffix}`
          : syncState === 'error' ? 'Riprova Drive'
            : 'Drive';
  const driveTitle = !auth.google.connected
    ? 'Accedi a Google Drive'
    : !online
      ? pendingSyncCount > 0
        ? `Offline · ${pendingSyncCount} ${pendingSyncCount === 1 ? 'modifica salvata' : 'modifiche salvate'} sul dispositivo in attesa di rete`
        : 'Offline · modalità locale attiva'
      : syncState === 'syncing'
        ? 'Sincronizzazione su Google Drive...'
        : pendingSync
          ? `Salvato su questo dispositivo · ${pendingSyncCount > 0 ? `${pendingSyncCount} in coda` : 'sincronizzazione in attesa'}`
          : syncState === 'error'
            ? driveLabel
            : lastSyncedLabel
              ? `Google Drive sincronizzato (${lastSyncedLabel}) — tocca per sincronizzare ora`
              : 'Sincronizza ora su Google Drive';

  return (
    <header
      className={isDesktop ? 'top-bar desktop-window-top-bar' : 'top-bar'}
      data-tauri-drag-region={dragRegion}
    >
      <div className="brand" data-tauri-drag-region={dragRegion}>
        {onToggleMobileMenu && (
          <button
            type="button"
            className="mobile-menu-btn"
            onClick={onToggleMobileMenu}
            aria-label={mobileMenuOpen ? 'Chiudi menu sezioni' : 'Apri menu sezioni'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        )}
        <div className="brand-mark brand-mark-img">
          <img src="./icon-192.png?v=6" alt="myLife" />
        </div>
        <span className="brand-name">myLife</span>
      </div>

      <div className="cmd-trigger-shell">
        {onToggleMobileMenu && (
          <button
            type="button"
            className="mobile-inline-menu-btn"
            onClick={onToggleMobileMenu}
            aria-label={mobileMenuOpen ? 'Chiudi menu' : 'Apri menu'}
            aria-expanded={mobileMenuOpen}
          >
            {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        )}
        <button className="cmd-trigger" onClick={onOpenSearch} type="button">
          <Search size={14} className="cmd-search-icon" style={{ flexShrink: 0 }} />
          <img
            src="./icon-192.png?v=6"
            alt="myLife"
            className="mobile-search-logo"
          />
          <span>Cerca note, date o riunioni...</span>
          <span className="kbd-chip">Ctrl+K</span>
        </button>
      </div>

      {/* Desktop actions (Settings moved into Sidebar) */}
      <div className="top-actions desktop-top-actions" data-tauri-drag-region={dragRegion}>
        {auth.google.connected ? (
          <button
            className={`pill-btn top-sync-btn ${syncState === 'error' || !online ? 'tonal' : ''}`}
            onClick={onSyncNow}
            disabled={syncState === 'syncing' || !online}
            title={driveTitle}
            type="button"
          >
            <span className={`status-dot ${dotClass}`} />
            {!online ? (
              <>
                <CloudOff size={13} />
                <span className="sync-label">{driveLabel}</span>
              </>
            ) : syncState === 'syncing' ? (
              <>
                <RefreshCw size={12} className="spin" />
                <span className="sync-label">Sincronizzazione...</span>
              </>
            ) : (
              <>
                <Cloud size={13} />
                <span className="sync-label">{driveLabel}</span>
              </>
            )}
          </button>
        ) : (
          <button
            className="pill-btn tonal top-sync-btn"
            onClick={() => onOpenSettings('account')}
            type="button"
          >
            <Cloud size={13} />
            <span className="sync-label">Accedi Google Drive</span>
          </button>
        )}

        <button
          className="avatar-btn"
          onClick={() => onOpenSettings('account')}
          title="Account, Google Drive e Calendari OAuth"
          aria-label="Account, Google Drive e Calendari OAuth"
          type="button"
        >
          {auth.google.avatarUrl && !avatarFailed ? (
            <img
              src={auth.google.avatarUrl}
              alt={auth.google.name || 'Account'}
              onError={() => setAvatarFailed(true)}
            />
          ) : auth.google.connected ? (
            initials
          ) : (
            <Cloud size={14} />
          )}
        </button>
        {isDesktop && <DesktopWindowControls />}
      </div>

      {/* Mobile right action: Google Drive cloud icon with sync status dot & offline/pending badge */}
      <button
        type="button"
        className="settings-icon-btn mobile-drive-btn"
        disabled={auth.google.connected && (syncState === 'syncing' || !online)}
        onClick={() => (auth.google.connected ? onSyncNow() : onOpenSettings('account'))}
        aria-label={driveTitle}
        title={driveTitle}
      >
        {!online && auth.google.connected ? <CloudOff size={19} /> : <Cloud size={19} />}
        <span className={`mobile-drive-status-dot status-dot ${dotClass}`} />
        {auth.google.connected && pendingSyncCount > 0 && (
          <span className="mobile-drive-pending-badge" aria-hidden="true">
            {pendingSyncCount > 99 ? '99+' : pendingSyncCount}
          </span>
        )}
      </button>
    </header>
  );
};
