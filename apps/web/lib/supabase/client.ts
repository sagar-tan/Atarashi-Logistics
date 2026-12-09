import { createBrowserClient } from '@supabase/ssr';

/** Browser Supabase client. Publishable key only; the session lives in cookies so the server can read it. */
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!
  );
}
