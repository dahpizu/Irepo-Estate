import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { AlertCircle, KeyRound, Printer, X } from 'lucide-react'
import { supabase } from '../lib/supabase'

// Shows, issues and revokes one resident's gate access code.
// Only central admins and the resident's zone admin can open this;
// the database enforces the same rule.
export default function AccessCodeModal({ resident, onClose, notify }) {
  const [activeCode, setActiveCode] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const isApproved = resident.rawStatus === 'approved'

  useEffect(() => {
    let cancelled = false

    async function loadCode() {
      const { data, error: loadError } = await supabase
        .from('resident_access_codes')
        .select('code, issued_at')
        .eq('resident_id', resident.id)
        .eq('status', 'active')
        .maybeSingle()

      if (cancelled) return
      if (loadError) setError(loadError.message)
      setActiveCode(data || null)
      setLoading(false)
    }

    loadCode()
    return () => {
      cancelled = true
    }
  }, [resident.id])

  async function issueCode() {
    if (activeCode && !window.confirm(
      `Issue a new code for ${resident.name}? Their current code ${activeCode.code} will stop working immediately.`
    )) return

    setBusy(true)
    setError('')
    const { data, error: issueError } = await supabase.rpc('issue_resident_access_code', {
      p_resident_id: resident.id
    })
    setBusy(false)

    if (issueError) {
      setError(issueError.message)
      return
    }

    const row = Array.isArray(data) ? data[0] : data
    setActiveCode({ code: row.access_code, issued_at: row.code_issued_at })
    notify(`Access code issued for ${resident.name}.`)
  }

  async function revokeCode() {
    const reason = window.prompt(
      `Cancel ${resident.name}'s access code ${activeCode.code}?\n\nOptional reason (e.g. lost card, moved out):`,
      ''
    )
    if (reason === null) return

    setBusy(true)
    setError('')
    const { error: revokeError } = await supabase.rpc('revoke_resident_access_code', {
      p_resident_id: resident.id,
      p_reason: reason
    })
    setBusy(false)

    if (revokeError) {
      setError(revokeError.message)
      return
    }

    setActiveCode(null)
    notify(`Access code cancelled for ${resident.name}.`)
  }

  return (
    <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <section className="modal access-modal" role="dialog" aria-modal="true" aria-labelledby="access-code-title">
        <div className="modal-heading">
          <div>
            <span className="eyebrow">GATE ACCESS CODE</span>
            <h2 id="access-code-title">{resident.name}</h2>
            <p>{resident.role} · {resident.property} · {resident.zone}</p>
          </div>
          <button type="button" className="icon-button" onClick={onClose} aria-label="Close"><X size={19} /></button>
        </div>

        {loading ? (
          <div className="empty-state"><p>Loading access code…</p></div>
        ) : activeCode ? (
          <div className="access-card" id="printable-access-card">
            <div className="access-card-header">
              <strong>IREPO ESTATE</strong>
              <span>Resident access card</span>
            </div>
            <QRCodeSVG value={activeCode.code} size={168} level="M" marginSize={1} />
            <div className="access-code-value">{activeCode.code}</div>
            <div className="access-card-name">{resident.name}</div>
            <div className="access-card-meta">{resident.property} · {resident.zone}</div>
            <div className="access-card-meta">Issued {new Date(activeCode.issued_at).toLocaleDateString()}</div>
            <div className="access-card-note">Show this code at the estate gate. Do not share it.</div>
          </div>
        ) : (
          <div className="empty-state">
            <KeyRound size={26} />
            <p>No active access code</p>
            <span>{isApproved ? 'Issue a code to give this resident gate access.' : 'Only approved residents can receive an access code.'}</span>
          </div>
        )}

        {error && <div className="modal-note access-error"><AlertCircle size={15} /> {error}</div>}

        <div className="modal-actions">
          {activeCode && <button type="button" className="button button-secondary" disabled={busy} onClick={revokeCode}>Cancel code</button>}
          {activeCode && <button type="button" className="button button-secondary" onClick={() => window.print()}><Printer size={15} /> Print card</button>}
          {isApproved && !loading && (
            <button type="button" className="button button-primary" disabled={busy} onClick={issueCode}>
              <KeyRound size={15} /> {busy ? 'Working…' : activeCode ? 'Issue new code' : 'Issue code'}
            </button>
          )}
        </div>
      </section>
    </div>
  )
}
