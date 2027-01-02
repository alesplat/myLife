/**
 * myLife OAuth Refresh & Shared AI Worker (Cloudflare Workers — Free Tier)
 *
 * 1) Keeps users permanently signed in to Google Drive & Calendar on the static GitHub Pages PWA
 *    and Desktop app without ever exposing GOOGLE_CLIENT_SECRET or raw refresh_token.
 * 2) Optionally proxies AI requests (Groq / Gemini) using developer-managed Secrets so users
 *    can use myLife AI out of the box without creating their own API keys.
 *
 * Required Cloudflare Secrets for Google OAuth (Settings -> Variables and Secrets):
 *   - GOOGLE_CLIENT_ID      : Your Google Web OAuth Client ID
 *   - GOOGLE_CLIENT_SECRET  : Your Google Web OAuth Client Secret
 *   - TOKEN_ENCRYPTION_KEY  : Any random 32+ character string (used for AES-256-GCM encryption)
 *
 * Optional Cloudflare Secrets for Shared AI:
 *   - GEMINI_API_KEY        : Google AI Studio API key (AIza...)
 *   - GROQ_API_KEY          : Groq API key (gsk_...)
 *
 * Optional Environment Variable:
 *   - ALLOWED_ORIGINS       : Comma-separated origins (default: "https://alesplat.github.io,http://localhost:5173,http://127.0.0.1:5173")
 */

const DEFAULT_ALLOWED_ORIGINS = [
  'https://alesplat.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:1420',
  'http://127.0.0.1:1420',
  'tauri://localhost',
  'http://tauri.localhost',
  'https://tauri.localhost',
];

const DESKTOP_LOOPBACK_REDIRECT_URIS = new Set([
  'http://127.0.0.1:14285/callback',
  'http://localhost:14285/callback',
]);

const ALLOWED_AUDIO_MIME_TYPES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/mpeg',
  'audio/mp3',
  'audio/mp4',
  'audio/m4a',
  'audio/x-m4a',
  'audio/ogg',
  'audio/webm',
  'audio/flac',
  'audio/aac',
  'audio/opus',
]);

const GEMINI_MODEL_RE = /^gemini-[a-z0-9._-]{1,60}$/i;
const GEMMA_TEXT_MODEL_RE = /^gemma-[a-z0-9._-]{1,60}$/i;
const GROQ_CHAT_MODEL_RE = /^[a-z0-9][a-z0-9._/-]{1,78}$/i;
const GROQ_AUDIO_MODEL_RE = /^whisper-[a-z0-9._-]{1,60}$/i;

// Sliding-window in-isolate rate limiter (bounded Map so memory stays flat)
const RATE_LIMIT_BUCKETS = new Map();
const RATE_LIMIT_MAX_KEYS = 2000;

function checkRateLimit(key, maxRequests, windowMs) {
  const now = Date.now();
  const cutoff = now - windowMs;
  let timestamps = RATE_LIMIT_BUCKETS.get(key);
  if (timestamps) {
    timestamps = timestamps.filter((t) => t > cutoff);
  } else {
    timestamps = [];
  }
  if (timestamps.length >= maxRequests) {
    const oldest = timestamps[0] || now;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    RATE_LIMIT_BUCKETS.set(key, timestamps);
    return { allowed: false, retryAfterSec };
  }
  timestamps.push(now);
  RATE_LIMIT_BUCKETS.set(key, timestamps);
  if (RATE_LIMIT_BUCKETS.size > RATE_LIMIT_MAX_KEYS) {
    const firstKey = RATE_LIMIT_BUCKETS.keys().next().value;
    if (firstKey !== undefined) RATE_LIMIT_BUCKETS.delete(firstKey);
  }
  return { allowed: true, retryAfterSec: 0 };
}

function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() ||
    'unknown'
  );
}

