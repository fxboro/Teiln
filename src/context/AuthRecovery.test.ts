import React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext';

const mocks = vi.hoisted(() => ({
  callback: undefined as ((event: string, session: object | null) => void) | undefined,
  updateUser: vi.fn(),
  signUp: vi.fn(),
  profile: vi.fn(async () => ({ data: { id: 'user-id', email: 'user@example.com', full_name: 'User', created_at: '2026-01-01' } })),
}));

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  testSupabaseConnection: vi.fn(),
  verifySupabaseAuthStatus: vi.fn(),
  supabase: {
    auth: {
      onAuthStateChange: (callback: typeof mocks.callback) => {
        mocks.callback = callback;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      },
      updateUser: mocks.updateUser,
      signUp: mocks.signUp,
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: mocks.profile,
        }),
      }),
    }),
  },
}));

vi.mock('../lib/authSecurity', () => ({
  hashPassword: vi.fn(),
  generateSalt: vi.fn(),
  saveUserCredential: vi.fn(),
  verifyUserPassword: vi.fn(),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
  vi.useRealTimers();
  mocks.callback = undefined;
});

describe('Supabase authentication', () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(AuthProvider, null, children);

  it('defers profile requests until the auth callback has returned', async () => {
    vi.useFakeTimers();
    renderHook(() => useAuth(), { wrapper });
    const session = { user: { id: 'user-id' }, access_token: 'token' };
    act(() => {
      expect(mocks.callback?.('PASSWORD_RECOVERY', session)).toBeUndefined();
      expect(mocks.profile).not.toHaveBeenCalled();
    });
    await act(async () => { await vi.runAllTimersAsync(); });
    expect(mocks.profile).toHaveBeenCalledOnce();
  });

  it('only updates a password after a recovery event and consumes that authorization', async () => {
    mocks.updateUser.mockResolvedValue({ error: null });
    const { result } = renderHook(() => useAuth(), { wrapper });
    let response: Awaited<ReturnType<typeof result.current.resetPassword>>;
    await act(async () => { response = await result.current.resetPassword('new-password'); });
    expect(response!).toMatchObject({ success: false });
    expect(mocks.updateUser).not.toHaveBeenCalled();

    await act(async () => {
      await mocks.callback?.('PASSWORD_RECOVERY', { user: { id: 'user-id' }, access_token: 'token' });
    });
    expect(result.current.isRecoverySession).toBe(true);
    await act(async () => { response = await result.current.resetPassword('new-password'); });
    expect(response!).toMatchObject({ success: true });
    expect(mocks.updateUser).toHaveBeenCalledWith({ password: 'new-password' });
    expect(result.current.isRecoverySession).toBe(false);
    await act(async () => { response = await result.current.resetPassword('another-password'); });
    expect(response!).toMatchObject({ success: false });
    expect(mocks.updateUser).toHaveBeenCalledTimes(1);
  });

  it('reports signup requiring email confirmation without claiming a session', async () => {
    mocks.signUp.mockResolvedValue({ data: { user: { id: 'user-id' }, session: null }, error: null });
    const { result } = renderHook(() => useAuth(), { wrapper });
    let response: Awaited<ReturnType<typeof result.current.register>>;
    await act(async () => { response = await result.current.register('user@example.com', 'User', 'password'); });
    expect(response!).toMatchObject({ success: true, requiresEmailConfirmation: true });
    expect(result.current.currentUser).toBeNull();
  });

  it('clears recovery authorization if a new sign-in occurs', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    const session = { user: { id: 'user-id' }, access_token: 'token' };
    await act(async () => { await mocks.callback?.('PASSWORD_RECOVERY', session); });
    expect(result.current.isRecoverySession).toBe(true);
    await act(async () => { await mocks.callback?.('SIGNED_IN', session); });
    expect(result.current.isRecoverySession).toBe(false);
    let response: Awaited<ReturnType<typeof result.current.resetPassword>>;
    await act(async () => { response = await result.current.resetPassword('new-password'); });
    expect(response!).toMatchObject({ success: false });
    expect(mocks.updateUser).not.toHaveBeenCalled();
  });
});
