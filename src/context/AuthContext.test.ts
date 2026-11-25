import React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext';

vi.mock('../lib/supabase', () => ({
  supabase: null,
  isSupabaseConfigured: false,
  testSupabaseConnection: vi.fn(),
  verifySupabaseAuthStatus: vi.fn(),
}));

vi.mock('../lib/authSecurity', () => ({
  hashPassword: vi.fn(),
  generateSalt: vi.fn(),
  saveUserCredential: vi.fn(),
  verifyUserPassword: vi.fn().mockResolvedValue(false),
}));

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.clearAllMocks();
});

describe('local prototype authentication', () => {
  const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(AuthProvider, null, children);

  it('does not claim to send a magic link or sign in locally', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    let response: Awaited<ReturnType<typeof result.current.sendMagicLink>>;
    await act(async () => { response = await result.current.sendMagicLink('person@example.com'); });
    expect(response!).toMatchObject({ success: false });
    expect(result.current.currentUser).toBeNull();
  });

  it('rejects password recovery without a verified recovery session', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    let requested: Awaited<ReturnType<typeof result.current.requestPasswordReset>>;
    let reset: Awaited<ReturnType<typeof result.current.resetPassword>>;
    await act(async () => {
      requested = await result.current.requestPasswordReset('person@example.com');
      reset = await result.current.resetPassword('new-password');
    });
    expect(requested!).toMatchObject({ success: false });
    expect(reset!).toMatchObject({ success: false });
    expect(result.current.currentUser).toBeNull();
    expect(localStorage.getItem('teiln_password_resets')).toBeNull();
  });

  it('rejects a known account when no valid credential exists', async () => {
    const { result } = renderHook(() => useAuth(), { wrapper });
    let response: Awaited<ReturnType<typeof result.current.login>>;
    await act(async () => { response = await result.current.login('alex@teiln.app', 'arbitrary-password'); });
    expect(response!).toMatchObject({ success: false });
    expect(result.current.currentUser).toBeNull();
  });
});
