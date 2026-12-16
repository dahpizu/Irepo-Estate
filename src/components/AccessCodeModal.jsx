import { useEffect, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { AlertCircle, KeyRound, Printer, Smartphone, Ticket, X } from 'lucide-react'
import { formatPhone } from '../lib/phone'
import { supabase } from '../lib/supabase'

// Shows, issues and revokes one resident's gate access code.
// Only central admins and the resident's zone admin can open this;
// the database enforces the same rule.
export default function AccessCodeModal({ resident, onClose, notify, onAccountReady }) {
  const [activeCode, setActiveCode] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [signIn, setSignIn] = useState(null)
  const [hasAccount, setHasAccount] = useState(Boolean(resident.hasPortalAccount))
  const [showVisitorForm, setShowVisitorForm] = useState(false)
  const isApproved = resident.rawStatus === 'approved'

  // Creates the resident's sign-in, or gives them a new temporary password.
  async function getSignInPassword() {
    if (hasAccount && !window.confirm(
      `Give ${resident.name} a new temporary password? Their current password will stop working.`
    )) return

    setBusy(true)
    setError('')
    const { data, error: loginError } = await supabase.functions.invoke('resident-login', {
      body: { resident_id: resident.id, reset: hasAccount }
    })
    setBusy(false)

    if (loginError) {
      let detail = loginError.message
      try {
        detail = (await loginError.context?.json())?.error || detail
      } catch {
        // Keep the general message.
      }
      setError(detail)
      return
    }
    if (data?.status === 'no_phone') {
      setError(data.message)
      return
    }
    setHasAccount(true)
    onAccountReady?.(resident.id)
    setSignIn(data)
  }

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

        {isApproved && !loading && (
          <div className="portal-box">
            <div className="portal-box-head">
              <Smartphone size={18} />
              <div>
                <strong>Resident sign-in</strong>
                <span>{hasAccount ? 'Has an account. They sign in with their phone number.' : 'No sign-in yet.'}</span>
              </div>
            </div>
            {signIn?.temporary_password ? (
              <div className="portal-activation">
                <span>TEMPORARY PASSWORD</span>
                <div className="access-code-value">{signIn.temporary_password}</div>
                <p>
                  Give this to {resident.name} in person. They sign in with their phone <strong>{formatPhone(signIn.phone)}</strong> and
                  this password, then choose their own. It is shown only once.
                </p>
              </div>
            ) : signIn?.status === 'shared' ? (
              <p className="portal-note">{resident.name} shares a phone number with {signIn.holder_name}, so they use {signIn.holder_name}'s sign-in. Both homes show in that account.</p>
            ) : (
              <button type="button" className="button button-secondary" disabled={busy} onClick={getSignInPassword}>
                {hasAccount ? 'New temporary password (forgot password)' : 'Get sign-in password'}
              </button>
            )}
          </div>
        )}

        {isApproved && !loading && (
          <div className="portal-box">
            <div className="portal-box-head">
              <Ticket size={18} />
              <div>
                <strong>Visitor code for this resident</strong>
                <span>For residents without a smartphone. Read the code to them, or to their visitor.</span>
              </div>
            </div>
            {showVisitorForm
              ? <OfficeVisitorForm resident={resident} notify={notify} onDone={() => setShowVisitorForm(false)} />
              : <button type="button" className="button button-secondary" onClick={() => setShowVisitorForm(true)}>Create visitor code</button>}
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

const visitWindows = {
  today: () => { const end = new Date(); end.setHours(23, 59, 0, 0); return [new Date(), end] },
  tomorrow: () => {
    const start = new Date(); start.setDate(start.getDate() + 1); start.setHours(0, 0, 0, 0)
    const end = new Date(start); end.setHours(23, 59, 0, 0)
    return [start, end]
  },
  week: () => { const end = new Date(); end.setDate(end.getDate() + 7); return [new Date(), end] }
}

function OfficeVisitorForm({ resident, notify, onDone }) {
  const [name, setName] = useState('')
  const [people, setPeople] = useState(1)
  const [when, setWhen] = useState('today')
  const [singleUse, setSingleUse] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [created, setCreated] = useState(null)

  async function submit(event) {
    event.preventDefault()
    setError('')
    const [from, until] = visitWindows[when]()
    setBusy(true)
    const { data, error: createError } = await supabase.rpc('create_visitor_invitation', {
      p_resident_id: resident.id,
      p_visitor_name: name,
      p_valid_from: from.toISOString(),
      p_valid_until: until.toISOString(),
      p_single_use: singleUse,
      p_party_size: Number(people) || 1
    })
    setBusy(false)
    if (createError) return setError(createError.message)
    const row = Array.isArray(data) ? data[0] : data
    setCreated({ code: row.visitor_code, until: row.valid_until })
    notify(`Visitor code created for ${name.trim()}.`)
  }

  if (created) {
    return (
      <div className="portal-activation">
        <span>VISITOR CODE</span>
        <div className="access-code-value">{created.code}</div>
        <p>
          For {name.trim()}{Number(people) > 1 ? ` and their group (${people} people)` : ''}, visiting {resident.name}.
          Valid until {new Date(created.until).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.
          {singleUse ? ' Works for one entry.' : ' Works for several entries.'}
        </p>
        <button type="button" className="button button-secondary" onClick={onDone}>Done</button>
      </div>
    )
  }

  return (
    <form className="office-visitor-form" onSubmit={submit}>
      <label>Visitor's name *
        <input required minLength={2} maxLength={80} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Tunde Bakare" />
      </label>
      <label>Number of people
        <input type="number" min={1} max={30} value={people} onChange={e => setPeople(e.target.value)} />
      </label>
      <label>When
        <select value={when} onChange={e => setWhen(e.target.value)}>
          <option value="today">Today</option>
          <option value="tomorrow">Tomorrow</option>
          <option value="week">Next 7 days</option>
        </select>
      </label>
      <label>Entry
        <select value={singleUse ? 'single' : 'multiple'} onChange={e => setSingleUse(e.target.value === 'single')}>
          <option value="single">One entry (the group arrives together)</option>
          <option value="multiple">Several entries (they come and go)</option>
        </select>
      </label>
      {error && <div className="modal-note access-error"><AlertCircle size={15} /> {error}</div>}
      <div className="office-visitor-actions">
        <button type="button" className="button button-secondary" onClick={onDone}>Cancel</button>
        <button type="submit" className="button button-primary" disabled={busy}>{busy ? 'Creating…' : 'Create code'}</button>
      </div>
    </form>
  )
}
