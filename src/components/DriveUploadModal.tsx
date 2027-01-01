import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronRight,
  CloudUpload,
  ExternalLink,
  Folder,
  FolderPlus,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  backend,
  DriveSyncError,
  isAuthExpiredError,
  type GoogleDriveFolder,
  type GoogleDriveUploadResult,
} from '../services/backend';
import { ensurePdfExtension } from '../utils/documentiEngine';

interface DriveUploadModalProps {
  defaultFileName: string;
  googleConnected: boolean;
  onAuthorizeDrive: () => Promise<boolean>;
  onBuildPdfBytes: () => Promise<Uint8Array>;
  onClose: () => void;
  onUploaded?: (result: GoogleDriveUploadResult, folderPath: string) => void;
}

interface FolderCrumb {
  id: string;
  name: string;
}

export const DriveUploadModal: React.FC<DriveUploadModalProps> = ({
  defaultFileName,
  googleConnected,
  onAuthorizeDrive,
  onBuildPdfBytes,
  onClose,
  onUploaded,
}) => {
  const [fileName, setFileName] = useState<string>(() => ensurePdfExtension(defaultFileName));
  const [breadcrumbs, setBreadcrumbs] = useState<FolderCrumb[]>([
    { id: 'root', name: 'Il mio Drive' },
  ]);
  const [selectedFolder, setSelectedFolder] = useState<FolderCrumb>({
    id: 'root',
    name: 'Il mio Drive',
  });
  const [folders, setFolders] = useState<GoogleDriveFolder[]>([]);
  const [loadingFolders, setLoadingFolders] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [needsPermission, setNeedsPermission] = useState<boolean>(false);
  const [needsAuth, setNeedsAuth] = useState<boolean>(!googleConnected);
  const [authorizing, setAuthorizing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [creatingFolder, setCreatingFolder] = useState<boolean>(false);
  const [newFolderName, setNewFolderName] = useState<string>('');
  const [creatingFolderBusy, setCreatingFolderBusy] = useState<boolean>(false);

  const [uploading, setUploading] = useState<boolean>(false);
  const [uploadedResult, setUploadedResult] = useState<GoogleDriveUploadResult | null>(null);

  const requestSeqRef = useRef(0);
  const currentParent = breadcrumbs[breadcrumbs.length - 1];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !uploading) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, uploading]);

  const loadFolders = useCallback(
    async (parentId: string, queryText: string) => {
      if (!googleConnected) {
        setNeedsAuth(true);
        return;
      }
      const seq = ++requestSeqRef.current;
      setLoadingFolders(true);
      setError(null);
      setNeedsPermission(false);
      setNeedsAuth(false);
      try {
        const list = await backend.listGoogleDriveFolders(parentId, queryText);
        if (seq !== requestSeqRef.current) return;
        setFolders(list);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        if (err instanceof DriveSyncError && err.kind === 'permission') {
          setNeedsPermission(true);
        } else if (isAuthExpiredError(err)) {
          setNeedsAuth(true);
        } else {
          setError(
            err instanceof Error
              ? err.message
              : 'Impossibile caricare le cartelle di Google Drive.'
          );
        }
      } finally {
        if (seq === requestSeqRef.current) setLoadingFolders(false);
      }
    },
    [googleConnected]
  );

  useEffect(() => {
    if (!googleConnected) {
      setNeedsAuth(true);
      return;
    }
    const timer = window.setTimeout(
      () => {
        void loadFolders(currentParent.id, searchQuery);
      },
      searchQuery.trim() ? 260 : 0
    );
    return () => window.clearTimeout(timer);
  }, [googleConnected, currentParent.id, searchQuery, loadFolders]);

  const handleAuthorize = async () => {
    setAuthorizing(true);
    setError(null);
    try {
      const ok = await onAuthorizeDrive();
      if (ok) {
        setNeedsPermission(false);
        setNeedsAuth(false);
        await loadFolders(currentParent.id, searchQuery);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Autorizzazione Google Drive non riuscita.'
      );
    } finally {
      setAuthorizing(false);
    }
  };

  const handleOpenFolder = (folder: GoogleDriveFolder) => {
    const nextCrumb: FolderCrumb = { id: folder.id, name: folder.name };
    if (searchQuery.trim()) {
      setSearchQuery('');
      setBreadcrumbs([{ id: 'root', name: 'Il mio Drive' }, nextCrumb]);
    } else {
      setBreadcrumbs((prev) => [...prev, nextCrumb]);
    }
    setSelectedFolder(nextCrumb);
  };

  const handleJumpBreadcrumb = (index: number) => {
    const next = breadcrumbs.slice(0, index + 1);
    setBreadcrumbs(next);
    setSelectedFolder(next[next.length - 1]);
    setSearchQuery('');
  };

  const handleCreateFolder = async () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    setCreatingFolderBusy(true);
    setError(null);
    try {
      const created = await backend.createGoogleDriveFolder(trimmed, currentParent.id);
      setNewFolderName('');
      setCreatingFolder(false);
      setFolders((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name, 'it'))
      );
      setSelectedFolder({ id: created.id, name: created.name });
    } catch (err) {
      if (err instanceof DriveSyncError && err.kind === 'permission') {
        setNeedsPermission(true);
      } else {
        setError(
          err instanceof Error ? err.message : 'Impossibile creare la cartella su Google Drive.'
        );
      }
    } finally {
      setCreatingFolderBusy(false);
    }
  };

  const destinationPathLabel = (() => {
    const base = breadcrumbs.map((b) => b.name).join(' / ');
    if (selectedFolder.id === currentParent.id) return base;
    return `${base} / ${selectedFolder.name}`;
  })();

  const handleUpload = async () => {
    const finalName = ensurePdfExtension(fileName);
    setFileName(finalName);
    setUploading(true);
    setError(null);
    try {
      const pdfBytes = await onBuildPdfBytes();
      const result = await backend.uploadPdfToGoogleDrive(
        finalName,
        selectedFolder.id,
        pdfBytes
      );
      setUploadedResult(result);
      onUploaded?.(result, destinationPathLabel);
    } catch (err) {
      if (err instanceof DriveSyncError && err.kind === 'permission') {
        setNeedsPermission(true);
      } else if (isAuthExpiredError(err)) {
        setNeedsAuth(true);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'Caricamento su Google Drive non riuscito.'
        );
      }
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="modal-overlay" onClick={() => !uploading && onClose()}>
      <div
        className="modal-card documenti-drive-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Carica PDF su Google Drive"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="doc-modal-header">
          <div className="doc-modal-header-lead">
            <span className="settings-header-badge">
              <CloudUpload size={17} />
            </span>
            <div>
              <h2 className="modal-title" style={{ margin: 0 }}>
                Carica PDF su Google Drive
              </h2>
              <span className="settings-header-subtitle">
                Scegli il nome del file e la cartella di destinazione
              </span>
            </div>
          </div>
          <button
            type="button"
            className="icon-btn-sm"
            onClick={onClose}
            disabled={uploading}
            aria-label="Chiudi"
          >
            <X size={16} />
          </button>
        </div>

        {uploadedResult ? (
          <div className="doc-drive-success-box">
            <span className="doc-drive-success-icon">
              <CheckCircle2 size={28} />
            </span>
            <h3>PDF caricato su Google Drive</h3>
            <p>
              <strong>{uploadedResult.name}</strong> è stato salvato in{' '}
              <strong>{destinationPathLabel}</strong>.
            </p>
            <div className="doc-drive-success-actions">
              {uploadedResult.webViewLink && (
                <button
                  type="button"
                  className="pill-btn tonal"
                  onClick={() => {
                    void backend.openExternalUrl(uploadedResult.webViewLink!);
                  }}
                >
                  <ExternalLink size={14} />
                  Apri in Google Drive
                </button>
              )}
              <button type="button" className="pill-btn primary" onClick={onClose}>
                Chiudi
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="doc-drive-field">
              <label className="doc-drive-label" htmlFor="doc-drive-filename">
                Nome del file PDF
              </label>
              <input
                id="doc-drive-filename"
                type="text"
                className="doc-drive-input"
                value={fileName}
                onChange={(e) => setFileName(e.target.value)}
                placeholder="Es. Contratto_firmato.pdf"
                disabled={uploading}
              />
            </div>

            {needsAuth || needsPermission ? (
              <div className="doc-drive-permission-card">
                <div className="doc-drive-permission-icon">
                  <ShieldCheck size={22} />
                </div>
                <div className="doc-drive-permission-text">
                  <strong>
                    {needsAuth
                      ? 'Connetti il tuo account Google'
                      : 'Consenti l’accesso alle cartelle di Google Drive'}
                  </strong>
                  <p>
                    {needsAuth
                      ? 'Accedi con Google per sfogliare le cartelle del tuo Drive e salvare il PDF direttamente nel cloud.'
                      : 'Il tuo accesso attuale è limitato alla sincronizzazione interna di myLife. Autorizza Google Drive per scegliere una cartella e caricare il PDF.'}
                  </p>
                </div>
                <button
                  type="button"
                  className="pill-btn primary"
                  disabled={authorizing}
                  onClick={handleAuthorize}
                >
                  {authorizing ? (
                    <>
                      <Loader2 size={14} className="spin" />
                      Autorizzazione...
                    </>
                  ) : (
                    <>
                      <CloudUpload size={14} />
                      {needsAuth ? 'Accedi con Google' : 'Autorizza Google Drive'}
                    </>
                  )}
                </button>
              </div>
            ) : (
              <div className="doc-drive-browser">
                <div className="doc-drive-browser-top">
                  <div className="doc-drive-search-wrap">
                    <Search size={14} />
                    <input
                      type="text"
                      className="doc-drive-search-input"
                      placeholder="Cerca cartella in Google Drive..."
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      disabled={uploading}
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        className="icon-btn-sm"
                        onClick={() => setSearchQuery('')}
                        aria-label="Cancella ricerca"
                      >
                        <X size={12} />
                      </button>
                    )}
                  </div>
                  <button
                    type="button"
                    className="pill-btn tonal doc-drive-small-btn"
                    onClick={() => setCreatingFolder((v) => !v)}
                    disabled={uploading}
                    title="Crea nuova cartella nella posizione corrente"
                  >
                    <FolderPlus size={14} />
                    <span>Nuova cartella</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn-sm"
                    onClick={() => void loadFolders(currentParent.id, searchQuery)}
                    disabled={loadingFolders || uploading}
                    title="Aggiorna cartelle"
                    aria-label="Aggiorna cartelle"
                  >
                    <RefreshCw size={14} className={loadingFolders ? 'spin' : ''} />
                  </button>
                </div>

                {/* Breadcrumbs */}
                <div className="doc-drive-breadcrumbs" aria-label="Percorso cartella">
                  {breadcrumbs.map((crumb, idx) => {
                    const isLast = idx === breadcrumbs.length - 1;
                    return (
                      <React.Fragment key={crumb.id}>
                        {idx > 0 && <ChevronRight size={12} className="doc-drive-crumb-sep" />}
                        <button
                          type="button"
                          className={`doc-drive-crumb-btn ${
                            isLast && selectedFolder.id === crumb.id ? 'active' : ''
                          }`}
                          onClick={() => handleJumpBreadcrumb(idx)}
                        >
                          {idx === 0 && <HardDrive size={12} />}
                          <span>{crumb.name}</span>
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>

                {creatingFolder && (
                  <div className="doc-drive-new-folder-row">
                    <input
                      type="text"
                      className="doc-drive-input"
                      placeholder={`Nuova cartella in «${currentParent.name}»...`}
                      value={newFolderName}
                      autoFocus
                      disabled={creatingFolderBusy}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          void handleCreateFolder();
                        } else if (e.key === 'Escape') {
                          e.stopPropagation();
                          setCreatingFolder(false);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="pill-btn primary doc-drive-small-btn"
                      disabled={!newFolderName.trim() || creatingFolderBusy}
                      onClick={() => void handleCreateFolder()}
                    >
                      {creatingFolderBusy ? <Loader2 size={13} className="spin" /> : 'Crea'}
                    </button>
                    <button
                      type="button"
                      className="icon-btn-sm"
                      onClick={() => {
                        setCreatingFolder(false);
                        setNewFolderName('');
                      }}
                      aria-label="Annulla"
                    >
                      <X size={14} />
                    </button>
                  </div>
                )}

                <div className="doc-drive-folder-list" role="listbox" aria-label="Cartelle Drive">
                  {loadingFolders ? (
                    <div className="doc-drive-list-empty">
                      <Loader2 size={18} className="spin" />
                      <span>Caricamento cartelle...</span>
                    </div>
                  ) : folders.length === 0 ? (
                    <div className="doc-drive-list-empty">
                      <Folder size={18} />
                      <span>
                        {searchQuery.trim()
                          ? 'Nessuna cartella trovata per questa ricerca.'
                          : 'Nessuna sottocartella qui. Il PDF verrà salvato direttamente in questa cartella.'}
                      </span>
                    </div>
                  ) : (
                    folders.map((folder) => {
                      const isSelected = selectedFolder.id === folder.id;
                      return (
                        <div
                          key={folder.id}
                          role="option"
                          aria-selected={isSelected}
                          className={`doc-drive-folder-row ${isSelected ? 'selected' : ''}`}
                          onClick={() =>
                            setSelectedFolder({ id: folder.id, name: folder.name })
                          }
                          onDoubleClick={() => handleOpenFolder(folder)}
                        >
                          <div className="doc-drive-folder-lead">
                            <Folder size={15} className="doc-drive-folder-icon" />
                            <span className="doc-drive-folder-name">{folder.name}</span>
                          </div>
                          <div className="doc-drive-folder-actions">
                            {isSelected && (
                              <span className="doc-drive-selected-pill">
                                <Check size={11} /> Selezionata
                              </span>
                            )}
                            <button
                              type="button"
                              className="icon-btn-sm"
                              title={`Apri cartella «${folder.name}»`}
                              aria-label={`Apri cartella ${folder.name}`}
                              onClick={(e) => {
                                e.stopPropagation();
                                handleOpenFolder(folder);
                              }}
                            >
                              <ChevronRight size={14} />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="doc-drive-dest-summary">
                  <span>Destinazione:</span>
                  <strong>{destinationPathLabel}</strong>
                </div>
              </div>
            )}

            {error && (
              <div className="doc-drive-error" role="alert">
                <AlertCircle size={15} />
                <span>{error}</span>
              </div>
            )}

            <div className="doc-modal-footer">
              <button
                type="button"
                className="pill-btn"
                onClick={onClose}
                disabled={uploading}
              >
                Annulla
              </button>
              <button
                type="button"
                className="pill-btn primary"
                disabled={
                  uploading ||
                  needsAuth ||
                  needsPermission ||
                  !fileName.trim()
                }
                onClick={() => void handleUpload()}
              >
                {uploading ? (
                  <>
                    <Loader2 size={14} className="spin" />
                    Caricamento in corso...
                  </>
                ) : (
                  <>
                    <CloudUpload size={14} />
                    Carica su Google Drive
                  </>
                )}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
