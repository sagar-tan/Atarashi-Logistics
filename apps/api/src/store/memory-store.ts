import crypto from 'node:crypto';

export interface WalletOrderRecord {
  order_id: string;
  amount_paise: number;
  currency: string;
  user_id: string;
  status: 'created' | 'paid';
  payment_id: string | null;
  created_at: string;
}

export interface WalletLedgerEntry {
  id: string;
  user_id: string;
  amount_paise: number;
  entry_type: 'credit' | 'debit' | 'refund' | 'commission' | 'settlement';
  idempotency_key: string;
  created_at: string;
}

export interface UserProfileRecord {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  account_type: 'personal' | 'business';
  company_name: string | null;
  gstin: string | null;
  city: string | null;
  default_address: string | null;
  default_pincode: string | null;
  preferred_vehicle: 'bike' | 'auto' | 'car' | 'pickup';
  onboarding_completed: boolean;
  account_status: 'active' | 'inactive' | 'banned';
  created_at: string;
  updated_at: string;
}

/** Wallet orders, ledger and profiles for tests and local runs. Bookings live in store/bookings.ts. */
export class MemoryStore {
  private walletOrders: Map<string, WalletOrderRecord> = new Map();
  private walletLedger: Map<string, WalletLedgerEntry> = new Map();
  private profiles: Map<string, UserProfileRecord> = new Map();

  public createWalletOrder(
    userId: string,
    orderId: string,
    amountPaise: number,
    currency: string = 'INR'
  ): WalletOrderRecord {
    const record: WalletOrderRecord = {
      order_id: orderId,
      amount_paise: amountPaise,
      currency,
      user_id: userId,
      status: 'created',
      payment_id: null,
      created_at: new Date().toISOString(),
    };
    this.walletOrders.set(orderId, record);
    return record;
  }

  public getWalletOrder(orderId: string): WalletOrderRecord | undefined {
    return this.walletOrders.get(orderId);
  }

  /** Marks an order paid by the given payment. No-op for unknown orders. */
  public markWalletOrderPaid(orderId: string, paymentId: string): void {
    const order = this.walletOrders.get(orderId);
    if (!order) return;
    order.status = 'paid';
    order.payment_id = paymentId;
  }

  public topupWallet(
    userId: string,
    amountPaise: number,
    idempotencyKey: string = `topup_${crypto.randomUUID()}`
  ): WalletLedgerEntry {
    // Idempotent: a repeated key returns the original entry instead of crediting twice.
    for (const existing of this.walletLedger.values()) {
      if (existing.idempotency_key === idempotencyKey) return existing;
    }
    const entry: WalletLedgerEntry = {
      id: crypto.randomUUID(),
      user_id: userId,
      amount_paise: amountPaise,
      entry_type: 'credit',
      idempotency_key: idempotencyKey,
      created_at: new Date().toISOString(),
    };
    this.walletLedger.set(entry.id, entry);
    return entry;
  }

  /**
   * Generic ledger write (debits negative, refunds positive). Idempotent on the key, like topupWallet.
   * Used by in-memory wallet payments and refunds for bookings.
   */
  public recordLedgerEntry(
    userId: string,
    amountPaise: number,
    entryType: WalletLedgerEntry['entry_type'],
    idempotencyKey: string
  ): WalletLedgerEntry {
    for (const existing of this.walletLedger.values()) {
      if (existing.idempotency_key === idempotencyKey) return existing;
    }
    const entry: WalletLedgerEntry = {
      id: crypto.randomUUID(),
      user_id: userId,
      amount_paise: amountPaise,
      entry_type: entryType,
      idempotency_key: idempotencyKey,
      created_at: new Date().toISOString(),
    };
    this.walletLedger.set(entry.id, entry);
    return entry;
  }

  public getWalletEntries(userId: string): WalletLedgerEntry[] {
    return Array.from(this.walletLedger.values()).filter((e) => e.user_id === userId);
  }

  public getProfile(userId: string): UserProfileRecord | undefined {
    return this.profiles.get(userId);
  }

  public findProfileByPhone(phone: string): UserProfileRecord | undefined {
    const cleanPhone = phone.replace(/[^\d+]/g, '');
    for (const p of this.profiles.values()) {
      if (p.phone && p.phone.replace(/[^\d+]/g, '') === cleanPhone) {
        return p;
      }
    }
    return undefined;
  }

  public upsertProfile(userId: string, data: Partial<UserProfileRecord>): UserProfileRecord {
    const existing = this.profiles.get(userId);
    const now = new Date().toISOString();
    const updated: UserProfileRecord = {
      id: userId,
      full_name: data.full_name !== undefined ? data.full_name : existing?.full_name ?? null,
      email: data.email !== undefined ? data.email : existing?.email ?? null,
      phone: data.phone !== undefined ? data.phone : existing?.phone ?? null,
      account_type: data.account_type ?? existing?.account_type ?? 'personal',
      company_name: data.company_name !== undefined ? data.company_name : existing?.company_name ?? null,
      gstin: data.gstin !== undefined ? data.gstin : existing?.gstin ?? null,
      city: data.city !== undefined ? data.city : existing?.city ?? null,
      default_address: data.default_address !== undefined ? data.default_address : existing?.default_address ?? null,
      default_pincode: data.default_pincode !== undefined ? data.default_pincode : existing?.default_pincode ?? null,
      preferred_vehicle: data.preferred_vehicle ?? existing?.preferred_vehicle ?? 'bike',
      onboarding_completed: data.onboarding_completed ?? existing?.onboarding_completed ?? false,
      account_status: data.account_status ?? existing?.account_status ?? 'active',
      created_at: existing?.created_at ?? now,
      updated_at: now,
    };
    this.profiles.set(userId, updated);
    return updated;
  }

  public reset(): void {
    this.walletOrders.clear();
    this.walletLedger.clear();
    this.profiles.clear();
  }
}

export const defaultStore = new MemoryStore();
