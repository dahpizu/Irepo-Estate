import { useState } from 'react'
import { Car, CheckCircle2, House, UserRound, X } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Empty } from './RecordDisplay'

const kinds = {
  residents: { label: 'Person', icon: UserRound },
  households: { label: 'Household', icon: House },
  vehicles: { label: 'Vehicle', icon: Car }
}

const reviewable = ['draft', 'pending_zone', 'pending_central']

// Approve or reject census people, households and vehicles.
// Zone admins see their own zone; central admins see every zone.
// The database enforces the same rule.
export default function CensusReviewQueue({ items, currentRole, currentZoneId, onReviewed, onResidentLogin, notify }) {
  const [busyId, setBusyId] = useState('')

  const canReview = item =>
    currentRole === 'central_admin' ||
    (currentRole === 'zone_admin' && item.zoneId === currentZoneId)

  const queue = items.filter(item => reviewable.includes(item.rawStatus) && canReview(item))

  async function review(item, decision) {
    const nextStatus = decision === 'approve' ? 'approved' : 'rejected'
    if (decision === 'reject' && !window.confirm(`Reject ${item.title}?`)) return

    setBusyId(item.key)
    const { data, error } = await supabase
      .from(item.kind)
      .update({ status: nextStatus })
      .eq('id', item.id)
      .in('status', reviewable)
      .select('id, status')
      .maybeSingle()
    setBusyId('')

    if (error) return notify(`Review failed: ${error.message}`)
    if (!data) return notify('Nothing was updated. Refresh and try again.')

    onReviewed(item.kind, item.id, data.status)
    notify(`${item.title} ${nextStatus}.`)

    // Approved people get a sign-in account straight away.
    if (item.kind === 'residents' && data.status === 'approved') {
      setBusyId(item.key)
      const { data: login, error: loginError } = await supabase.functions.invoke('resident-login', {
        body: { resident_id: item.id }
      })
      setBusyId('')
      if (loginError) {
        let detail = loginError.message
        try {
          detail = (await loginError.context?.json())?.error || detail
        } catch {
          // Keep the general message.
        }
        notify(`${item.title} is approved, but their sign-in wasn't created: ${detail} Use Get sign-in password on their record to try again.`)
        return
      }
      onResidentLogin?.(item.id, login)
    }
  }

  return (
    <section className="panel data-panel">
      <div className="panel-heading">
        <div>
          <h2>People, households and vehicles</h2>
          <p>Census records waiting for an administrator's decision. Approved people can be issued a gate access code.</p>
        </div>
        <span className="count-pill">{queue.length} pending</span>
      </div>

      {queue.length === 0 ? <Empty /> : (
        <div className="approval-page-list">
          {queue.map(item => {
            const Icon = kinds[item.kind].icon
            return (
              <div className="approval-page-row" key={item.key}>
                <div className="approval-icon"><Icon size={18} /></div>
                <div className="approval-info">
                  <strong>{item.title}</strong>
                  <span>{kinds[item.kind].label} · {item.detail} · {item.zone}</span>
                </div>
                <button type="button" className="button button-secondary" disabled={busyId === item.key} onClick={() => review(item, 'reject')}><X size={15} /> Reject</button>
                <button type="button" className="button button-primary" disabled={busyId === item.key} onClick={() => review(item, 'approve')}><CheckCircle2 size={15} /> Approve</button>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
