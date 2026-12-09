export type TeamMember = { id: string; name: string; role: string; bio: string | null };
export type TeamRow = TeamMember & { sort_order: number; published: boolean; updated_at: string };

export type TeamResult = { ok: true; members: TeamMember[] } | { ok: false };

export const TEAM_TAG = 'team';

/**
 * Published team members for the public /about page. Plain REST with the publishable key (no cookies), so the
 * page can stay static; RLS only returns published rows to anon. Saving in /admin/team revalidates this tag.
 */
export async function getPublishedTeam(): Promise<TeamResult> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return { ok: false };
  try {
    const res = await fetch(
      `${url}/rest/v1/team_members?select=id,name,role,bio&published=eq.true&order=sort_order.asc,created_at.asc`,
      {
        headers: { apikey: key, Authorization: `Bearer ${key}` },
        next: { revalidate: 300, tags: [TEAM_TAG] },
        signal: AbortSignal.timeout(10000),
      }
    );
    if (!res.ok) return { ok: false };
    return { ok: true, members: (await res.json()) as TeamMember[] };
  } catch {
    return { ok: false };
  }
}

export function initials(name: string) {
  const parts = name
    .replace(/^(mr|mrs|ms|dr)\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