function getAllowedOrigins(env) {
  if (env.ALLOWED_ORIGINS && typeof env.ALLOWED_ORIGINS === 'string') {
    const custom = env.ALLOWED_ORIGINS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    return Array.from(new Set([...custom, 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost']));
  }
  return DEFAULT_ALLOWED_ORIGINS;
}

function isOriginAllowed(request, env, allowNativeDesktop = false) {
  const origin = (request.headers.get('Origin') || '').trim();
  if (!origin) {
    // Native desktop Rust HTTP clients send no Origin; require explicit desktop marker header
    return allowNativeDesktop && request.headers.get('X-MyLife-Client') === 'desktop';
  }
  return getAllowedOrigins(env).includes(origin);
}

function isJsonRequest(request) {
  const ct = (request.headers.get('Content-Type') || '').toLowerCase();
  return ct.startsWith('application/json');
}

function isRedirectUriAllowed(redirectUri, env) {
  if (!redirectUri) return false;
  if (DESKTOP_LOOPBACK_REDIRECT_URIS.has(redirectUri)) return true;
  try {
    const parsed = new URL(redirectUri);
    return getAllowedOrigins(env).includes(parsed.origin);
  } catch {
    return false;
  }
}

function isModelAllowed(provider, model, mode = 'text') {
  if (!model) return true;
  if (model.includes('..') || /[\s?#%]/.test(model)) return false;
  if (provider === 'gemini') {
    if (mode === 'audio') {
      return GEMINI_MODEL_RE.test(model);
    }
    return GEMINI_MODEL_RE.test(model) || GEMMA_TEXT_MODEL_RE.test(model);
  }
  if (provider === 'groq') {
    if (mode === 'audio') {
      return GROQ_AUDIO_MODEL_RE.test(model);
    }
    if (!GROQ_CHAT_MODEL_RE.test(model)) return false;
    const lower = model.toLowerCase();
    return !lower.includes('whisper') && !lower.includes('tts');
  }
  return false;
}

function normalizeAudioMimeType(raw) {
  const base = String(raw || '').split(';')[0].trim().toLowerCase();
  if (!base || base === 'application/octet-stream') return 'audio/wav';
  if (ALLOWED_AUDIO_MIME_TYPES.has(base)) return base;
  return null;
}

function buildCorsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = getAllowedOrigins(env);
  const allowOrigin = allowed.includes(origin) ? origin : allowed[0];
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, X-MyLife-Session, X-MyLife-Client',
    'Access-Control-Expose-Headers': 'Retry-After',
    'Access-Control-Allow-Credentials': 'true',
    Vary: 'Origin',
  };
}

function jsonResponse(data, status, request, env, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...buildCorsHeaders(request, env),
      ...extraHeaders,
    },
  });
}

function base64UrlEncode(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function deriveAesKey(secret) {
  const enc = new TextEncoder();
  const hash = await crypto.subtle.digest('SHA-256', enc.encode(secret));
  return crypto.subtle.importKey('raw', hash, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encryptPayload(payloadObj, secret) {
  const key = await deriveAesKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(payloadObj));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext)
  );
  const combined = new Uint8Array(iv.length + ciphertext.length);
  combined.set(iv, 0);
  combined.set(ciphertext, iv.length);
  return base64UrlEncode(combined);
}

async function decryptPayload(tokenStr, secret) {
  const key = await deriveAesKey(secret);
  const combined = base64UrlDecode(tokenStr);
  if (combined.length <= 12) throw new Error('Invalid encrypted session');
  const iv = combined.slice(0, 12);
  const ciphertext = combined.slice(12);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return JSON.parse(new TextDecoder().decode(plainBuf));
}

function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === name) return rest.join('=');
  }
  return null;
}

// The shared AI quota is only available to holders of a current Google session.
const AI_SESSION_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

