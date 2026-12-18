import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import {
  AlertCircle, Building2, Car, CheckCircle2, Clock, Copy, History, House, LogIn, LogOut,
  MessageCircle, Plus, RefreshCw, Share2, ShieldAlert, ShieldCheck, Ticket, Users, X
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { useProfile } from '../lib/profile'
import MadeBy from './MadeBy'
import NotificationBell from './NotificationBell'
import { forgetThisDevice } from '../lib/push'
import { logVisit } from '../lib/siteVisits'
import './ResidentPortal.css'

const typeLabels = {
  landlord: 'Landlord',
  owner: 'Owner',
  tenant: 'Tenant',
  family_member: 'Family member',
  staff: 'Staff',
  other: 'Resident',
  visitor: 'Visitor'
}

const visitorStatus = {
  active: { label: 'Active', tone: 'ok' },
  used: { label: 'Used', tone: 'muted' },
  expired: { label: 'Expired', tone: 'muted' },
  cancelled: { label: 'Cancelled', tone: 'bad' }
}

function toLocalInput(date) {
  const pad = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function endOfDay(date) {
  const d = new Date(date)
  d.setHours(23, 59, 0, 0)
  return d
}

function windowFor(preset) {
  const now = new Date()
  if (preset === 'today') return [now, endOfDay(now)]
  if (preset === 'tomorrow') {
    const start = new Date(now)
    start.setDate(start.getDate() + 1)
    start.setHours(6, 0, 0, 0)
    return [start, endOfDay(start)]
  }
  if (preset === 'week') {
    const end = new Date(now)
    end.setDate(end.getDate() + 7)
    end.setMinutes(end.getMinutes() - 5)
    return [now, end]
  }
  return null
}

function formatWhen(from, until) {
  const start = new Date(from)
  const end = new Date(until)
  const day = d => d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
  const time = d => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return day(start) === day(end)
    ? `${day(start)}, ${time(start)} – ${time(end)}`
    : `${day(start)} ${time(start)} – ${day(end)} ${time(end)}`
}

function groupLabel(visitor) {
  return visitor.party_size > 1 ? ` · Group of ${visitor.party_size}` : ''
}

function shareText(visitor, home) {
  return [
    `Hello ${visitor.visitor_name}, here is your visitor code for Irepo Estate:`,
    '',
    visitor.visitor_code,
    '',
    `Valid: ${formatWhen(visitor.valid_from, visitor.valid_until)}`,
    visitor.party_size > 1 ? `For ${visitor.party_size} people.` : null,
    visitor.single_use ? 'Single entry.' : 'Multiple entries allowed during this time.',
    home ? `Visiting: ${home.address}` : '',
    'Show this code to security at the gate.'
  ].filter(line => line !== null).join('\n')
}

function StatusChip({ status }) {
  const meta = visitorStatus[status] || { label: status, tone: 'muted' }
  return <span className={`rp-chip ${meta.tone}`}>{meta.label}</span>
}

export default function ResidentPortal({ initialTab = 'pass' }) {
  const profile = useProfile()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [tab, setTab] = useState(() => new URLSearchParams(window.location.search).get('tab') || initialTab || 'pass')
  const [toast, setToast] = useState('')
  const [reload, setReload] = useState(0)
  const [slide, setSlide] = useState('')
  const touch = useRef(null)

  const notify = useCallback(message => {
    setToast(message)
    window.setTimeout(() => setToast(''), 3200)
  }, [])

  useEffect(() => {
    let cancelled = false

    async function load() {
      const { data: portal, error: loadError } = await supabase.rpc('my_portal')
      if (cancelled) return
      if (loadError) {
        setError(/failed to fetch/i.test(loadError.message)
          ? "Can't reach the estate server. Check your internet connection."
          : loadError.message)
      } else {
        setError('')
        setData(portal)
      }
      setLoading(false)
    }

    load()
    return () => {
      cancelled = true
    }
  }, [reload])

  const refresh = () => setReload(value => value + 1)
  const homes = useMemo(() => data?.homes || [], [data])
  const approvedHomes = homes.filter(home => home.status === 'approved')
  const isLandlord = (data?.landlord_properties || []).length > 0
  const firstName = (data?.full_name || profile?.full_name || '').trim().split(/\s+/)[0]
  const initials = (data?.full_name || profile?.full_name || 'R').trim().split(/\s+/).slice(0, 2).map(p => p[0]).join('').toUpperCase()

  const tabs = [
    { id: 'pass', label: 'My pass', icon: ShieldCheck },
    { id: 'visitors', label: 'Visitors', icon: Ticket },
    { id: 'history', label: 'History', icon: History },
    { id: 'home', label: 'My home', icon: House },
    ...(isLandlord ? [{ id: 'buildings', label: 'My tenants', icon: Users }] : [])
  ]

  useEffect(() => {
    logVisit('page', `Portal: ${tabs.find(item => item.id === tab)?.label || tab}`)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab])

  function goToTab(next) {
    if (next === tab) return
    const order = tabs.map(item => item.id)
    setSlide(order.indexOf(next) > order.indexOf(tab) ? 'from-right' : 'from-left')
    setTab(next)
  }

  // Swipe left or right on the page to move between tabs (phones).
  function onTouchStart(event) {
    if (event.target.closest('input, textarea, select, .rp-no-swipe')) return
    const point = event.touches[0]
    touch.current = { x: point.clientX, y: point.clientY, at: Date.now() }
  }

  function onTouchEnd(event) {
    const start = touch.current
    touch.current = null
    if (!start) return
    const point = event.changedTouches[0]
    const dx = point.clientX - start.x
    const dy = point.clientY - start.y
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.6 || Date.now() - start.at > 700) return
    const order = tabs.map(item => item.id)
    const next = order[order.indexOf(tab) + (dx < 0 ? 1 : -1)]
    if (next) goToTab(next)
  }

  return (
    <div className="rp">
      <header className="rp-header">
        <div className="rp-brand">
          <div className="rp-mark"><Building2 size={19} /></div>
          <div><strong>Irepo Estate</strong><span>Resident portal</span></div>
        </div>
        <div className="rp-user">
          <NotificationBell
            profileId={profile?.id}
            onNew={refresh}
            onOpenLink={link => goToTab(['pass', 'visitors', 'history', 'home', 'buildings'].includes(link) ? link : 'pass')}
          />
          <div className="rp-avatar" aria-hidden="true">{initials}</div>
          <button type="button" className="rp-signout" onClick={async () => { await forgetThisDevice(); supabase.auth.signOut() }}>
            <LogOut size={16} /><span>Sign out</span>
          </button>
        </div>
      </header>

      <main className="rp-main">
        <div className="rp-greeting">
          <h1>Hello{firstName ? `, ${firstName}` : ''}</h1>
          <p>{approvedHomes[0]?.address || homes[0]?.address || 'Welcome to your estate portal'}</p>
        </div>

        <nav className="rp-tabs" aria-label="Portal sections">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" className={tab === id ? 'active' : ''} aria-current={tab === id ? 'page' : undefined} onClick={() => goToTab(id)}>
              <Icon size={17} /> {label}
            </button>
          ))}
        </nav>

        {loading ? (
          <div className="rp-empty"><span className="auth-spinner" /><p>Loading…</p></div>
        ) : error ? (
          <div className="rp-empty">
            <AlertCircle size={26} />
            <p>{error}</p>
            <button type="button" className="rp-button secondary" onClick={() => { setLoading(true); refresh() }}><RefreshCw size={16} /> Try again</button>
          </div>
        ) : homes.length === 0 ? (
          <div className="rp-empty">
            <House size={26} />
            <p>Your account isn't linked to a home yet.</p>
            <span>Contact your zone office.</span>
          </div>
        ) : (
          <div key={tab} className={`rp-panel ${slide}`} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
            {tab === 'pass' && <PassTab homes={homes} />}
            {tab === 'visitors' && <VisitorsTab homes={approvedHomes} visitors={data.visitors || []} onChanged={refresh} notify={notify} />}
            {tab === 'history' && <HistoryTab entries={data.gate_history || []} />}
            {tab === 'home' && <HomeTab homes={homes} />}
            {tab === 'buildings' && isLandlord && <BuildingsTab properties={data.landlord_properties} />}
            <p className="rp-swipe-hint">Swipe left or right to switch tabs</p>
          </div>
        )}
        <footer className="rp-footer">
          <span>© {new Date().getFullYear()} Irepo Estate</span>
          <MadeBy />
        </footer>
      </main>

      {toast && <div className="rp-toast" role="status"><CheckCircle2 size={17} /> {toast}</div>}
    </div>
  )
}

