'use client';

import { useEffect, useRef, useState } from 'react';

const AUTHORIZATION_ENDPOINT = 'https://auth.mrcute.space/authorize';
const CLIENT_ID = 'tce-dashboard';
const REDIRECT_URI = 'https://tce.mrcute.space/auth/callback';
const VERIFIER_KEY = 'tce.oauth.pkce.verifier';
const STATE_KEY = 'tce.oauth.pkce.state';

function base64Url(bytes: Uint8Array) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export default function LoginClient() {
  const started = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const begin = async () => {
      try {
        if (!window.crypto?.subtle)
          throw new Error('Secure sign-in requires a modern HTTPS browser.');
        const verifier = base64Url(window.crypto.getRandomValues(new Uint8Array(32)));
        const state = base64Url(window.crypto.getRandomValues(new Uint8Array(32)));
        const digest = await window.crypto.subtle.digest(
          'SHA-256',
          new TextEncoder().encode(verifier)
        );
        const challenge = base64Url(new Uint8Array(digest));

        sessionStorage.setItem(VERIFIER_KEY, verifier);
        sessionStorage.setItem(STATE_KEY, state);

        const authorization = new URL(AUTHORIZATION_ENDPOINT);
        authorization.searchParams.set('client_id', CLIENT_ID);
        authorization.searchParams.set('redirect_uri', REDIRECT_URI);
        authorization.searchParams.set('response_type', 'code');
        authorization.searchParams.set('state', state);
        authorization.searchParams.set('code_challenge', challenge);
        authorization.searchParams.set('code_challenge_method', 'S256');
        window.location.replace(authorization.toString());
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Unable to start secure sign-in.');
      }
    };

    void begin();
  }, []);

  return (
    <main className="auth-shell">
      <div className="auth-glow" aria-hidden="true" />
      <section className="auth-card" aria-live="polite">
        <h1 className="text-xl font-semibold">Connecting to MrCute ID</h1>
        <p className="mt-3 text-sm text-slate-400">
          TCE Dashboard is redirecting you to the centralized secure sign-in page.
        </p>
        {error && (
          <div className="mt-5">
            <p className="auth-error" role="alert">
              {error}
            </p>
            <button className="mt-4 underline" onClick={() => window.location.reload()}>
              Try again
            </button>
          </div>
        )}
      </section>
    </main>
  );
}
