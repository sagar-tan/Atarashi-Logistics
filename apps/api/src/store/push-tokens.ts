/**
 * Expo push tokens (public.push_tokens). Written only by the API.
 *
 * Pushes target (user_id, app): a driver usually also holds the customer role and may have both apps on
 * one phone, so a driver push must never reach their customer-app token, and the reverse.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export type PushApp = 'customer' | 'driver';
export type PushPlatform = 'android' | 'ios';

export interface PushTokenRecord {
  token: string;
  user_id: string;
  app: PushApp;
  platform: PushPlatform;
  updated_at: string;
}

export interface PushTokenRepo {
  /** Saves the token for this user and app. A token already held by another user moves to this one. */
  upsert(record: PushTokenRecord): Promise<void>;
  /** Removes the token only when it belongs to this user (sign-out). */
  removeForUser(userId: string, token: string): Promise<void>;
  /** Removes a token Expo reported as no longer registered. */
  remove(tokens: string[]): Promise<void>;
  /** Tokens of these users for one app. */
  list(userIds: string[], app: PushApp): Promise<PushTokenRecord[]>;
}

export class MemoryPushTokenRepo implements PushTokenRepo {
  readonly rows = new Map<string, PushTokenRecord>();

  async upsert(record: PushTokenRecord) {
    this.rows.set(record.token, { ...record });
  }

  async removeForUser(userId: string, token: string) {
    if (this.rows.get(token)?.user_id === userId) this.rows.delete(token);
  }

  async remove(tokens: string[]) {
    for (const t of tokens) this.rows.delete(t);
  }

  async list(userIds: string[], app: PushApp) {
    const wanted = new Set(userIds);
    return [...this.rows.values()].filter((r) => wanted.has(r.user_id) && r.app === app).map((r) => ({ ...r }));
  }
}

export class SupabasePushTokenRepo implements PushTokenRepo {
  constructor(private readonly db: SupabaseClient) {}

  async upsert(r: PushTokenRecord) {
    const { error } = await this.db
      .from('push_tokens')
      .upsert({ token: r.token, user_id: r.user_id, app: r.app, platform: r.platform, updated_at: r.updated_at }, { onConflict: 'token' });
    if (error) throw new Error(`push token save failed: ${error.message}`);
  }

  async removeForUser(userId: string, token: string) {
    const { error } = await this.db.from('push_tokens').delete().eq('token', token).eq('user_id', userId);
    if (error) throw new Error(`push token delete failed: ${error.message}`);
  }

  async remove(tokens: string[]) {
    if (tokens.length === 0) return;
    const { error } = await this.db.from('push_tokens').delete().in('token', tokens);
    if (error) throw new Error(`push token delete failed: ${error.message}`);
  }

  async list(userIds: string[], app: PushApp) {
    if (userIds.length === 0) return [];
    const { data, error } = await this.db
      .from('push_tokens')
      .select('token,user_id,app,platform,updated_at')
      .in('user_id', userIds)
      .eq('app', app);
    if (error) throw new Error(`push token list failed: ${error.message}`);
    return (data ?? []) as PushTokenRecord[];
  }
}
