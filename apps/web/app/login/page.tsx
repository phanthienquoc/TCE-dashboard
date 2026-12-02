import LoginClient from './login-client';

// OAuth state and PKCE verifier are created in the browser for each login attempt.
// Never prerender or shared-cache this entry point.
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export default function LoginPage() {
  return <LoginClient />;
}
