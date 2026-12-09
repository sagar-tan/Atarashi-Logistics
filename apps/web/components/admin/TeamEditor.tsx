'use client';

import { useActionState, useState } from 'react';
import { deleteMember, saveMember, type TeamActionState } from '@/app/admin/(console)/team/actions';
import type { TeamRow } from '@/lib/team';

export function TeamEditor({ rows }: { rows: TeamRow[] }) {
  const [selected, setSelected] = useState<string | 'new'>(rows[0]?.id ?? 'new');
  const current = rows.find((r) => r.id === selected) ?? null;

  return (
    <div className="review-layout">
      <div className="panel review-list">
        {rows.length === 0 && (
          <div className="review-empty">
            <strong>No team members yet</strong>
            <p>Add the first person. The team block stays hidden on the website until someone is published.</p>
          </div>
        )}
        {rows.map((r) => (
          <button key={r.id} className={`review-row${r.id === selected ? ' selected' : ''}`} onClick={() => setSelected(r.id)}>
            <span>
              <strong>{r.name}</strong>
              <small className="no-caps">{r.role}</small>
            </span>
            <span className={`status-chip ${r.published ? 'approved' : ''}`}>{r.published ? 'Published' : 'Draft'}</span>
          </button>
        ))}
        <div style={{ padding: 6 }}>
          <button className="outline-button" onClick={() => setSelected('new')}>
            + Add a member
          </button>
        </div>
      </div>
      {/* key remounts the form so its fields reset to the selected row */}
      <MemberForm key={current?.id ?? 'new'} row={current} onDeleted={() => setSelected('new')} />
    </div>
  );
}

function MemberForm({ row, onDeleted }: { row: TeamRow | null; onDeleted: () => void }) {
  const [state, save, saving] = useActionState<TeamActionState, FormData>(saveMember, {});
  const [delState, remove, deleting] = useActionState<TeamActionState, FormData>(async (prev, form) => {
    const res = await deleteMember(prev, form);
    if (!res.error) onDeleted();
    return res;
  }, {});
  const error = state.error ?? delState.error;

  return (
    <div className="panel">
      <div className="panel-heading">
        <div>
          <h2>{row ? 'Edit member' : 'New member'}</h2>
          <p>{row ? `Last changed ${new Date(row.updated_at).toLocaleString('en-IN')}` : 'Saved as a draft unless you tick Published.'}</p>
        </div>
      </div>
      <form action={save} className="team-form">
        {row && <input type="hidden" name="id" value={row.id} />}
        <label>
          Name
          <input name="name" required minLength={2} maxLength={80} defaultValue={row?.name ?? ''} />
        </label>
        <label>
          Role
          <input name="role" required minLength={2} maxLength={120} defaultValue={row?.role ?? ''} placeholder="e.g. Founder & Managing Director" />
        </label>
        <label className="wide">
          Short bio (optional)
          <textarea name="bio" rows={4} maxLength={600} defaultValue={row?.bio ?? ''} />
        </label>
        <label>
          Order
          <input name="sort_order" type="number" min={0} max={10000} step={1} defaultValue={row?.sort_order ?? 100} />
        </label>
        <label className="check">
          <input name="published" type="checkbox" defaultChecked={row?.published ?? false} /> Published on the website
        </label>
        {error && <div className="form-error wide">{error}</div>}
        {!error && state.saved && <div className="hint wide">Saved. The About page updates within a minute.</div>}
        <div className="review-buttons wide">
          <button className="primary-button" disabled={saving}>
            {saving ? 'Saving…' : row ? 'Save changes' : 'Add member'}
          </button>
        </div>
      </form>
      {row && (
        <form
          action={remove}
          className="review-buttons"
          style={{ marginTop: 10 }}
          onSubmit={(e) => {
            if (!confirm(`Remove ${row.name} from the team? This cannot be undone.`)) e.preventDefault();
          }}
        >
          <input type="hidden" name="id" value={row.id} />
          <button className="danger-button" disabled={deleting}>
            {deleting ? 'Removing…' : 'Remove'}
          </button>
        </form>
      )}
    </div>
  );
}
