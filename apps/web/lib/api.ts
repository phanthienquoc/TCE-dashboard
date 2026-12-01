import { getAccessToken, setAccessToken } from './session-token';
import axios, { type AxiosInstance, type AxiosError, type InternalAxiosRequestConfig } from 'axios';
import { encryptCredentialPayload } from './credential-transport';

const baseURL = process.env.NEXT_PUBLIC_API_BASE_URL ?? '/api';
const authBaseURL = process.env.NEXT_PUBLIC_AUTH_BASE_URL ?? 'https://auth.mrcute.space';

/** Browser auth is session-cookie only. No access/refresh token is exposed to JS. */
export const api: AxiosInstance = axios.create({ baseURL, withCredentials: true, timeout: 15000 });
export const authClient: AxiosInstance = axios.create({
  baseURL: authBaseURL,
  withCredentials: true,
  timeout: 15000,
});

const attachAccessToken = (config: any) => {
  const token = getAccessToken();
  if (token) config.headers.Authorization = `Bearer ${token}`;
  return config;
};
api.interceptors.request.use(attachAccessToken);
let refreshPromise: Promise<string | null> | null = null;

async function refreshForRetry(): Promise<string | null> {
  if (!refreshPromise) {
    refreshPromise = authClient
      .post('/auth/refresh')
      .then(response => {
        const token = response.data?.accessToken;
        if (typeof token !== 'string' || !token) return null;
        setAccessToken(token);
        return token;
      })
      .catch(() => {
        setAccessToken(null);
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

async function retryAfterUnauthorized(error: AxiosError) {
  const config = error.config as
    (InternalAxiosRequestConfig & { __tceRetried?: boolean }) | undefined;
  const url = config?.url ?? '';
  const isAuthEntryPoint =
    /\/auth\/(login|refresh|oauth\/token|oauth\/authorize|mfa\/login|mfa\/recovery|passkey\/login)/.test(
      url
    );
  if (error.response?.status !== 401 || !config || config.__tceRetried || isAuthEntryPoint) {
    throw error;
  }
  config.__tceRetried = true;
  const token = await refreshForRetry();
  if (!token) throw error;
  config.headers.Authorization = `Bearer ${token}`;
  return axios(config);
}

api.interceptors.response.use(response => response, retryAfterUnauthorized);
authClient.interceptors.response.use(response => response, retryAfterUnauthorized);

authClient.interceptors.request.use(config => {
  attachAccessToken(config);
  if (typeof document === 'undefined') return config;
  const csrf = document.cookie
    .split('; ')
    .find(value => value.startsWith('__Secure-microfe_csrf='))
    ?.split('=')
    .slice(1)
    .join('=');
  const method = String(config.method ?? 'get').toUpperCase();
  if (csrf && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method))
    config.headers['x-csrf-token'] = decodeURIComponent(csrf);
  return config;
});

export const authApi = {
  oauthToken: (code: string, codeVerifier: string) =>
    authClient.post('/auth/oauth/token', {
      code,
      clientId: 'tce-dashboard',
      redirectUri: 'https://tce.mrcute.space/auth/callback',
      codeVerifier,
    }),

  status: () => authClient.get('/auth/status'),
  login: async (email: string, password: string) => {
    const response = await authClient.post('/auth/login', { email, password });
    if (typeof response.data?.accessToken === 'string') setAccessToken(response.data.accessToken);
    return response;
  },
  mfaLogin: async (userId: string, code: string) => {
    const response = await authClient.post('/auth/mfa/login', { userId, code });
    if (typeof response.data?.accessToken === 'string') setAccessToken(response.data.accessToken);
    return response;
  },
  recovery: (userId: string, code: string) =>
    authClient.post('/auth/mfa/recovery', { userId, code }),
  me: () => authClient.get('/auth/me'),
  refresh: async () => {
    const response = await authClient.post('/auth/refresh');
    if (typeof response.data?.accessToken === 'string') setAccessToken(response.data.accessToken);
    return response;
  },
  logout: () => authClient.post('/auth/logout'),
  passkeyLoginOptions: () => authClient.post('/auth/passkey/login/options'),
  passkeyLoginVerify: async (response: unknown) => {
    const result = await authClient.post('/auth/passkey/login/verify', response);
    if (typeof result.data?.accessToken === 'string') setAccessToken(result.data.accessToken);
    return result;
  },
  passkeyRegisterOptions: () => authClient.post('/auth/passkey/register/options'),
  passkeyRegisterVerify: (response: unknown) =>
    authClient.post('/auth/passkey/register/verify', response),
};
export const passkeyApi = {
  list: () => authClient.get('/auth/passkeys'),
  rename: (id: string, friendlyName: string) =>
    authClient.patch(`/auth/passkeys/${encodeURIComponent(id)}`, { friendlyName }),
  remove: (id: string) => authClient.delete(`/auth/passkeys/${encodeURIComponent(id)}`),
};
export const dashboardApi = {
  all: (status?: string, signal?: AbortSignal) =>
    api.get('/dashboard', { params: status ? { status } : undefined, signal }),
  account: () => api.get('/dashboard/account'),
  positions: () => api.get('/dashboard/positions'),
  marketPrices: (symbols: string[], signal?: AbortSignal) =>
    api.get('/dashboard/market-prices', {
      params: { symbols: symbols.join(',') },
      signal,
    }),
  priceHistory: (symbol: string, days = 365, signal?: AbortSignal) =>
    api.get('/dashboard/price-history', { params: { symbol, days }, signal }),
  orders: () => api.get('/dashboard/orders'),
  pools: (status?: string) =>
    api.get('/dashboard/pools', { params: status ? { status } : undefined }),
  nextPositions: () => api.get('/dashboard/next-positions'),
  dreCampaigns: () => api.get('/dre/dashboard/campaigns'),
  promotePool: (poolEntryId: string, body?: { entry?: number; quantity?: number }) =>
    api.post(`/dashboard/pools/${encodeURIComponent(poolEntryId)}/promote`, body ?? {}),
  returnNextPositionToPool: (candidateId: string) =>
    api.post(`/dashboard/next-positions/${encodeURIComponent(candidateId)}/return-to-pool`),
  strategy: () => api.get('/dashboard/strategy'),
  sources: () => api.get('/dashboard/sources'),
  engines: (signal?: AbortSignal) => api.get('/dashboard/engines', { signal }),
  engineRuntime: (signal?: AbortSignal) => api.get('/dashboard/engine-runtime', { signal }),
  setEngineStatus: (engineId: string, status: 'ACTIVE' | 'INACTIVE') =>
    api.patch(`/dashboard/engines/${engineId}/status`, { status }),
  engineConfig: (signal?: AbortSignal) => api.get('/dashboard/engine-config', { signal }),
  setEngineConfig: (config: Record<string, unknown>) =>
    api.patch('/dashboard/engine-config', { config }),
};
export const platformApi = {
  credentials: (signal?: AbortSignal) => api.get('/platform/credentials', { signal }),
  save: (provider: string, environment: string, credentials: Record<string, unknown>) =>
    api.post(`/platform/credentials/${provider}`, { environment, credentials }),
  remove: (provider: string, environment: string) =>
    api.delete(`/platform/credentials/${provider}`, { data: { environment } }),
  binanceTest: (environment: string) =>
    api.post('/platform/credentials/binance/test', { environment }),
  binanceOrder: (body: Record<string, unknown>) =>
    api.post('/platform/credentials/binance/order', body),
  binanceTp: (body: Record<string, unknown>) => api.post('/platform/credentials/binance/tp', body),
  binanceSl: (body: Record<string, unknown>) => api.post('/platform/credentials/binance/sl', body),
  binanceClose: (body: Record<string, unknown>) =>
    api.post('/platform/credentials/binance/close', body),
  geminiTest: (body: { environment: string; credentials: { apiKey: string; text: string } }) =>
    api.post('/platform/credentials/gemini/test', body),
  telegramBots: (signal?: AbortSignal) => api.get('/platform/telegram/bots', { signal }),
  telegramSave: (body: { token: string; chatId?: string; environment?: string; name?: string }) =>
    api.post('/platform/telegram/save', body),
  telegramTest: (token: string) => api.post('/platform/telegram/test', { token }),
  telegramPause: (body: { environment?: string; name?: string }) =>
    api.post('/platform/telegram/pause', body),
  telegramResume: (body: { environment?: string; name?: string }) =>
    api.post('/platform/telegram/resume', body),
  telegramRemove: (body: { environment?: string; name?: string }) =>
    api.delete('/platform/telegram', { data: body }),
  telegramDebugAssignments: (signal?: AbortSignal) =>
    api.get('/platform/telegram/debug/assignments', { signal }),
  telegramAssignDebug: (body: {
    telegramCredentialId: string;
    serviceName: string;
    minLevel?: 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';
    enabled?: boolean;
  }) => api.post('/platform/telegram/debug/assignments', body),
  telegramUnassignDebug: (id: string) => api.delete(`/platform/telegram/debug/assignments/${id}`),
  ssiOtp: (body: Record<string, unknown>) =>
    api.post('/platform/credentials/ssi/request-otp', body),
  ssiApprove: (body: Record<string, unknown>) =>
    api.post('/platform/credentials/ssi/approve', body),
  ssiTest: (body: Record<string, unknown>) => api.post('/platform/credentials/ssi/test', body),
  ssiSaveTested: (body: Record<string, unknown>) =>
    api.post('/platform/credentials/ssi/save-tested', body),
  ssiSave: (environment: string, credentials: Record<string, unknown>) =>
    encryptCredentialPayload({ environment, credentials }).then(payload =>
      api.post('/platform/credentials/ssi/save', payload)
    ),
  ssiCurrent: (body: Record<string, unknown>) =>
    api.post('/platform/credentials/ssi/current', body),
  ssiSync: (body: Record<string, unknown>) => api.post('/platform/credentials/ssi/sync', body),
  ssiMarketPriceSync: () => api.post('/platform/credentials/ssi/sync-market-price'),
  ssiOrder: (body: {
    environment?: string;
    accountNo?: string;
    symbol: string;
    side: 'BUY' | 'SELL';
    quantity: number;
    orderType: 'LO' | 'MTL' | 'MP' | 'ATO' | 'ATC' | 'MOK' | 'MAK' | 'PLO';
    price?: number;
    clientRequestId?: string;
  }) => api.post('/platform/credentials/ssi/order', body),
  fastApiConfig: () => api.get('/platform/config/fastapi'),
  saveFastApi: (body: Record<string, string>) => api.post('/platform/config/fastapi', body),
  binanceXauConfig: (signal?: AbortSignal) => api.get('/tce/engine/binance/config', { signal }),
  saveBinanceXauConfig: (body: Record<string, unknown>) =>
    api.patch('/tce/engine/binance/config', body),
  binanceXauPositions: (environment = 'production', signal?: AbortSignal) =>
    api.get('/tce/engine/binance/positions', {
      headers: { 'x-environment': environment },
      signal,
    }),
  binanceXauOrders: (environment = 'production') =>
    api.get('/tce/engine/binance/orders', { headers: { 'x-environment': environment } }),
};
export const stocksApi = {
  events: (limit = 500, upcoming = true, month?: string | null) =>
    api.get('/stock-events', { params: { limit, upcoming, month } }),
  cronConfig: () => api.get('/stock-events/cron/config'),
};
export const systemUpdatesApi = {
  config: () => api.get<{ ok: boolean; vapidPublicKey: string }>('/tce/system-updates/config'),
  latest: () => api.get('/tce/system-updates/latest'),
  subscribe: (subscription: PushSubscriptionJSON) =>
    api.post('/tce/system-updates/subscription', subscription),
  unsubscribe: (endpoint: string) =>
    api.delete('/tce/system-updates/subscription', { data: { endpoint } }),
};
