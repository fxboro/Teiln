import { createClient, SupabaseClient } from '@supabase/supabase-js';

function isAllowedSupabaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch {
    return false;
  }
}

const readEnvironmentCredentials = () => {
  const envUrl = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) || '';
  const envKey = (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY) || '';
  const url = envUrl.trim();
  const anonKey = envKey.trim();
  const isConfigured = Boolean(url && anonKey && !anonKey.includes('your-supabase-anon-key') && isAllowedSupabaseUrl(url));

  return {
    url,
    anonKey,
    isConfigured,
    source: isConfigured ? 'env' : 'none' as 'env' | 'none',
  };
};

const currentConfig = readEnvironmentCredentials();

export const isSupabaseConfigured = currentConfig.isConfigured;

export const supabase: SupabaseClient | null = isSupabaseConfigured 
  ? createClient(currentConfig.url, currentConfig.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
      }
    })
  : null;

export function getSupabaseConfig() {
  return readEnvironmentCredentials();
}

export interface SupabaseHealthCheckResult {
  isConfigured: boolean;
  isReachable: boolean;
  authWorking: boolean;
  databaseWorking: boolean;
  latencyMs: number;
  message: string;
  error?: string;
  url?: string;
}

export async function testSupabaseConnection(
  testUrl?: string, 
  testKey?: string
): Promise<SupabaseHealthCheckResult> {
  const config = readEnvironmentCredentials();
  const targetUrl = (testUrl || config.url || '').trim();
  const targetKey = (testKey || config.anonKey || '').trim();

  if (!targetUrl || !targetKey || !isAllowedSupabaseUrl(targetUrl) || targetKey.includes('your-supabase-anon-key')) {
    return {
      isConfigured: false,
      isReachable: false,
      authWorking: false,
      databaseWorking: false,
      latencyMs: 0,
      message: 'Supabase credentials are not configured. Currently using local secure SHA-256 authentication.',
      url: targetUrl,
    };
  }

  const startTime = performance.now();
  try {
    const testClient = createClient(targetUrl, targetKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      }
    });

    // 1. Test Auth Endpoint
    const { error: authError } = await testClient.auth.getSession();
    const latencyMs = Math.round(performance.now() - startTime);

    if (authError && authError.status && authError.status >= 500) {
      return {
        isConfigured: true,
        isReachable: false,
        authWorking: false,
        databaseWorking: false,
        latencyMs,
        message: `Supabase server error: ${authError.message}`,
        error: authError.message,
        url: targetUrl,
      };
    }

    // 2. Test Database Endpoint
    const { error: dbError } = await testClient.from('profiles').select('id').limit(1);
    const dbWorking = !dbError || !dbError.message.includes('relation "public.profiles" does not exist');

    return {
      isConfigured: true,
      isReachable: true,
      authWorking: true,
      databaseWorking: dbWorking,
      latencyMs,
      message: dbWorking 
        ? `Successfully connected! Supabase Auth and Database responding (${latencyMs}ms latency).`
        : `Supabase Auth is working! Database schema is managed with versioned Supabase CLI migrations.`,
      error: dbError?.message,
      url: targetUrl,
    };
  } catch (err: any) {
    const latencyMs = Math.round(performance.now() - startTime);
    return {
      isConfigured: true,
      isReachable: false,
      authWorking: false,
      databaseWorking: false,
      latencyMs,
      message: `Failed to connect to Supabase: ${err?.message || 'Network error'}`,
      error: err?.message,
      url: targetUrl,
    };
  }
}

export interface SupabaseAuthVerificationResult {
  configured: boolean;
  url: string;
  hasSession: boolean;
  hasUser: boolean;
  user: {
    id: string;
    email?: string;
    role?: string;
    isAnonymous?: boolean;
    createdAt?: string;
    lastSignInAt?: string;
  } | null;
  token: {
    present: boolean;
    type?: string;
    expiresAt?: string;
    expiresInSeconds?: number;
    isExpired: boolean;
    expiresInText: string;
    claims?: Record<string, any>;
  };
  persistence: {
    storageActive: boolean;
    storageKeysFound: string[];
    persistsInLocalStorage: boolean;
    storedDataValid: boolean;
  };
  serverValidation: {
    success: boolean;
    latencyMs: number;
    serverError?: string;
    statusCode?: number;
    verifiedUserId?: string;
  };
  statusSummary: 
    | 'AUTHENTICATED_AND_VALIDATED' 
    | 'SESSION_EXPIRED' 
    | 'UNAUTHENTICATED' 
    | 'SERVER_VALIDATION_FAILED' 
    | 'NOT_CONFIGURED';
  timestamp: string;
  logs: string[];
}

