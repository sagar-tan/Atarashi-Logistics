import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '@/context/AuthContext';
import {
  createSavedAddress,
  deleteSavedAddress,
  listSavedAddresses,
  type NewSavedAddress,
  type SavedAddress,
} from '@/lib/saved-addresses';

/** The signed-in customer's address book. Empty and idle when signed out. */
export function useSavedAddresses() {
  const { session } = useAuth();
  const userId = session?.user.id ?? null;
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (!userId) {
      setAddresses([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      setAddresses(await listSavedAddresses());
    } catch {
      setError("We couldn't load your saved addresses. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const save = useCallback(async (input: NewSavedAddress) => {
    const created = await createSavedAddress(input);
    setAddresses((prev) => [created, ...prev]);
    return created;
  }, []);

  const remove = useCallback(async (id: string) => {
    await deleteSavedAddress(id);
    setAddresses((prev) => prev.filter((a) => a.id !== id));
  }, []);

  return { addresses, loading, error, refresh, save, remove, signedIn: Boolean(userId) };
}
