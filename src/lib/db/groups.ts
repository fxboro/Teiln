import type { CurrencyCode, Group } from '../../types';
import { assertUuid, requireSupabaseClient } from './client';
import { mapGroupRow } from './mappers';

export interface CreatedGroup {
  group: Group;
  inviteToken: string;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function loadGroup(groupId: string): Promise<Group> {
  const client = requireSupabaseClient();
  const { data, error } = await client
    .from('groups')
    .select('*')
    .eq('id', groupId)
    .single();

  if (error) throw new Error(`Failed to load group: ${error.message}`);
  return mapGroupRow(data);
}

export async function createGroup(input: {
  name: string;
  description?: string;
  baseCurrency: CurrencyCode;
  budgetLimitCents?: number | null;
  categoryIcon?: string;
}): Promise<CreatedGroup> {
  const client = requireSupabaseClient();
  const { data, error } = await client.rpc('create_group', {
    p_name: input.name,
    p_base_currency: input.baseCurrency,
    p_description: input.description ?? null,
    p_budget_limit_cents: input.budgetLimitCents ?? null,
    p_category_icon: input.categoryIcon ?? 'receipt',
  });

  if (error) throw new Error(`Failed to create group: ${error.message}`);
  const row = Array.isArray(data) ? data[0] : data;
  if (!isObject(row) || typeof row.group_id !== 'string' || typeof row.invite_token !== 'string') {
    throw new Error('Supabase returned an invalid create_group response');
  }
  assertUuid(row.group_id, 'group_id');

  return {
    group: await loadGroup(row.group_id),
    inviteToken: row.invite_token,
  };
}

export async function joinGroupByInvite(rawToken: string): Promise<Group> {
  const client = requireSupabaseClient();
  if (!/^[0-9a-f]{32}$/i.test(rawToken)) {
    throw new Error('Invite token is invalid');
  }

  const { data: groupId, error } = await client.rpc('join_group', {
    p_raw_token: rawToken,
  });
  if (error) throw new Error(`Failed to join group: ${error.message}`);
  if (typeof groupId !== 'string') {
    throw new Error('Supabase returned an invalid join_group response');
  }
  assertUuid(groupId, 'group_id');

  return loadGroup(groupId);
}

export async function rotateGroupInvite(groupId: string): Promise<string> {
  assertUuid(groupId, 'groupId');
  const client = requireSupabaseClient();
  const { data, error } = await client.rpc('rotate_invite', {
    p_group_id: groupId,
  });

  if (error) throw new Error(`Failed to rotate invite: ${error.message}`);
  if (typeof data !== 'string' || !/^[0-9a-f]{32}$/i.test(data)) {
    throw new Error('Supabase returned an invalid invite token');
  }
  return data;
}