async function authenticateAiRequest(request, env) {
  if (!env.TOKEN_ENCRYPTION_KEY || !env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return { ok: false, status: 503, error: 'Autenticazione AI non configurata sul Worker.' };
  }
  const sessionToken =
    (request.headers.get('X-MyLife-Session') || '').trim() ||
    readCookie(request, 'giorno_rt') ||
    '';
  if (!sessionToken) {
    return {
      ok: false,
      error:
        'Accedi con Google per usare il servizio AI condiviso, oppure inserisci la tua API Key nelle Impostazioni → AI.',
    };
  }
  try {
    const decrypted = await decryptPayload(sessionToken, env.TOKEN_ENCRYPTION_KEY);
    const age = Date.now() - decrypted?.createdAt;
    if (!decrypted?.rt || typeof decrypted.rt !== 'string' ||
        !Number.isFinite(decrypted.createdAt) || age < -60_000 || age >= AI_SESSION_MAX_AGE_MS) {
      return { ok: false, error: 'Sessione AI scaduta o non valida. Riconnetti Google o inserisci la tua API Key.' };
    }
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(decrypted.rt));
    const subjectKey = base64UrlEncode(new Uint8Array(digest).subarray(0, 12));
    // Bound the OAuth validation itself, including valid-looking replayed sessions.
    const validationLimit = checkRateLimit(`ai-auth:${subjectKey}`, 90, 60_000);
    if (!validationLimit.allowed) {
      return { ok: false, status: 429, error: 'Troppe richieste di autenticazione AI. Riprova tra poco.' };
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      // Google is authoritative for refresh-token revocation and expiry. Never fall
      // back to accepting the encrypted token if verification is unavailable.
      const res = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          refresh_token: decrypted.rt,
          grant_type: 'refresh_token',
        }),
        signal: controller.signal,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.access_token) {
        if (data?.error === 'invalid_grant' || data?.error === 'invalid_token') {
          return { ok: false, error: 'Sessione AI revocata o scaduta. Riconnetti Google.' };
        }
        return { ok: false, status: 503, error: 'Impossibile verificare la sessione Google. Riprova.' };
      }
      return { ok: true, subjectKey };
    } catch {
      return { ok: false, status: 503, error: 'Impossibile verificare la sessione Google. Riprova.' };
    } finally {
      clearTimeout(timeout);
    }
  } catch {
    return { ok: false, error: 'Sessione AI scaduta o non valida. Riconnetti Google o inserisci la tua API Key.' };
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: buildCorsHeaders(request, env) });
    }

    if (url.pathname === '/health' && request.method === 'GET') {
      return jsonResponse(
        {
          ok: true,
          configured: Boolean(
            env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.TOKEN_ENCRYPTION_KEY
          ),
          ai: {
            groq: Boolean(env.GROQ_API_KEY),
            gemini: Boolean(env.GEMINI_API_KEY),
          },
        },
        200,
        request,
        env
      );
    }

    // Shared AI status (never exposes keys)
    if (url.pathname === '/ai/status' && request.method === 'GET') {
      return jsonResponse(
        {
          ok: true,
          providers: {
            groq: Boolean(env.GROQ_API_KEY),
            gemini: Boolean(env.GEMINI_API_KEY),
          },
          capabilities: {
            geminiPdfAttachments: Boolean(env.GEMINI_API_KEY),
          },
        },
        200,
        request,
        env
      );
    }

    // Shared AI models discovery using developer secrets
    if (url.pathname === '/ai/models' && request.method === 'GET') {
      if (!isOriginAllowed(request, env, false)) {
        return jsonResponse({ error: 'Origine non autorizzata.' }, 403, request, env);
      }
      const auth = await authenticateAiRequest(request, env);
      if (!auth.ok) {
        return jsonResponse({ error: auth.error }, auth.status || 401, request, env);
      }
      const limit = checkRateLimit(`ai-models:${auth.subjectKey}`, 60, 60_000);
      if (!limit.allowed) {
        return jsonResponse(
          { error: `Troppe richieste modelli AI. Riprova tra ${limit.retryAfterSec}s.` },
          429,
          request,
          env,
          { 'Retry-After': String(limit.retryAfterSec) }
        );
      }
      const provider = (url.searchParams.get('provider') || '').toLowerCase();
      try {
        if (provider === 'gemini') {
          if (!env.GEMINI_API_KEY) {
            return jsonResponse({ error: 'Chiave Gemini condivisa non configurata sul Worker.' }, 503, request, env);
          }
          const res = await fetch(
            'https://generativelanguage.googleapis.com/v1beta/models?pageSize=100',
            {
              headers: { 'x-goog-api-key': env.GEMINI_API_KEY },
            }
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            return jsonResponse(
              { error: data?.error?.message || `Errore Gemini (HTTP ${res.status})` },
              res.status,
              request,
              env
            );
          }
          return jsonResponse({ models: data.models || [] }, 200, request, env);
        }
        if (provider === 'groq') {
          if (!env.GROQ_API_KEY) {
            return jsonResponse({ error: 'Chiave Groq condivisa non configurata sul Worker.' }, 503, request, env);
          }
          const res = await fetch('https://api.groq.com/openai/v1/models', {
            headers: { Authorization: `Bearer ${env.GROQ_API_KEY}` },
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            return jsonResponse(
              { error: data?.error?.message || `Errore Groq (HTTP ${res.status})` },
              res.status,
              request,
              env
            );
          }
          return jsonResponse({ data: data.data || [] }, 200, request, env);
        }
        return jsonResponse({ error: 'Provider non valido (usa groq o gemini).' }, 400, request, env);
      } catch (err) {
        return jsonResponse({ error: String(err?.message || err) }, 500, request, env);
      }
    }

    // Shared AI generation proxy (Groq / Gemini) using Cloudflare Secrets
    if (url.pathname === '/ai/generate' && request.method === 'POST') {
      if (!isOriginAllowed(request, env, false)) {
        return jsonResponse({ error: 'Origine non autorizzata.' }, 403, request, env);
      }
      if (!isJsonRequest(request)) {
        return jsonResponse({ error: 'Content-Type application/json richiesto.' }, 415, request, env);
      }
      const auth = await authenticateAiRequest(request, env);
      if (!auth.ok) {
        return jsonResponse({ error: auth.error }, auth.status || 401, request, env);
      }
      const limit = checkRateLimit(`ai-gen:${auth.subjectKey}`, 25, 60_000);
      if (!limit.allowed) {
        return jsonResponse(
          { error: `Limite richieste AI raggiunto. Riprova tra ${limit.retryAfterSec}s.` },
          429,
          request,
          env,
          { 'Retry-After': String(limit.retryAfterSec) }
        );
      }
      try {
        const body = await request.json();
        const provider = String(body.provider || 'groq').toLowerCase();
        const model = String(body.model || '').trim();
        const thinkingLevel = String(body.thinkingLevel || 'low').toLowerCase();
        const systemPrompt = String(body.systemPrompt || '').trim();
        const userMessage = String(body.userMessage || '').trim();
        const rawTemperature = Number(body.temperature);
        const temperature = Number.isFinite(rawTemperature)
          ? Math.max(0, Math.min(1, rawTemperature))
          : 0.35;

        const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
        const attachments = [];
        let totalAttachmentBase64Len = 0;
        const ALLOWED_ATTACHMENT_MIMES = new Set([
          'application/pdf',
          'image/png',
          'image/jpeg',
          'image/webp',
        ]);
        if (rawAttachments.length > 15) {
          return jsonResponse(
            { error: 'Troppi allegati in una singola richiesta (massimo 15 file).' },
            400,
            request,
            env
          );
        }
        for (const item of rawAttachments) {
          if (!item || typeof item !== 'object') continue;
          const mimeType = String(item.mimeType || '').trim().toLowerCase();
          const dataBase64 = String(item.dataBase64 || '').trim();
          if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
            return jsonResponse(
              { error: `Tipo di allegato non supportato (${mimeType || 'sconosciuto'}).` },
              400,
              request,
              env
            );
          }
          if (!dataBase64) continue;
          totalAttachmentBase64Len += dataBase64.length;
          if (totalAttachmentBase64Len > 22_000_000) {
            return jsonResponse(
              { error: 'Allegati PDF troppo grandi per una singola richiesta (massimo ~15 MB complessivi).' },
              413,
              request,
              env
            );
          }
          attachments.push({ mimeType, dataBase64 });
        }

        if (!userMessage) {
          return jsonResponse({ error: 'Testo richiesta mancante.' }, 400, request, env);
        }
        if (userMessage.length + systemPrompt.length > 180000) {
          return jsonResponse(
            { error: 'Testo troppo lungo per la richiesta AI condivisa (max 180.000 caratteri).' },
            413,
            request,
            env
          );
        }
        if (model && !isModelAllowed(provider, model, 'text')) {
          return jsonResponse({ error: 'Modello AI non consentito.' }, 400, request, env);
        }

        if (provider === 'groq') {
          if (attachments.length > 0) {
            return jsonResponse(
              { error: 'Groq non supporta allegati PDF nativi. Passa a Gemini oppure usa l’estrazione testo.' },
              400,
              request,
              env
            );
          }
          if (!env.GROQ_API_KEY) {
            return jsonResponse(
              { error: 'Groq condiviso non configurato sul Worker. Inserisci la tua Groq API Key nelle Impostazioni.' },
              503,
              request,
              env
            );
          }
          const targetGroqModel = model || 'openai/gpt-oss-120b';
          const groqEffort =
            thinkingLevel === 'low' || thinkingLevel === 'medium' || thinkingLevel === 'high'
              ? thinkingLevel
              : undefined;
          const sendGroq = (withEffort) =>
            fetch('https://api.groq.com/openai/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${env.GROQ_API_KEY}`,
              },
              body: JSON.stringify({
                model: targetGroqModel,
                temperature,
                ...(withEffort && groqEffort ? { reasoning_effort: groqEffort } : {}),
                messages: [
                  ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
                  { role: 'user', content: userMessage },
                ],
              }),
            });
          let res = await sendGroq(true);
          let data = await res.json().catch(() => ({}));
          if (res.status === 400 && groqEffort && /reasoning/i.test(data?.error?.message || '')) {
            res = await sendGroq(false);
            data = await res.json().catch(() => ({}));
          }
          if (!res.ok) {
            return jsonResponse(
              { error: data?.error?.message || `Errore Groq API (HTTP ${res.status})` },
              res.status,
              request,
              env
            );
          }
          const text = String(data?.choices?.[0]?.message?.content || '')
            .replace(/<think>[\s\S]*?<\/think>/gi, '')
            .trim();
          if (!text) {
            return jsonResponse({ error: 'Groq ha restituito una risposta vuota.' }, 502, request, env);
          }
          return jsonResponse({ text }, 200, request, env);
        }

        if (provider === 'gemini') {
          if (!env.GEMINI_API_KEY) {
            return jsonResponse(
              { error: 'Gemini condiviso non configurato sul Worker. Inserisci la tua Gemini API Key nelle Impostazioni.' },
              503,
              request,
              env
            );
          }
          const targetModelRaw = model || 'gemini-2.5-flash';
          const targetModel = encodeURIComponent(targetModelRaw);
          const isGemma = targetModelRaw.toLowerCase().startsWith('gemma-');
          if (isGemma && attachments.length > 0) {
            return jsonResponse(
              { error: 'I modelli Gemma non supportano allegati PDF nativi. Seleziona un modello Gemini (es. gemini-2.5-flash).' },
              400,
              request,
              env
            );
          }
          let thinkingConfig;
          if (!isGemma && (thinkingLevel === 'low' || thinkingLevel === 'medium' || thinkingLevel === 'high')) {
            if (targetModelRaw.toLowerCase().includes('gemini-2.5')) {
              const budget = thinkingLevel === 'low' ? 1024 : thinkingLevel === 'medium' ? 8192 : 24576;
              thinkingConfig = { thinkingBudget: budget };
            } else {
              thinkingConfig = { thinkingLevel: thinkingLevel.toUpperCase() };
            }
          }

          const attachmentParts = attachments.map((att) => ({
            inlineData: {
              mimeType: att.mimeType,
              data: att.dataBase64,
            },
          }));

          const sendGemini = (withThinking, inlineSystem = false) => {
            const mergedUserMessage =
              inlineSystem && systemPrompt ? `${systemPrompt}\n\n${userMessage}` : userMessage;
            return fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-goog-api-key': env.GEMINI_API_KEY,
                },
                body: JSON.stringify({
                  ...(!inlineSystem && systemPrompt
                    ? { systemInstruction: { parts: [{ text: systemPrompt }] } }
                    : {}),
                  contents: [
                    { role: 'user', parts: [...attachmentParts, { text: mergedUserMessage }] },
                  ],
                  generationConfig: {
                    temperature,
                    ...(withThinking && thinkingConfig ? { thinkingConfig } : {}),
                  },
                }),
              }
            );
          };

          let res = await sendGemini(true, false);
          let data = await res.json().catch(() => ({}));
          if (res.status === 400) {
            const errMsg = data?.error?.message || '';
            const unsupportedThinking = Boolean(thinkingConfig && /thinking/i.test(errMsg));
            const unsupportedSystem = Boolean(
              systemPrompt && /developer instruction|system.?instruction/i.test(errMsg)
            );
            if (unsupportedThinking || unsupportedSystem) {
              res = await sendGemini(!unsupportedThinking, unsupportedSystem);
              data = await res.json().catch(() => ({}));
            }
          }
          if (!res.ok) {
            return jsonResponse(
              { error: data?.error?.message || `Errore Gemini API (HTTP ${res.status})` },
              res.status,
              request,
              env
            );
          }
          const text = (data?.candidates?.[0]?.content?.parts || [])
            .filter((p) => !p.thought)
            .map((p) => p.text || '')
            .join('')
            .trim();
          if (!text) {
            return jsonResponse({ error: 'Gemini ha restituito una risposta vuota.' }, 502, request, env);
          }
          return jsonResponse({ text }, 200, request, env);
        }

        return jsonResponse({ error: 'Provider AI non supportato.' }, 400, request, env);
      } catch (err) {
        return jsonResponse({ error: String(err?.message || err) }, 500, request, env);
      }
    }

    // Shared AI audio/video transcription proxy (Groq Whisper / Gemini Audio) using Cloudflare Secrets
    if (url.pathname === '/ai/transcribe' && request.method === 'POST') {
      if (!isOriginAllowed(request, env, false)) {
        return jsonResponse({ error: 'Origine non autorizzata.' }, 403, request, env);
      }
      const auth = await authenticateAiRequest(request, env);
      if (!auth.ok) {
        return jsonResponse({ error: auth.error }, auth.status || 401, request, env);
      }
      const limit = checkRateLimit(`ai-transcribe:${auth.subjectKey}`, 20, 60_000);
      if (!limit.allowed) {
        return jsonResponse(
          { error: `Limite trascrizioni AI raggiunto. Riprova tra ${limit.retryAfterSec}s.` },
          429,
          request,
          env,
          { 'Retry-After': String(limit.retryAfterSec) }
        );
      }
      try {
        const form = await request.formData();
        const provider = String(form.get('provider') || 'groq').toLowerCase();
        const file = form.get('file');
        const model = String(form.get('model') || '').trim();
        const language = String(form.get('language') || '').trim();
        const promptText = String(form.get('prompt') || '').trim();

        if (!file || typeof file === 'string') {
          return jsonResponse({ error: 'File audio mancante nella richiesta.' }, 400, request, env);
        }
        if (file.size > 24 * 1024 * 1024) {
          return jsonResponse(
            { error: 'Blocco audio troppo grande per una singola richiesta (max 24 MB).' },
            413,
            request,
            env
          );
        }
        if (model && !isModelAllowed(provider, model, 'audio')) {
          return jsonResponse({ error: 'Modello di trascrizione non consentito.' }, 400, request, env);
        }

        if (provider === 'groq') {
          if (!env.GROQ_API_KEY) {
            return jsonResponse(
              {
                error:
                  'Groq condiviso non configurato sul Worker. Aggiungi GROQ_API_KEY su Cloudflare oppure inserisci la tua Groq API Key nelle Impostazioni AI.',
              },
              503,
              request,
              env
            );
          }

          const outForm = new FormData();
          outForm.append('file', file, file.name || 'audio.wav');
          outForm.append('model', model || 'whisper-large-v3-turbo');
          outForm.append('response_format', 'json');
          outForm.append('temperature', '0');
          if (language && language !== 'auto') {
            outForm.append('language', language);
          }
          if (promptText) {
            outForm.append('prompt', promptText.slice(0, 600));
          }

          const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${env.GROQ_API_KEY}`,
            },
            body: outForm,
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            return jsonResponse(
              { error: data?.error?.message || `Errore trascrizione Groq (HTTP ${res.status})` },
              res.status,
              request,
              env
            );
          }
          return jsonResponse({ text: String(data?.text || '').trim() }, 200, request, env);
        }

        if (provider === 'gemini') {
          if (!env.GEMINI_API_KEY) {
            return jsonResponse(
              {
                error:
                  'Gemini condiviso non configurato sul Worker. Inserisci la tua Gemini API Key nelle Impostazioni AI.',
              },
              503,
              request,
              env
            );
          }

          const mimeType = normalizeAudioMimeType(file.type);
          if (!mimeType) {
            return jsonResponse(
              { error: `Formato MIME audio non consentito: ${file.type || 'sconosciuto'}.` },
              400,
              request,
              env
            );
          }

          const MAX_GEMINI_INLINE_BYTES = 14 * 1024 * 1024;
          if (file.size > MAX_GEMINI_INLINE_BYTES) {
            return jsonResponse(
              {
                error:
                  'Blocco audio troppo grande per Gemini (max 14 MB per blocco inline). Riduci il blocco o usa Groq Whisper.',
              },
              413,
              request,
              env
            );
          }

          const bytes = new Uint8Array(await file.arrayBuffer());
          const chunkSize = 0x8000;
          let binary = '';
          for (let i = 0; i < bytes.length; i += chunkSize) {
            const sub = bytes.subarray(i, i + chunkSize);
            binary += String.fromCharCode.apply(null, sub);
          }
          const base64Audio = btoa(binary);
          const targetModelRaw = model || 'gemini-2.5-flash';
          const targetModel = encodeURIComponent(targetModelRaw);
          const instruction =
            promptText ||
            'Trascrivi in modo fedele, completo e pulito tutto il parlato presente in questo audio con punteggiatura e paragrafi leggibili. Restituisci SOLO la trascrizione.';

          let thinkingConfig;
          if (targetModelRaw.toLowerCase().includes('gemini-2.5')) {
            thinkingConfig = { thinkingBudget: 1024 };
          } else if (/gemini-[3-9]/i.test(targetModelRaw)) {
            thinkingConfig = { thinkingLevel: 'LOW' };
          }

          const sendGeminiAudio = (withThinking) =>
            fetch(
              `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:generateContent`,
              {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-goog-api-key': env.GEMINI_API_KEY,
                },
                body: JSON.stringify({
                  contents: [
                    {
                      role: 'user',
                      parts: [
                        { text: instruction },
                        {
                          inlineData: {
                            mimeType,
                            data: base64Audio,
                          },
                        },
                      ],
                    },
                  ],
                  generationConfig: {
                    temperature: 0.15,
                    ...(withThinking && thinkingConfig ? { thinkingConfig } : {}),
                  },
                }),
              }
            );

          let res = await sendGeminiAudio(true);
          let data = await res.json().catch(() => ({}));
          if (res.status === 400 && thinkingConfig && /thinking/i.test(data?.error?.message || '')) {
            res = await sendGeminiAudio(false);
            data = await res.json().catch(() => ({}));
          }
          if (!res.ok) {
            return jsonResponse(
              { error: data?.error?.message || `Errore trascrizione Gemini (HTTP ${res.status})` },
              res.status,
              request,
              env
            );
          }
          const text = (data?.candidates?.[0]?.content?.parts || [])
            .filter((p) => !p.thought)
            .map((p) => p.text || '')
            .join('')
            .trim();
          return jsonResponse({ text }, 200, request, env);
        }

        return jsonResponse({ error: 'Provider AI non supportato.' }, 400, request, env);
      } catch (err) {
        return jsonResponse({ error: String(err?.message || err) }, 500, request, env);
      }
    }

    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET || !env.TOKEN_ENCRYPTION_KEY) {
      return jsonResponse(
        { error: 'Worker non configurato: mancano i secrets OAuth su Cloudflare.' },
        500,
        request,
        env
      );
    }

    // 1. Exchange authorization code (+ mandatory PKCE verifier) for access_token + encrypted refresh_token
    if (url.pathname === '/oauth/exchange' && request.method === 'POST') {
      if (!isOriginAllowed(request, env, true)) {
        return jsonResponse({ error: 'Origine non autorizzata.' }, 403, request, env);
      }
      if (!isJsonRequest(request)) {
        return jsonResponse({ error: 'Content-Type application/json richiesto.' }, 415, request, env);
      }
      const limit = checkRateLimit(`oauth-exchange:${getClientIp(request)}`, 30, 60_000);
      if (!limit.allowed) {
        return jsonResponse(
          { error: `Troppe richieste OAuth. Riprova tra ${limit.retryAfterSec}s.` },
          429,
          request,
          env,
          { 'Retry-After': String(limit.retryAfterSec) }
        );
      }
      try {
        const body = await request.json();
        const code = String(body.code || '').trim();
        const redirectUri = String(body.redirect_uri || '').trim();
        const codeVerifier = String(body.code_verifier || '').trim();
        if (!code || !redirectUri || !codeVerifier) {
          return jsonResponse(
            { error: 'Parametri code, redirect_uri o code_verifier PKCE mancanti.' },
            400,
            request,
            env
          );
        }
        if (!isRedirectUriAllowed(redirectUri, env)) {
          return jsonResponse({ error: 'redirect_uri non consentito.' }, 400, request, env);
        }

        const params = new URLSearchParams({
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          code,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          code_verifier: codeVerifier,
        });

        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params,
        });
        const tokenData = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !tokenData.access_token) {
          return jsonResponse(
            {
              error: tokenData.error_description || tokenData.error || 'Scambio codice Google fallito.',
            },
            tokenRes.ok ? 502 : tokenRes.status || 400,
            request,
            env
          );
        }

        let encryptedSession = null;
        const extraHeaders = {};
        if (tokenData.refresh_token) {
          encryptedSession = await encryptPayload(
            { rt: tokenData.refresh_token, createdAt: Date.now() },
            env.TOKEN_ENCRYPTION_KEY
          );
          extraHeaders['Set-Cookie'] =
            `giorno_rt=${encryptedSession}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=31536000`;
        }

        return jsonResponse(
          {
            access_token: tokenData.access_token,
            expires_in: tokenData.expires_in || 3600,
            encrypted_session: encryptedSession,
          },
          200,
          request,
          env,
          extraHeaders
        );
      } catch (err) {
        return jsonResponse({ error: String(err?.message || err) }, 500, request, env);
      }
    }

    // 2. Silently refresh access_token using encrypted refresh_token (body or HttpOnly cookie)
    if (url.pathname === '/oauth/refresh' && request.method === 'POST') {
      if (!isOriginAllowed(request, env, true)) {
        return jsonResponse({ error: 'Origine non autorizzata.' }, 403, request, env);
      }
      if (!isJsonRequest(request)) {
        return jsonResponse({ error: 'Content-Type application/json richiesto.' }, 415, request, env);
      }
      const limit = checkRateLimit(`oauth-refresh:${getClientIp(request)}`, 60, 60_000);
      if (!limit.allowed) {
        return jsonResponse(
          { error: `Troppe richieste di rinnovo. Riprova tra ${limit.retryAfterSec}s.` },
          429,
          request,
          env,
          { 'Retry-After': String(limit.retryAfterSec) }
        );
      }
      try {
        let body = {};
        try {
          body = await request.json();
        } catch {
          body = {};
        }

        const encryptedToken =
          (typeof body.encrypted_session === 'string' && body.encrypted_session.trim()) ||
          readCookie(request, 'giorno_rt');

        if (!encryptedToken) {
          return jsonResponse({ code: 'missing_session', error: 'Nessuna sessione salvata trovata.' }, 401, request, env);
        }

        let decrypted;
        try {
          decrypted = await decryptPayload(encryptedToken, env.TOKEN_ENCRYPTION_KEY);
        } catch {
          return jsonResponse({ code: 'invalid_session', error: 'Sessione cifrata non valida.' }, 401, request, env);
        }

        if (!decrypted?.rt) {
          return jsonResponse({ code: 'missing_session', error: 'Refresh token mancante.' }, 401, request, env);
        }

        const params = new URLSearchParams({
          client_id: env.GOOGLE_CLIENT_ID,
          client_secret: env.GOOGLE_CLIENT_SECRET,
          refresh_token: decrypted.rt,
          grant_type: 'refresh_token',
        });

        const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: params,
        });
        const tokenData = await tokenRes.json().catch(() => ({}));
        if (!tokenRes.ok || !tokenData.access_token) {
          const code = tokenData.error;
          const status = code === 'invalid_grant' ? 401 : tokenRes.ok ? 502 : tokenRes.status;
          const retryAfter = tokenRes.headers.get('Retry-After');
          return jsonResponse(
            { code, error: tokenData.error_description || code || 'Rinnovo token fallito.' },
            status,
            request,
            env,
            retryAfter ? { 'Retry-After': retryAfter, 'Access-Control-Expose-Headers': 'Retry-After' } : {}
          );
        }

        let nextEncryptedSession = encryptedToken;
        const extraHeaders = {};
        if (tokenData.refresh_token && tokenData.refresh_token !== decrypted.rt) {
          nextEncryptedSession = await encryptPayload(
            { rt: tokenData.refresh_token, createdAt: Date.now() },
            env.TOKEN_ENCRYPTION_KEY
          );
          extraHeaders['Set-Cookie'] =
            `giorno_rt=${nextEncryptedSession}; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=31536000`;
        }

        return jsonResponse(
          {
            access_token: tokenData.access_token,
            expires_in: tokenData.expires_in || 3600,
            encrypted_session: nextEncryptedSession,
          },
          200,
          request,
          env,
          extraHeaders
        );
      } catch (err) {
        return jsonResponse({ error: String(err?.message || err) }, 500, request, env);
      }
    }

    // 3. Logout: revoke refresh token (via POST body, never URL query) and clear cookie
    if (url.pathname === '/oauth/logout' && request.method === 'POST') {
      if (!isOriginAllowed(request, env, true)) {
        return jsonResponse({ error: 'Origine non autorizzata.' }, 403, request, env);
      }
      if (!isJsonRequest(request)) {
        return jsonResponse({ error: 'Content-Type application/json richiesto.' }, 415, request, env);
      }
      try {
        let body = {};
        try {
          body = await request.json();
        } catch {
          body = {};
        }
        const encryptedToken =
          (typeof body.encrypted_session === 'string' && body.encrypted_session.trim()) ||
          readCookie(request, 'giorno_rt');

        if (encryptedToken) {
          try {
            const decrypted = await decryptPayload(encryptedToken, env.TOKEN_ENCRYPTION_KEY);
            if (decrypted?.rt) {
              await fetch('https://oauth2.googleapis.com/revoke', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({ token: decrypted.rt }),
              });
            }
          } catch {
            // ignore revoke errors
          }
        }

        return jsonResponse(
          { ok: true },
          200,
          request,
          env,
          {
            'Set-Cookie':
              'giorno_rt=; HttpOnly; Secure; SameSite=None; Path=/; Max-Age=0',
          }
        );
      } catch (err) {
        return jsonResponse({ error: String(err?.message || err) }, 500, request, env);
      }
    }

    return jsonResponse({ error: 'Endpoint non trovato' }, 404, request, env);
  },
};
