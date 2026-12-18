import { useCallback, useEffect, useRef, useState } from 'react'
import { Car, CheckCircle2, CloudOff, RefreshCw, ShieldAlert, ShieldCheck, Wifi } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { checkOffline, getPack, getQueue, isNetworkError, refreshPack, syncQueue } from '../lib/offlineGate'

const vehicleTypeLabels = { car: 'Car', suv: 'SUV', motorcycle: 'Motorcycle', van: 'Van', bus: 'Bus', truck: 'Truck', other: 'Vehicle' }

function GateVehicles({ vehicles, isVisitor, atVehicleGate }) {
  const list = Array.isArray(vehicles) ? vehicles : []
  if (!list.length) {
    if (!atVehicleGate) return null
    return <p className="gate-vehicles-empty"><Car size={14} /> {isVisitor ? 'The host did not give a car plate for this visitor.' : 'No car registered to this resident. Check with the estate office before letting a car in.'}</p>
  }
  return (
    <div className="gate-vehicles">
      <h4><Car size={14} /> {isVisitor ? 'Visitor’s car' : list.length > 1 ? `Registered cars (${list.length})` : 'Registered car'}</h4>
      <ul>
        {list.map(vehicle => (
          <li key={vehicle.plate}>
            <span className="gate-plate">{vehicle.plate}</span>
            <small>{isVisitor ? 'Plate given by the host' : [vehicle.colour, vehicle.make, vehicleTypeLabels[vehicle.type] || vehicle.type].filter(Boolean).join(' · ')}</small>
          </li>
        ))}
      </ul>
    </div>
  )
}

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

function minutesAgo(value) {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.round(minutes / 60)} h ago`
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
  const [online, setOnline] = useState(() => navigator.onLine)
  const [pack, setPack] = useState(() => getPack())
  const [queue, setQueue] = useState(() => getQueue())
  const [syncing, setSyncing] = useState(false)
  const inputRef = useRef(null)

  // Upload offline checks and refresh the offline list while online.
  const syncNow = useCallback(async () => {
    if (!navigator.onLine) return
    setSyncing(true)
    try {
      const sent = await syncQueue()
      setPack(await refreshPack())
      if (sent) setRecentRefresh(value => value + 1)
    } catch {
      // Stay on the saved list; try again later.
    } finally {
      setQueue(getQueue())
      setSyncing(false)
    }
  }, [])

  useEffect(() => {
    const goOnline = () => { setOnline(true); syncNow() }
    const goOffline = () => setOnline(false)
    window.addEventListener('online', goOnline)
    window.addEventListener('offline', goOffline)
    const first = window.setTimeout(syncNow, 0)
    const timer = window.setInterval(syncNow, 15 * 60 * 1000)
    return () => {
      window.removeEventListener('online', goOnline)
      window.removeEventListener('offline', goOffline)
      window.clearTimeout(first)
      window.clearInterval(timer)
    }
  }, [syncNow])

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

    const checkedCode = code
    let outcome = null

    if (navigator.onLine) {
      const { data, error: checkError } = await supabase.rpc('verify_access_code', {
        p_code: checkedCode,
        p_gate_type: gateType,
        p_direction: direction
      })
      if (checkError && !isNetworkError(checkError)) {
        setChecking(false)
        setError(checkError.message)
        return
      }
      if (!checkError) outcome = Array.isArray(data) ? data[0] : data
      else setOnline(false)
    }

    if (!outcome) {
      outcome = await checkOffline(checkedCode, gateType, direction)
      setQueue(getQueue())
    }

    setChecking(false)
    setResult({ ...outcome, gate_type: gateType })
    setCode('')
    if (!outcome.offline) setRecentRefresh(value => value + 1)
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

      <div className={`gate-network ${online ? 'online' : 'offline'}`} role="status">
        {online ? <Wifi size={16} /> : <CloudOff size={16} />}
        <span>
          <strong>{online ? 'Online' : 'Offline — checking against the saved list'}</strong>
          {pack
            ? ` · Offline list: ${pack.residents.length} passes, ${pack.visitors.length} visitor codes, updated ${minutesAgo(pack.saved_at)}`
            : ' · Offline list not downloaded yet'}
          {queue.length > 0 && ` · ${queue.length} check${queue.length === 1 ? '' : 's'} waiting to upload`}
        </span>
        {online && (
          <button type="button" className="text-button" onClick={syncNow} disabled={syncing}>
            <RefreshCw size={13} /> {syncing ? 'Updating…' : 'Update now'}
          </button>
        )}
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
            {result.offline && <em className="gate-offline-tag"><CloudOff size={12} /> Checked offline — will upload when back online</em>}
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
            {result.resident_name && <GateVehicles vehicles={result.vehicles} isVisitor={isVisitor} atVehicleGate={result.gate_type === 'vehicle'} />}
          </div>
        </div>
      )}

      <div className="gate-recent">
        <h3>Your recent checks</h3>
        {recent.length === 0 && queue.length === 0 ? <p className="gate-recent-empty">No checks recorded yet.</p> : (
          <ul>
            {[...queue].reverse().slice(0, 8).map(item => (
              <li key={item.id} className="queued">
                <span>{formatTime(item.occurred_at)}</span>
                <span>{item.gate_type} · {item.direction}</span>
                <span className={item.result === 'allowed' ? 'ok' : 'bad'}>{item.result}</span>
                <span>{item.who ? `${item.who}: ` : ''}{item.reason} · waiting to upload</span>
              </li>
            ))}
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
