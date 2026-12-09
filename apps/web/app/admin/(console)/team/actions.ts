'use server';

import { revalidatePath, revalidateTag } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { TEAM_TAG } from '@/lib/team';

export type TeamActionState = { error?: string; saved?: number };

/** The signed-in user's client, after confirming the admin role. RLS on team_members checks the role again. */
async function adminClient() {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return null;
  const { data: roles } = await supabase.from('user_roles').select('role').eq('user_id', auth.user.id);
  return (roles ?? []).some((r: { role: string }) => r.role === 'admin') ? supabase : null;
}

function refresh() {
  revalidateTag(TEAM_TAG);
  revalidatePath('/about');
  revalidatePath('/admin/team');
}

export async function saveMember(_prev: TeamActionState, form: FormData): Promise<TeamActionState> {
  const supabase = await adminClient();
  if (!supabase) return { error: 'Only admins can edit the team.' };

  const id = String(form.get('id') ?? '');
  const name = String(form.get('name') ?? '').trim();
  const role = String(form.get('role') ?? '').trim();
  const bio = String(form.get('bio') ?? '').trim();
  const sortOrder = Number(form.get('sort_order') ?? 100);
  const published = form.get('published') === 'on';

  if (name.length < 2 || name.length > 80) return { error: 'Name must be 2 to 80 characters.' };
  if (role.length < 2 || role.length > 120) return { error: 'Role must be 2 to 120 characters.' };
  if (bio.length > 600) return { error: 'Bio can be at most 600 characters.' };
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) return { error: 'Order must be a whole number from 0 to 10000.' };

  const values = { name, role, bio: bio || null, sort_order: sortOrder, published };
  const { error } = id
    ? await supabase.from('team_members').update(values).eq('id', id)
    : await supabase.from('team_members').insert(values);
  if (error) return { error: `Could not save: ${error.message}` };

  refresh();
  return { saved: Date.now() };
}

export async function deleteMember(_prev: TeamActionState, form: FormData): Promise<TeamActionState> {
  const supabase = await adminClient();
  if (!supabase) return { error: 'Only admins can edit the team.' };
  const id = String(form.get('id') ?? '');
  if (!id) return { error: 'Missing member.' };
  const { error } = await supabase.from('team_members').delete().eq('id', id);
  if (error) return { error: `Could not delete: ${error.message}` };
  refresh();
  return { saved: Date.now() };
}