function PassTab({ homes }) {
  return (
    <div className="rp-stack">
      {homes.map(home => (
        <section className="rp-card rp-pass" key={home.resident_id}>
          {home.status !== 'approved' ? (
            <div className="rp-empty compact">
              <Clock size={24} />
              <p>Your record for {home.address} is waiting for approval.</p>
              <span>Your gate pass will appear here once it's approved.</span>
            </div>
          ) : home.access_code ? (
            <>
              <div className="rp-pass-top">
                <span>GATE PASS</span>
                <strong>{home.full_name}</strong>
                <small>{typeLabels[home.resident_type] || 'Resident'} · {home.zone_name}</small>
              </div>
              <div className="rp-qr"><QRCodeSVG value={home.access_code.code} size={196} level="M" marginSize={1} /></div>
              <div className="rp-code">{home.access_code.code}</div>
              <p className="rp-pass-address">{home.address}</p>
              <p className="rp-note">Show this to security at the gate. Don't share it — invite visitors with a visitor code instead.</p>
            </>
          ) : (
            <div className="rp-empty compact">
              <ShieldCheck size={24} />
              <p>Your gate pass isn't ready yet.</p>
              <span>Ask your zone office to issue your access code for {home.address}.</span>
            </div>
          )}
        </section>
      ))}
    </div>
  )
}

