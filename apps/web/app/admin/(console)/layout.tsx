import { redirect } from 'next/navigation';
import { AdminShell, NoAccess } from '@/components/admin/AdminShell';
import { createClient } from '@/lib/supabase/server';

// Always per-request: the role check must never be cached.
export const dynamic = 'force-dynamic';

/**
 * Every console page: a verified session (middleware) AND the admin role from user_roles, read with the
 * user's own session so RLS only returns their rows. The API re-checks the role on every call.
 */
export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  if (!user) redirect('/admin/login');

  const { data: roles } = await supabase.from('user_roles').select('role').eq('user_id', user.id);
  const isAdmin = (roles ?? []).some((r: { role: string }) => r.role === 'admin');
  const email = user.email ?? user.phone ?? 'Admin';
  if (!isAdmin) return <NoAccess email={email} />;

  return <AdminShell email={email}>{children}</AdminShell>;
}
