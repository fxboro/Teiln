import { randomUUID } from 'node:crypto';
import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.SUPABASE_TEST_URL;
const anonKey = process.env.SUPABASE_TEST_ANON_KEY;
const serviceKey = process.env.SUPABASE_TEST_SERVICE_ROLE_KEY;

if (!url || !anonKey || !serviceKey) {
  throw new Error('SUPABASE_TEST_URL, SUPABASE_TEST_ANON_KEY and SUPABASE_TEST_SERVICE_ROLE_KEY are required');
}

const parsedUrl = new URL(url);
if (parsedUrl.protocol !== 'http:' || parsedUrl.hostname !== '127.0.0.1' || parsedUrl.port !== '54321') {
  throw new Error('Integration tests may only run against the local Supabase stack at 127.0.0.1:54321');
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, serviceKey, options);
const alice = createClient(url, anonKey, options);
const bob = createClient(url, anonKey, options);
const userIds: string[] = [];
const groupIds: string[] = [];
let channel: RealtimeChannel | undefined;

async function createTestUser(client: SupabaseClient): Promise<string> {
  const email = `integration-${randomUUID()}@example.test`;
  const password = randomUUID();
  const created = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.error) throw created.error;
  if (!created.data.user) throw new Error('Test user creation returned no user');
  userIds.push(created.data.user.id);
  const signedIn = await client.auth.signInWithPassword({ email, password });
  if (signedIn.error) throw signedIn.error;
  return created.data.user.id;
}

describe('local two-user collaboration', () => {
  let aliceId: string;

  beforeAll(async () => {
    aliceId = await createTestUser(alice);
    await createTestUser(bob);
  });

  afterAll(async () => {
    const cleanupErrors: string[] = [];
    if (channel) {
      const result = await bob.removeChannel(channel);
      if (result !== 'ok') cleanupErrors.push(`Realtime cleanup returned ${result}`);
    }
    for (const id of groupIds) {
      const { error } = await admin.from('groups').delete().eq('id', id);
      if (error) cleanupErrors.push(`Group cleanup failed: ${error.message}`);
    }
    for (const id of userIds) {
      const { error } = await admin.auth.admin.deleteUser(id);
      if (error) cleanupErrors.push(`User cleanup failed: ${error.message}`);
    }
    if (cleanupErrors.length) throw new Error(cleanupErrors.join('; '));
  });

  it('isolates non-members and delivers a persisted expense to an invited member', async () => {
    const created = await alice.rpc('create_group', { p_name: 'Integration group', p_base_currency: 'EUR' });
    if (created.error) throw created.error;
    const group = created.data?.[0];
    if (!group || typeof group.group_id !== 'string' || typeof group.invite_token !== 'string') {
      throw new Error('create_group returned an invalid response');
    }
    groupIds.push(group.group_id);

    const beforeJoin = await bob.from('groups').select('id').eq('id', group.group_id);
    if (beforeJoin.error) throw beforeJoin.error;
    expect(beforeJoin.data).toHaveLength(0);

    const joined = await bob.rpc('join_group', { p_raw_token: group.invite_token });
    if (joined.error) throw joined.error;
    expect(joined.data).toBe(group.group_id);

    const privateGroup = await alice.rpc('create_group', { p_name: 'Private group', p_base_currency: 'EUR' });
    if (privateGroup.error) throw privateGroup.error;
    const privateGroupId = privateGroup.data?.[0]?.group_id;
    if (typeof privateGroupId !== 'string') throw new Error('create_group returned an invalid group id');
    groupIds.push(privateGroupId);

    const privateRead = await bob.from('groups').select('id').eq('id', privateGroupId);
    if (privateRead.error) throw privateRead.error;
    expect(privateRead.data).toHaveLength(0);
    const privateWrite = await bob.rpc('create_expense_with_splits', {
      p_group_id: privateGroupId,
      p_title: 'Unauthorized expense',
      p_amount_cents: 100,
      p_currency: 'EUR',
      p_category: 'other',
      p_paid_by_user_id: aliceId,
      p_date: '2026-01-01',
      p_splits: [{ user_id: aliceId, amount_cents: 100, split_type: 'equal' }],
    });
    expect(privateWrite.error?.code).toBe('42501');

    let resolveEvent: (id: string) => void = () => {};
    const received = new Promise<string>((resolve) => { resolveEvent = resolve; });
    channel = bob.channel(`integration-${randomUUID()}`)
      .on('postgres_changes', {
        event: 'INSERT', schema: 'public', table: 'expenses', filter: `group_id=eq.${group.group_id}`,
      }, (payload) => {
        if (typeof payload.new.id === 'string') resolveEvent(payload.new.id);
      });

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Realtime subscription timed out')), 10000);
      channel!.subscribe((status, error) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timeout);
          resolve();
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          clearTimeout(timeout);
          reject(error ?? new Error(`Realtime subscription ${status}`));
        }
      });
    });

    const expense = await alice.rpc('create_expense_with_splits', {
      p_group_id: group.group_id,
      p_title: 'Integration expense',
      p_amount_cents: 100,
      p_currency: 'EUR',
      p_category: 'other',
      p_paid_by_user_id: aliceId,
      p_date: '2026-01-01',
      p_splits: [{ user_id: aliceId, amount_cents: 100, split_type: 'equal' }],
    });
    if (expense.error) throw expense.error;
    expect(typeof expense.data).toBe('string');
    const eventId = await new Promise<string>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Realtime expense event timed out')), 5000);
      received.then((id) => {
        clearTimeout(timeout);
        resolve(id);
      });
    });
    expect(eventId).toBe(expense.data);

    const persisted = await bob.from('expenses').select('id, amount_cents').eq('id', expense.data).single();
    if (persisted.error) throw persisted.error;
    expect(persisted.data).toMatchObject({ id: expense.data, amount_cents: 100 });

    const session = await bob.auth.getSession();
    if (session.error) throw session.error;
    if (!session.data.session) throw new Error('Invited user has no session');
    const reloaded = createClient(url, anonKey, options);
    const restored = await reloaded.auth.setSession({
      access_token: session.data.session.access_token,
      refresh_token: session.data.session.refresh_token,
    });
    if (restored.error) throw restored.error;
    const afterReload = await reloaded.from('expenses').select('id, amount_cents').eq('id', expense.data).single();
    if (afterReload.error) throw afterReload.error;
    expect(afterReload.data).toMatchObject({ id: expense.data, amount_cents: 100 });
  });
});
