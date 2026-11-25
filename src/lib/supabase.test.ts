import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  localStorage.clear();
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('Supabase configuration', () => {
  it('uses only build-time environment values, ignoring legacy localStorage credentials', async () => {
    localStorage.setItem('teiln_supabase_url', 'https://attacker.example');
    localStorage.setItem('teiln_supabase_anon_key', 'legacy-key');
    vi.stubEnv('VITE_SUPABASE_URL', 'https://project.supabase.co');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'public-anon-key');
    vi.resetModules();

    const { getSupabaseConfig } = await import('./supabase');

    expect(getSupabaseConfig()).toMatchObject({
      url: 'https://project.supabase.co',
      anonKey: 'public-anon-key',
      isConfigured: true,
      source: 'env',
    });
  });

  it('does not configure Supabase from legacy localStorage credentials alone', async () => {
    localStorage.setItem('teiln_supabase_url', 'https://attacker.example');
    localStorage.setItem('teiln_supabase_anon_key', 'legacy-key');
    vi.stubEnv('VITE_SUPABASE_URL', '');
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
    vi.resetModules();

    const { getSupabaseConfig } = await import('./supabase');

    expect(getSupabaseConfig()).toMatchObject({
      isConfigured: false,
      source: 'none',
    });
  });
});