function VisitorsTab({ homes, visitors, onChanged, notify }) {
  const [formOpen, setFormOpen] = useState(false)
  const [created, setCreated] = useState(null)

  if (homes.length === 0) {
    return (
      <div className="rp-empty">
        <Ticket size={26} />
        <p>You can invite visitors once your record is approved.</p>
      </div>
    )
  }

  const homeById = Object.fromEntries(homes.map(home => [home.resident_id, home]))
  const active = visitors.filter(item => item.status === 'active')
  const past = visitors.filter(item => item.status !== 'active')

  async function cancel(item) {
    if (!window.confirm(`Cancel ${item.visitor_name}'s visitor code?`)) return
    const { error } = await supabase.rpc('cancel_visitor_invitation', { p_invitation_id: item.id })
    if (error) return notify(error.message)
    notify('Visitor code cancelled.')
    onChanged()
  }

  return (
    <div className="rp-stack">
      {created ? (
        <CreatedVisitor visitor={created} home={homeById[created.resident_id]} notify={notify} onDone={() => setCreated(null)} />
      ) : formOpen ? (
        <VisitorForm
          homes={homes}
          onCancel={() => setFormOpen(false)}
          onCreated={visitor => {
            setFormOpen(false)
            setCreated(visitor)
            onChanged()
          }}
        />
      ) : (
        <button type="button" className="rp-button primary wide" onClick={() => setFormOpen(true)}>
          <Plus size={18} /> Invite a visitor
        </button>
      )}

      <section className="rp-card">
        <h2>Active codes</h2>
        {active.length === 0 ? <p className="rp-muted">No active visitor codes.</p> : (
          <ul className="rp-list">
            {active.map(item => (
              <li key={item.id}>
                <div className="rp-list-main">
                  <strong>{item.visitor_name}</strong>
                  <span>{formatWhen(item.valid_from, item.valid_until)} · {item.single_use ? 'Single entry' : 'Multiple entries'}{groupLabel(item)}</span>
                  {item.created_by_office && <span>Made by the estate office</span>}
                  <span className="rp-mono">{item.visitor_code}</span>
                </div>
                <div className="rp-list-actions">
                  <ShareButtons visitor={item} home={homeById[item.resident_id]} notify={notify} compact />
                  <button type="button" className="rp-icon-button danger" onClick={() => cancel(item)} aria-label={`Cancel ${item.visitor_name}'s code`} title="Cancel code"><X size={17} /></button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {past.length > 0 && (
        <section className="rp-card">
          <h2>History</h2>
          <ul className="rp-list">
            {past.slice(0, 20).map(item => (
              <li key={item.id}>
                <div className="rp-list-main">
                  <strong>{item.visitor_name}</strong>
                  <span>{formatWhen(item.valid_from, item.valid_until)}{groupLabel(item)}</span>
                  {item.arrived_at && <span>Arrived {new Date(item.arrived_at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}</span>}
                </div>
                <StatusChip status={item.status} />
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

function VisitorForm({ homes, onCancel, onCreated }) {
  const [residentId, setResidentId] = useState(homes[0].resident_id)
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [plate, setPlate] = useState('')
  const [preset, setPreset] = useState('today')
  const [customFrom, setCustomFrom] = useState(() => toLocalInput(new Date()))
  const [customUntil, setCustomUntil] = useState(() => toLocalInput(endOfDay(new Date())))
  const [singleUse, setSingleUse] = useState(true)
  const [people, setPeople] = useState(1)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event) {
    event.preventDefault()
    setError('')
    const range = preset === 'custom' ? [new Date(customFrom), new Date(customUntil)] : windowFor(preset)

    setBusy(true)
    const { data, error: createError } = await supabase.rpc('create_visitor_invitation', {
      p_resident_id: residentId,
      p_visitor_name: name,
      p_visitor_phone: phone || null,
      p_vehicle_plate: plate || null,
      p_valid_from: range[0].toISOString(),
      p_valid_until: range[1].toISOString(),
      p_single_use: singleUse,
      p_party_size: people
    })
    setBusy(false)

    if (createError) return setError(createError.message)
    const row = Array.isArray(data) ? data[0] : data
    onCreated({
      id: row.invitation_id,
      resident_id: residentId,
      visitor_name: name.trim(),
      visitor_code: row.visitor_code,
      valid_from: row.valid_from,
      valid_until: row.valid_until,
      single_use: singleUse,
      party_size: people
    })
  }

  return (
    <form className="rp-card rp-form" onSubmit={submit}>
      <div className="rp-form-head">
        <h2>Invite a visitor</h2>
        <button type="button" className="rp-icon-button" onClick={onCancel} aria-label="Close"><X size={18} /></button>
      </div>

      {homes.length > 1 && (
        <label>Visiting
          <select value={residentId} onChange={e => setResidentId(e.target.value)}>
            {homes.map(home => <option key={home.resident_id} value={home.resident_id}>{home.address}</option>)}
          </select>
        </label>
      )}

      <label>Visitor's name
        <input value={name} onChange={e => setName(e.target.value)} required minLength={2} maxLength={80} placeholder="e.g. Tunde Bakare" autoFocus />
      </label>

      <div className="rp-two">
        <label>Phone <small>(optional)</small>
          <input type="tel" inputMode="tel" value={phone} onChange={e => setPhone(e.target.value)} placeholder="0803 123 4567" />
        </label>
        <label>Car plate <small>(optional)</small>
          <input value={plate} onChange={e => setPlate(e.target.value.toUpperCase())} placeholder="ABC-123-XY" />
        </label>
      </div>

      <fieldset>
        <legend>How many people?</legend>
        <div className="rp-stepper">
          <button type="button" onClick={() => setPeople(n => Math.max(1, n - 1))} disabled={people <= 1} aria-label="Fewer people">−</button>
          <strong aria-live="polite">{people}</strong>
          <button type="button" onClick={() => setPeople(n => Math.min(30, n + 1))} disabled={people >= 30} aria-label="More people">+</button>
          <span>{people === 1 ? 'Just the visitor' : `The visitor and ${people - 1} more, e.g. a family`}</span>
        </div>
      </fieldset>

      <fieldset>
        <legend>When</legend>
        <div className="rp-chips">
          {[['today', 'Today'], ['tomorrow', 'Tomorrow'], ['week', 'Next 7 days'], ['custom', 'Choose…']].map(([id, label]) => (
            <button key={id} type="button" className={preset === id ? 'active' : ''} onClick={() => setPreset(id)}>{label}</button>
          ))}
        </div>
        {preset === 'custom' && (
          <div className="rp-two">
            <label>From<input type="datetime-local" value={customFrom} onChange={e => setCustomFrom(e.target.value)} required /></label>
            <label>Until<input type="datetime-local" value={customUntil} onChange={e => setCustomUntil(e.target.value)} required /></label>
          </div>
        )}
      </fieldset>

      <fieldset>
        <legend>Entry</legend>
        <div className="rp-chips">
          <button type="button" className={singleUse ? 'active' : ''} onClick={() => setSingleUse(true)}>Single entry</button>
          <button type="button" className={!singleUse ? 'active' : ''} onClick={() => setSingleUse(false)}>Multiple entries</button>
        </div>
        <small className="rp-muted">{singleUse
          ? (people > 1 ? 'One code for the whole group. They arrive together; the code stops working once they are in.' : 'The code stops working after the visitor enters once.')
          : (people > 1 ? 'The group can come and go during this time, e.g. family staying the weekend.' : 'Good for cleaners, cooks or guests staying a few days.')}</small>
      </fieldset>

      {error && <p className="rp-error"><AlertCircle size={16} /> {error}</p>}

      <button type="submit" className="rp-button primary wide" disabled={busy}>
        {busy ? 'Creating…' : 'Create visitor code'}
      </button>
    </form>
  )
}

function ShareButtons({ visitor, home, notify, compact = false }) {
  const text = shareText(visitor, home)

  async function share() {
    if (navigator.share) {
      try {
        await navigator.share({ title: 'Irepo Estate visitor code', text })
        return
      } catch {
        // Fall back to copying if sharing is cancelled or unavailable.
      }
    }
    copy()
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      notify('Visitor details copied.')
    } catch {
      notify(`Code: ${visitor.visitor_code}`)
    }
  }

  const whatsapp = `https://wa.me/?text=${encodeURIComponent(text)}`

  if (compact) {
    return (
      <>
        <a className="rp-icon-button whatsapp" href={whatsapp} target="_blank" rel="noreferrer" aria-label="Send on WhatsApp" title="Send on WhatsApp"><MessageCircle size={17} /></a>
        <button type="button" className="rp-icon-button" onClick={share} aria-label="Share" title="Share"><Share2 size={17} /></button>
      </>
    )
  }

  return (
    <div className="rp-share">
      <a className="rp-button whatsapp" href={whatsapp} target="_blank" rel="noreferrer"><MessageCircle size={17} /> WhatsApp</a>
      <button type="button" className="rp-button secondary" onClick={share}><Share2 size={17} /> Share</button>
      <button type="button" className="rp-button secondary" onClick={copy}><Copy size={17} /> Copy</button>
    </div>
  )
}

function CreatedVisitor({ visitor, home, notify, onDone }) {
  return (
    <section className="rp-card rp-pass created">
      <div className="rp-pass-top">
        <span>VISITOR CODE</span>
        <strong>{visitor.visitor_name}</strong>
        <small>{formatWhen(visitor.valid_from, visitor.valid_until)} · {visitor.single_use ? 'Single entry' : 'Multiple entries'}{groupLabel(visitor)}</small>
      </div>
      <div className="rp-qr"><QRCodeSVG value={visitor.visitor_code} size={168} level="M" marginSize={1} /></div>
      <div className="rp-code">{visitor.visitor_code}</div>
      <p className="rp-note">Send this to your visitor. They show it to security at the gate.</p>
      <ShareButtons visitor={visitor} home={home} notify={notify} />
      <button type="button" className="rp-link" onClick={onDone}>Done</button>
    </section>
  )
}

function dayHeading(value) {
  const date = new Date(value)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return 'Today'
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })
}

function HistoryTab({ entries }) {
  const [filter, setFilter] = useState('all')
  const shown = entries.filter(entry => filter === 'all' || (filter === 'me' ? entry.event_type !== 'visitor' : entry.event_type === 'visitor'))
  const days = []
  for (const entry of shown) {
    const heading = dayHeading(entry.occurred_at)
    if (days.at(-1)?.heading !== heading) days.push({ heading, entries: [] })
    days.at(-1).entries.push(entry)
  }

  return (
    <div className="rp-stack">
      <div className="rp-filter" role="tablist" aria-label="Show">
        {[['all', 'All'], ['me', 'Me'], ['visitors', 'My visitors']].map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={filter === id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>

      {days.length === 0 ? (
        <div className="rp-empty">
          <History size={26} />
          <p>No gate activity yet.</p>
          <span>Each time your pass or a visitor code is used at the gate, it shows here.</span>
        </div>
      ) : days.map(day => (
        <section className="rp-card" key={day.heading}>
          <h2>{day.heading}</h2>
          <ul className="rp-history">
            {day.entries.map(entry => {
              const refused = entry.result !== 'allowed'
              const entering = entry.direction === 'entry'
              const Icon = refused ? ShieldAlert : entering ? LogIn : LogOut
              const who = entry.event_type === 'visitor' ? entry.who : 'You'
              const party = entry.party_size > 1 ? ` (group of ${entry.party_size})` : ''
              const action = refused ? 'turned away' : entering ? 'came in' : 'went out'
              return (
                <li key={entry.id}>
                  <span className={`rp-history-icon ${refused ? 'bad' : entering ? 'in' : 'out'}`}><Icon size={16} /></span>
                  <div className="rp-list-main">
                    <strong>{who}{party} {action}</strong>
                    <span>{entry.gate_type === 'vehicle' ? 'Vehicle gate' : 'Pedestrian gate'}{entry.event_type === 'visitor' ? ' · Visitor' : ''}</span>
                    {refused && entry.reason && <span className="rp-history-reason">{entry.reason}</span>}
                  </div>
                  <time dateTime={entry.occurred_at}>{new Date(entry.occurred_at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</time>
                </li>
              )
            })}
          </ul>
        </section>
      ))}

      <p className="rp-muted small center">Showing the last 60 days. Only you can see this history.</p>
    </div>
  )
}

function HomeTab({ homes }) {
  return (
    <div className="rp-stack">
      {homes.map(home => (
        <section className="rp-card" key={home.resident_id}>
          <h2>{home.address}</h2>
          <dl className="rp-facts">
            <dt>Your role</dt><dd>{typeLabels[home.resident_type] || home.resident_type}</dd>
            {home.building_code && <><dt>Building</dt><dd>{home.building_name || home.building_code}{home.street_name ? `, ${home.street_name}` : ''}</dd></>}
            {home.unit_label && <><dt>Flat / unit</dt><dd>{home.unit_label}</dd></>}
            <dt>Zone</dt><dd>{home.zone_name}</dd>
            {home.building_code && <><dt>Building code</dt><dd className="rp-mono">{home.building_code}</dd></>}
            <dt>Property</dt><dd className="rp-mono">{home.property_code}</dd>
            {home.household_code && <><dt>Household</dt><dd className="rp-mono">{home.household_code}</dd></>}
            {home.person_code && <><dt>Resident ID</dt><dd className="rp-mono">{home.person_code}</dd></>}
            <dt>Status</dt><dd>{home.status === 'approved' ? 'Approved' : 'Waiting for approval'}</dd>
          </dl>

          {home.household_members.length > 0 && (
            <>
              <h3><Users size={16} /> Household</h3>
              <ul className="rp-people">
                {home.household_members.map((member, index) => (
                  <li key={`${member.full_name}-${index}`}><span>{member.full_name}</span><small>{typeLabels[member.resident_type] || member.resident_type}</small></li>
                ))}
              </ul>
            </>
          )}

          {home.vehicles.length > 0 && (
            <>
              <h3><Car size={16} /> Vehicles</h3>
              <ul className="rp-people">
                {home.vehicles.map(vehicle => (
                  <li key={vehicle.plate}><span className="rp-mono">{vehicle.plate}</span><small>{String(vehicle.type || '').replace(/^./, c => c.toUpperCase())}</small></li>
                ))}
              </ul>
            </>
          )}

          <p className="rp-muted small">Something wrong or out of date? Contact your zone office to update your record.</p>
        </section>
      ))}
    </div>
  )
}

function personLabel(person, unit) {
  if (person.resident_type === 'tenant' && unit.property_type === 'shop') return 'Shop tenant'
  return typeLabels[person.resident_type] || person.resident_type
}

function BuildingsTab({ properties }) {
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()

  return (
    <div className="rp-stack">
      {properties.map(property => {
        const people = property.units.flatMap(unit => unit.people.map(person => ({ ...person, unit })))
        const occupants = people.filter(person => !person.is_me && !['landlord', 'owner'].includes(person.resident_type))
        const shopTenants = occupants.filter(person => person.unit.property_type === 'shop').length
        const tenants = occupants.length - shopTenants
        const vacant = property.units.filter(unit => unit.people.length === 0).length
        const shown = occupants.filter(person => !needle
          || person.full_name.toLowerCase().includes(needle)
          || (person.unit.unit_label || person.unit.address || '').toLowerCase().includes(needle))

        return (
          <section className="rp-card" key={property.property_code}>
            <h2>{property.building_name || property.address}</h2>
            <p className="rp-muted">{property.building_code || property.property_code}</p>

            <div className="rp-stats">
              <div><strong>{tenants}</strong><span>{tenants === 1 ? 'Tenant' : 'Tenants'}</span></div>
              <div><strong>{shopTenants}</strong><span>{shopTenants === 1 ? 'Shop tenant' : 'Shop tenants'}</span></div>
              <div><strong>{vacant}</strong><span>{vacant === 1 ? 'Empty unit' : 'Empty units'}</span></div>
            </div>

            <h3><Users size={16} /> Who lives here</h3>
            {occupants.length > 6 && (
              <input className="rp-search" type="search" placeholder="Search name or flat" value={query} onChange={event => setQuery(event.target.value)} />
            )}
            {occupants.length === 0 ? <p className="rp-muted small">No approved tenants recorded in this building yet.</p> : (
              <ul className="rp-tenants">
                {shown.map((person, index) => (
                  <li key={`${person.full_name}-${index}`}>
                    <span className="rp-tenant-avatar" aria-hidden="true">{person.full_name.replace(/^(Mr|Mrs|Miss|Ms|Dr|Chief|Alhaji|Alhaja|Engr\.|Pastor)\s+/i, '').slice(0, 1)}</span>
                    <div className="rp-list-main">
                      <strong>{person.full_name}</strong>
                      <span>{person.unit.unit_label || person.unit.address}</span>
                    </div>
                    <span className={`rp-chip ${person.unit.property_type === 'shop' ? 'warn' : 'ok'}`}>{personLabel(person, person.unit)}</span>
                  </li>
                ))}
                {shown.length === 0 && <li className="rp-muted">No one matches “{query}”.</li>}
              </ul>
            )}

            {vacant > 0 && (
              <p className="rp-muted small">Empty: {property.units.filter(unit => unit.people.length === 0).map(unit => unit.unit_label || unit.address).join(', ')}</p>
            )}
            <p className="rp-muted small">Only approved census records are shown. Tell the zone office when someone moves in or out.</p>
          </section>
        )
      })}
    </div>
  )
}