function decodeJwtPayload(token: string): Record<string, any> | null {
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = decodeURIComponent(
      atob(base64)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

/**
 * Diagnostic utility function to verify Supabase authentication status and session persistence.
 * Validates local session presence, JWT expiration claims, localStorage persistence,
 * and calls the Supabase Auth server (/auth/v1/user) to cryptographically validate the token.
 */
export async function verifySupabaseAuthStatus(): Promise<SupabaseAuthVerificationResult> {
  const logs: string[] = [];
  const addLog = (msg: string) => {
    logs.push(msg);
  };

  const config = readEnvironmentCredentials();
  addLog(`[Config Check] Supabase configured: ${config.isConfigured} (Source: ${config.source})`);

  if (!config.isConfigured || !supabase) {
    addLog('[Config Check] Supabase client is not configured.');
    return {
      configured: false,
      url: config.url || '',
      hasSession: false,
      hasUser: false,
      user: null,
      token: {
        present: false,
        isExpired: true,
        expiresInText: 'No token',
      },
      persistence: {
        storageActive: typeof localStorage !== 'undefined',
        storageKeysFound: [],
        persistsInLocalStorage: false,
        storedDataValid: false,
      },
      serverValidation: {
        success: false,
        latencyMs: 0,
        serverError: 'Supabase client not initialized or credentials missing',
      },
      statusSummary: 'NOT_CONFIGURED',
      timestamp: new Date().toISOString(),
      logs,
    };
  }

  // 1. Check localStorage Persistence
  const storageKeysFound: string[] = [];
  let storedDataValid = false;
  if (typeof localStorage !== 'undefined') {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('sb-') || key.includes('supabase.auth.token'))) {
        storageKeysFound.push(key);
        try {
          const raw = localStorage.getItem(key);
          if (raw && (raw.includes('access_token') || raw.includes('user'))) {
            storedDataValid = true;
          }
        } catch {}
      }
    }
  }
  addLog(`[Persistence Check] Stored Supabase auth keys: [${storageKeysFound.join(', ') || 'none'}]`);

  // 2. Query In-Memory / Active Session
  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  if (sessionError) {
    addLog(`[Session Error] Failed to retrieve session: ${sessionError.message}`);
  }

  const session = sessionData?.session;
  const accessToken = session?.access_token || '';
  const hasSession = Boolean(session && accessToken);
  addLog(`[Session Check] Session active: ${hasSession}`);

  // 3. Token Claims & Expiry Inspection
  let claims: Record<string, any> | undefined = undefined;
  let isExpired = true;
  let expiresInSeconds: number | undefined = undefined;
  let expiresInText = 'No active token';

  if (accessToken) {
    const decoded = decodeJwtPayload(accessToken);
    if (decoded) {
      claims = decoded;
      const exp = decoded.exp ? decoded.exp * 1000 : 0;
      const now = Date.now();
      isExpired = exp <= now;
      expiresInSeconds = Math.round((exp - now) / 1000);

      if (isExpired) {
        const expiredAgoSec = Math.abs(expiresInSeconds);
        expiresInText = `Expired ${Math.round(expiredAgoSec / 60)} minutes ago`;
      } else {
        const mins = Math.floor(expiresInSeconds / 60);
        const secs = expiresInSeconds % 60;
        expiresInText = `${mins}m ${secs}s remaining`;
      }
      addLog(`[Token Check] JWT valid: ${!isExpired} (${expiresInText}). Subject: ${decoded.sub}`);
    }
  }

  // 4. Server-Side Token Validation via Supabase Auth API
  let serverValidationSuccess = false;
  let serverLatencyMs = 0;
  let serverError: string | undefined = undefined;
  let verifiedUserId: string | undefined = undefined;

  if (hasSession && !isExpired) {
    const start = performance.now();
    try {
      const { data: userData, error: userError } = await supabase.auth.getUser();
      serverLatencyMs = Math.round(performance.now() - start);

      if (userError) {
        serverError = userError.message;
        addLog(`[Server Validation] ❌ Supabase Auth server rejected token: ${userError.message} (${serverLatencyMs}ms)`);
      } else if (userData?.user) {
        serverValidationSuccess = true;
        verifiedUserId = userData.user.id;
        addLog(`[Server Validation] ✓ Token cryptographically validated by Supabase Auth server (${serverLatencyMs}ms). User ID: ${verifiedUserId}`);
      }
    } catch (err: any) {
      serverLatencyMs = Math.round(performance.now() - start);
      serverError = err?.message || 'Network error during server validation';
      addLog(`[Server Validation] ❌ Exception validating token with server: ${serverError}`);
    }
  } else if (!hasSession) {
    addLog('[Server Validation] Skipped (No active session to validate)');
  } else if (isExpired) {
    addLog('[Server Validation] Skipped (Token is expired)');
  }

  // Determine overall status
  let statusSummary: SupabaseAuthVerificationResult['statusSummary'] = 'UNAUTHENTICATED';
  if (!hasSession) {
    statusSummary = 'UNAUTHENTICATED';
  } else if (isExpired) {
    statusSummary = 'SESSION_EXPIRED';
  } else if (serverValidationSuccess) {
    statusSummary = 'AUTHENTICATED_AND_VALIDATED';
  } else {
    statusSummary = 'SERVER_VALIDATION_FAILED';
  }

  const result: SupabaseAuthVerificationResult = {
    configured: true,
    url: config.url,
    hasSession,
    hasUser: Boolean(session?.user),
    user: session?.user ? {
      id: session.user.id,
      email: session.user.email,
      role: session.user.role,
      isAnonymous: Boolean(session.user.is_anonymous),
      createdAt: session.user.created_at,
      lastSignInAt: session.user.last_sign_in_at,
    } : null,
    token: {
      present: Boolean(accessToken),
      type: session?.token_type,
      expiresAt: session?.expires_at ? new Date(session.expires_at * 1000).toISOString() : undefined,
      expiresInSeconds,
      isExpired,
      expiresInText,
      claims,
    },
    persistence: {
      storageActive: typeof localStorage !== 'undefined',
      storageKeysFound,
      persistsInLocalStorage: storageKeysFound.length > 0,
      storedDataValid,
    },
    serverValidation: {
      success: serverValidationSuccess,
      latencyMs: serverLatencyMs,
      serverError,
      verifiedUserId,
    },
    statusSummary,
    timestamp: new Date().toISOString(),
    logs,
  };

  // Log structured diagnostic summary to console
  if (typeof console !== 'undefined' && console.groupCollapsed) {
    console.groupCollapsed(
      `🔍 [Teiln Supabase Auth Diagnostics] Status: %c${statusSummary}`,
      statusSummary === 'AUTHENTICATED_AND_VALIDATED' 
        ? 'color: #10b981; font-weight: bold;' 
        : statusSummary === 'UNAUTHENTICATED' 
        ? 'color: #94a3b8; font-weight: bold;' 
        : 'color: #f59e0b; font-weight: bold;'
    );
    console.log('Timestamp:', result.timestamp);
    console.log('Supabase URL:', result.url);
    console.log('Session Present:', result.hasSession);
    console.log('User:', result.user);
    console.log('Token Status:', result.token);
    console.log('Storage Persistence:', result.persistence);
    console.log('Server Validation (Auth API):', result.serverValidation);
    console.log('Execution Logs:\n' + result.logs.join('\n'));
    console.groupEnd();
  }

  return result;
}

/**
 * Manually trigger token refresh with Supabase Auth server
 */
export async function refreshSupabaseToken(): Promise<{ success: boolean; error?: string; session?: any }> {
  if (!supabase || !isSupabaseConfigured) {
    return { success: false, error: 'Supabase is not configured' };
  }

  try {
    const { data, error } = await supabase.auth.refreshSession();
    if (error) {
      console.warn('❌ [Teiln Supabase Auth] Token refresh error:', error.message);
      return { success: false, error: error.message };
    }
    console.info('🔄 [Teiln Supabase Auth] Token refreshed successfully:', data.session?.user?.id);
    return { success: true, session: data.session };
  } catch (err: any) {
    return { success: false, error: err?.message || 'Token refresh failed' };
  }
}

// Expose diagnostic tool to window for easy browser DevTools execution
if (typeof window !== 'undefined') {
  (window as any).verifySupabaseAuth = verifySupabaseAuthStatus;
  (window as any).__teilnVerifySupabaseAuth = verifySupabaseAuthStatus;
  (window as any).refreshSupabaseToken = refreshSupabaseToken;
}
