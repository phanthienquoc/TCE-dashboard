'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { authApi } from '../../../lib/api';
import { useAuthStore } from '../../../lib/store';

const VERIFIER_KEY = 'tce.oauth.pkce.verifier';
const STATE_KEY = 'tce.oauth.pkce.state';

export default function AuthCallbackPage() {
  const router = useRouter();
  const completeAuthSession = useAuthStore(s => s.completeAuthSession);
  const started = useRef(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (started.current) return;
    started.current = true;

    const finish = async () => {
      try {
        const params = new URLSearchParams(window.location.search);
        const oauthError = params.get('error');
        const oauthErrorDescription = params.get('error_description');
        const code = params.get('code') ?? '';
        const returnedState = params.get('state') ?? '';
        const expectedState = sessionStorage.getItem(STATE_KEY) ?? '';
        const verifier = sessionStorage.getItem(VERIFIER_KEY) ?? '';

        // Remove one-time OAuth material from storage and browser history immediately.
        sessionStorage.removeItem(STATE_KEY);
        sessionStorage.removeItem(VERIFIER_KEY);
        window.history.replaceState(null, '', window.location.pathname);

        if (oauthError) {
          throw new Error(
            oauthErrorDescription
              ? `Identity sign-in failed: ${oauthErrorDescription}`
              : `Identity sign-in failed (${oauthError}). Please try again.`
          );
        }

        if (
          !code ||
          !returnedState ||
          !expectedState ||
          returnedState !== expectedState ||
          !verifier
        ) {
          console.error('[TCE_OAUTH_CALLBACK_INVALID]', {
            hasCode: Boolean(code),
            hasReturnedState: Boolean(returnedState),
            hasExpectedState: Boolean(expectedState),
            stateMatches: Boolean(
              returnedState && expectedState && returnedState === expectedState
            ),
            hasVerifier: Boolean(verifier),
          });
          throw new Error(
            'The sign-in response could not be verified. Please start sign-in again.'
          );
        }

        const response = await authApi.oauthToken(code, verifier);
        const accessToken = response.data?.accessToken;
        if (typeof accessToken !== 'string' || !accessToken) {
          throw new Error('The identity service did not return a valid session.');
        }

        await completeAuthSession(accessToken);
        router.replace('/');
      } catch (cause: any) {
        const message =
          cause?.response?.data?.message ?? cause?.message ?? 'Unable to complete sign-in.';
        console.error('[TCE_OAUTH_CALLBACK_FAILED]', {
          status: cause?.response?.status ?? null,
          message,
        });
        setError(message);
      }
    };

    void finish();
  }, [completeAuthSession, router]);

  return (
    <main className="auth-shell">
      <div className="auth-glow" aria-hidden="true" />
      <section className="auth-card" aria-live="polite">
        <h1 className="text-xl font-semibold">
          {error ? 'Sign-in could not be completed' : 'Completing secure sign-in'}
        </h1>
        {error ? (
          <>
            <p className="auth-error mt-4" role="alert">
              {error}
            </p>
            <Link className="mt-5 inline-block underline" href="/login">
              Return to sign in
            </Link>
          </>
        ) : (
          <p className="mt-3 text-sm text-slate-400">
            Verifying your one-time authorization code with MrCute ID…
          </p>
        )}
      </section>
    </main>
  );
}


