import React from 'react';
import { Cloud, Calendar, ShieldCheck, ArrowRight } from 'lucide-react';
import type { OAuthConfig } from '../types';

interface LoginScreenProps {
  oauthConfig: OAuthConfig;
  onSaveOAuthConfig: (cfg: OAuthConfig) => Promise<void>;
  onGoogleLogin: () => Promise<void>;
  onContinueOffline: () => void;
  loading: boolean;
  error: string | null;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({
  onGoogleLogin,
  onContinueOffline,
  loading,
  error,
}) => {
  return (
    <div className="login-backdrop">
      <div className="login-card">
        <div className="login-header">
          <div className="login-logo-row">
            <div className="brand-mark brand-mark-img" style={{ width: 34, height: 34 }}>
              <img src="./icon-192.png?v=6" alt="myLife" />
            </div>
            <span className="brand-name" style={{ fontSize: 19 }}>
              myLife
            </span>
          </div>
          <h1 className="login-title">Accedi per iniziare la tua giornata</h1>
          <p className="login-subtitle">
            Accedi con il tuo account Google per sincronizzare automaticamente tutte le tue note su{' '}
            <strong>Google Drive</strong> e importare gli appuntamenti di{' '}
            <strong>Google Calendar</strong>.
          </p>
        </div>

        <div className="feature-pills">
          <span className="meta-chip accent">
            <Cloud size={13} /> Sync su Google Drive
          </span>
          <span className="meta-chip">
            <Calendar size={13} /> Google Calendar
          </span>
          <span className="meta-chip">
            <ShieldCheck size={13} /> Privacy nel tuo Drive
          </span>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            {error}
          </div>
        )}

        <button
          type="button"
          className="google-login-btn"
          onClick={onGoogleLogin}
          disabled={loading}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
            <path
              fill="#ffffff"
              d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.49-1.72 4.37-5.27 4.37-3.17 0-5.76-2.63-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.18 14.69 3.3 12.17 3.3 7.21 3.3 3.2 7.31 3.2 12.27s4.01 8.97 8.97 8.97c5.18 0 8.61-3.64 8.61-8.77 0-.59-.06-1.04-.14-1.37z"
            />
          </svg>
          {loading ? 'Accesso in corso...' : 'Accedi con Google'}
        </button>

        <button
          type="button"
          onClick={onContinueOffline}
          disabled={loading}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            fontSize: 12,
            color: 'var(--text-secondary)',
            padding: '4px 0',
          }}
        >
          Continua in modalità locale <ArrowRight size={13} />
        </button>
      </div>
    </div>
  );
};
