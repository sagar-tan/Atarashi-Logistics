/**
 * Push notifications through the Expo push service.
 *
 * A push is only a nudge: the apps still poll the API, which stays the source of truth. So sending is
 * fire-and-forget from the routes, and a failure here never fails the request that caused it.
 */
import type { PushApp, PushTokenRepo } from '../store/push-tokens.js';

export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_BATCH = 100;

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  /** Kept to a type and an id: never names, phone numbers or codes. */
  data: { type: string; booking_id?: string };
  sound?: 'default';
  priority?: 'default' | 'high';
  channelId?: string;
}

/** One result per message, in order. */
export type PushTicket = { status: 'ok' } | { status: 'error'; message?: string; details?: { error?: string } };

export interface PushSender {
  send(messages: PushMessage[]): Promise<PushTicket[]>;
}

export class ExpoPushSender implements PushSender {
  constructor(
    private readonly accessToken: string | null = null,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    const tickets: PushTicket[] = [];
    for (let i = 0; i < messages.length; i += EXPO_BATCH) {
      const batch = messages.slice(i, i + EXPO_BATCH);
      const res = await this.fetchImpl(EXPO_PUSH_URL, {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
        },
        body: JSON.stringify(batch),
      });
      if (!res.ok) throw new Error(`Expo push failed: HTTP ${res.status}`);
      const body = (await res.json()) as { data?: PushTicket[] };
      tickets.push(...(body.data ?? batch.map(() => ({ status: 'error' as const, message: 'No ticket' }))));
    }
    return tickets;
  }
}

/** Android channel the apps create at start-up (see each app's lib/push.ts). */
export const ANDROID_CHANNEL = 'bookings';

export interface Notification {
  title: string;
  body: string;
  data: PushMessage['data'];
}

interface Logger {
  warn(obj: unknown, msg?: string): void;
}

export class Notifier {
  private readonly pending = new Set<Promise<void>>();

  constructor(
    private readonly tokens: PushTokenRepo,
    private readonly sender: PushSender,
    private readonly log: Logger
  ) {}

  /**
   * Queues a push to these users' devices of one app and returns at once. Errors are logged, never thrown:
   * the booking change that triggered the push has already happened.
   */
  notify(userIds: string[], app: PushApp, n: Notification): void {
    const ids = [...new Set(userIds.filter(Boolean))];
    if (ids.length === 0) return;
    this.run(() => this.deliver(ids, app, n));
  }

  /** Runs push-related work in the background, tracked by idle(); errors are logged. */
  run(work: () => Promise<void>): void {
    const p = Promise.resolve()
      .then(work)
      .catch((err) => this.log.warn({ err }, 'push notification failed'));
    this.pending.add(p);
    void p.finally(() => this.pending.delete(p));
  }

  /** Waits for every queued push. For tests and graceful shutdown. */
  async idle(): Promise<void> {
    while (this.pending.size > 0) await Promise.all(this.pending);
  }

  private async deliver(userIds: string[], app: PushApp, n: Notification) {
    const rows = await this.tokens.list(userIds, app);
    if (rows.length === 0) return;
    const messages: PushMessage[] = rows.map((r) => ({
      to: r.token,
      title: n.title,
      body: n.body,
      data: n.data,
      sound: 'default',
      priority: 'high',
      channelId: ANDROID_CHANNEL,
    }));
    const tickets = await this.sender.send(messages);
    // Uninstalled apps and revoked permissions: forget the token so we stop sending to it.
    const dead = tickets.flatMap((t, i) => (t.status === 'error' && t.details?.error === 'DeviceNotRegistered' ? [messages[i].to] : []));
    if (dead.length > 0) await this.tokens.remove(dead);
  }
}
