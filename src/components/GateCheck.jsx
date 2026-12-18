import { useEffect, useRef, useState } from 'react'
import { CheckCircle2, ShieldAlert, ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'

const roleLabels = {
  landlord: 'Landlord',
  tenant: 'Tenant',
  owner: 'Shop owner',
  family_member: 'Resident',
  staff: 'Staff',
  other: 'Other'
}

function formatTime(value) {
  return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

// Security officer workspace: check a resident's access code at the gate.
export default function GateCheck({ officerName }) {
  const [code, setCode] = useState('')
  const [gateType, setGateType] = useState('pedestrian')
  const [direction, setDirection] = useState('entry')
  const [checking, setChecking] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [recent, setRecent] = useState([])
  const [recentRefresh, setRecentRefresh] = useState(0)
  const inputRef = useRef(null)

  useEffect(() => {
    let cancelled = false

    async function loadRecent() {
      const { data: authData } = await supabase.auth.getUser()
      if (cancelled || !authData?.user) return

      const { data } = await supabase
        .from('gate_access_logs')
        .select('id, occurred_at, gate_type, direction, result, notes')
        .eq('security_officer_id', authData.user.id)
        .order('occurred_at', { ascending: false })
        .limit(8)

      if (!cancelled) setRecent(data || [])
    }

    loadRecent()
    return () => {
      cancelled = true
    }
  }, [recentRefresh])

  async function checkCode(event) {
    event.preventDefault()
    if (!code.trim()) return

    setChecking(true)
    setError('')
    setResult(null)

    const { data, error: checkError } = await supabase.rpc('verify_access_code', {
      p_code: code,
      p_gate_type: gateType,
      p_direction: direction
    })

    setChecking(false)

    if (checkError) {
      setError(checkError.message)
      return
    }

    setResult(Array.isArray(data) ? data[0] : data)
    setCode('')
    setRecentRefresh(value => value + 1)
    inputRef.current?.focus()
  }

  const allowed = result?.decision === 'allowed'
  const isVisitor = result?.entry_type === 'visitor'

  return (
    <section className="panel data-panel">
      <div className="panel-heading">
        <div>
          <h2>Gate check</h2>
          <p>Welcome, {officerName || 'Security Officer'}. Enter the code from a resident's pass or a visitor's phone.</p>
        </div>
        <span className="count-pill">Security role</span>
      </div>

      <form className="gate-form" onSubmit={checkCode}>
        <input
          ref={inputRef}
          className="gate-code-input"
          value={code}
          onChange={e => setCode(e.target.value.toUpperCase())}
          placeholder="e.g. K7P4M2"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck="false"
          maxLength={10}
          aria-label="Access code"
          autoFocus
        />
        <div className="gate-options">
          <div className="segmented" role="group" aria-label="Gate">
            <button type="button" className={gateType === 'pedestrian' ? 'active' : ''} onClick={() => setGateType('pedestrian')}>Pedestrian</button>
            <button type="button" className={gateType === 'vehicle' ? 'active' : ''} onClick={() => setGateType('vehicle')}>Vehicle</button>
          </div>
          <div className="segmented" role="group" aria-label="Direction">
            <button type="button" className={direction === 'entry' ? 'active' : ''} onClick={() => setDirection('entry')}>Entry</button>
            <button type="button" className={direction === 'exit' ? 'active' : ''} onClick={() => setDirection('exit')}>Exit</button>
          </div>
        </div>
        <button type="submit" className="button button-primary gate-submit" disabled={checking || !code.trim()}>
          <ShieldCheck size={16} /> {checking ? 'Checking…' : 'Check code'}
        </button>
      </form>

      {error && <div className="gate-result denied"><ShieldAlert size={30} /><div><strong>Check failed</strong><span>{error}</span></div></div>}

      {result && (
        <div className={`gate-result ${allowed ? 'allowed' : 'denied'}`} role="status">
          {allowed ? <CheckCircle2 size={34} /> : <ShieldAlert size={34} />}
          <div>
            <strong>{isVisitor ? (allowed ? 'VISITOR ALLOWED' : 'VISITOR DENIED') : (allowed ? 'ACCESS ALLOWED' : 'ACCESS DENIED')}</strong>
            <span>{result.reason}</span>
            {isVisitor && result.resident_name && (
              <dl>
                <dt>Visitor</dt><dd>{result.resident_name}</dd>
                {result.party_size > 1 && <><dt>Group</dt><dd><strong>{result.party_size} people</strong></dd></>}
                <dt>Visiting</dt><dd>{result.host_name}</dd>
                <dt>Address</dt><dd>{result.property_address} ({result.property_code})</dd>
                <dt>Zone</dt><dd>{result.zone_name}</dd>
                {result.valid_until && <><dt>Valid until</dt><dd>{new Date(result.valid_until).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</dd></>}
              </dl>
            )}
            {!isVisitor && result.resident_name && (
              <dl>
                <dt>Name</dt><dd>{result.resident_name}</dd>
                <dt>Role</dt><dd>{roleLabels[result.resident_role] || result.resident_role}</dd>
                <dt>Address</dt><dd>{result.property_address} ({result.property_code})</dd>
                {result.household_code && <><dt>Household</dt><dd>{result.household_code}</dd></>}
                <dt>Zone</dt><dd>{result.zone_name}</dd>
              </dl>
            )}
          </div>
        </div>
      )}

      <div className="gate-recent">
        <h3>Your recent checks</h3>
        {recent.length === 0 ? <p className="gate-recent-empty">No checks recorded yet.</p> : (
          <ul>
            {recent.map(item => (
              <li key={item.id}>
                <span>{formatTime(item.occurred_at)}</span>
                <span>{item.gate_type} · {item.direction}</span>
                <span className={item.result === 'allowed' ? 'ok' : 'bad'}>{item.result}</span>
                <span>{item.notes}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
