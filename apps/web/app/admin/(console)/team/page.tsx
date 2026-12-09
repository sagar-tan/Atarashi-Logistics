import { TeamEditor } from '@/components/admin/TeamEditor';
import { createClient } from '@/lib/supabase/server';
import type { TeamRow } from '@/lib/team';

export default async function Page() {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('team_members')
    .select('id,name,role,bio,sort_order,published,updated_at')
    .order('sort_order', { ascending: true })
    .order('created_at', { ascending: true });

  return (
    <div className="page-content">
      <div className="welcome-row">
        <div>
          <div className="date-line">WEBSITE</div>
          <h1>Team</h1>
          <p>People shown on the public About page. Only published members appear there, in order (lowest first).</p>
        </div>
        <a className="text-link" href="/about" target="_blank" rel="noreferrer">
          View About page <span>↗</span>
        </a>
      </div>
      {error ? (
        <div className="form-error">Could not load the team: {error.message}</div>
      ) : (
        <TeamEditor rows={(data ?? []) as TeamRow[]} />
      )}
    </div>
  );
}
