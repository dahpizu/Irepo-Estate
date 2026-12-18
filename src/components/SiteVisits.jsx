import { useCallback, useEffect, useMemo, useState } from 'react'
import { AlertCircle, Eye, LogIn, Monitor, MousePointerClick, RefreshCw, Smartphone, Tablet, Users } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { formatPhone } from '../lib/phone'
import './SiteVisits.css'

const roleLabels = {
  central_admin: 'Central admin',
  zone_admin: 'Zone admin',
  census_officer: 'Census officer',
  security_officer: 'Security',
  resident: 'Resident portal'
}

const periods = [
  { days: 1, label: 'Today' },
  { days: 7, label: '7 days' },
  { days: 30, label: '30 days' }
]

function timeOf(value) {
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function dayOf(value) {
  const date = new Date(value)
  const today = new Date()
  const yesterday = new Date(Date.now() - 86400000)
  if (date.toDateString() === today.toDateString()) return 'Today'
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'short' })
}

function timeAgo(value) {
  const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000)
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`
  return `${Math.floor(seconds / 86400)} d ago`
}

function DeviceIcon({ device, size = 20 }) {
  if (/iPhone|phone/i.test(device || '')) return <Smartphone size={size} />
  if (/iPad|tablet/i.test(device || '')) return <Tablet size={size} />
  return <Monitor size={size} />
}

// Group events into sessions: the same browser, with less than 30 minutes between steps.
function toSessions(events) {
  const ordered = [...events].sort((a, b) => new Date(a.at) - new Date(b.at))
  const open = new Map()
  const sessions = []
  for (const event of ordered) {
    const last = open.get(event.visitor)
    if (last && new Date(event.at) - new Date(last.end) < 30 * 60 * 1000) {
      last.steps.push(event)
      last.end = event.at
      if (event.name && !last.people.includes(event.name)) last.people.push(event.name)
    } else {
      const session = {
        id: event.id,
        visitor: event.visitor,
        start: event.at,
        end: event.at,
        device: event.device,
        browser: event.browser,
        installed: event.installed,
        mine: event.mine,
        isNew: Math.abs(new Date(event.first_seen) - new Date(event.at)) < 60 * 1000,
        people: event.name ? [event.name] : [],
        steps: [event]
      }
      sessions.push(session)
      open.set(event.visitor, session)
    }
  }
  return sessions.reverse()
}

function stepText(step) {
  if (step.event === 'open') return 'Opened the site'
  if (step.event === 'sign_in') return `Signed in as ${step.name || 'someone'}`
  return step.detail || 'Viewed a page'
}

// The owner's view of who opens the site and who signs in.
export default function SiteVisits() {
  const [days, setDays] = useState(7)
  const [report, setReport] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [hideMine, setHideMine] = useState(true)
  const [tick, setTick] = useState(0)

  const load = useCallback(async () => {
    const { data, error: loadError } = await supabase.rpc('site_visit_report', { p_days: days })
    setError(loadError ? loadError.message : '')
    if (!loadError) setReport(data)
    setLoading(false)
  }, [days])

  useEffect(() => {
    let cancelled = false
    supabase.rpc('site_visit_report', { p_days: days }).then(({ data, error: loadError }) => {
      if (cancelled) return
      setError(loadError ? loadError.message : '')
      if (!loadError) setReport(data)
      setLoading(false)
    })
    const timer = window.setInterval(() => setTick(value => value + 1), 30000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [days, tick])

  const sessions = useMemo(() => {
    const all = toSessions(report?.events || [])
    return hideMine ? all.filter(item => !item.mine) : all
  }, [report, hideMine])

  const byDay = useMemo(() => {
    const groups = []
    for (const session of sessions) {
      const label = dayOf(session.start)
      const group = groups.find(item => item.label === label)
      if (group) group.items.push(session)
      else groups.push({ label, items: [session] })
    }
    return groups
  }, [sessions])

  // Number each browser so returning visitors are easy to spot.
  const visitorNumbers = useMemo(() => {
    const ids = [...new Set([...(report?.events || [])].sort((a, b) => new Date(a.first_seen) - new Date(b.first_seen)).map(item => item.visitor))]
    return Object.fromEntries(ids.map((id, index) => [id, index + 1]))
  }, [report])

  const accounts = (report?.accounts || []).filter(item => !(hideMine && item.is_owner))
  const stats = days === 1 ? report?.today : report?.period

  return (
    <div className="sv">
      <div className="sv-bar">
        <div className="sv-periods" role="group" aria-label="Period">
          {periods.map(item => (
            <button key={item.days} type="button" className={days === item.days ? 'active' : ''} onClick={() => { setLoading(true); setDays(item.days) }}>{item.label}</button>
          ))}
        </div>
        <label className="sv-toggle">
          <input type="checkbox" checked={hideMine} onChange={event => setHideMine(event.target.checked)} />
          Hide my own visits
        </label>
        <button type="button" className="button button-secondary" onClick={() => { setLoading(true); load() }}>
          <RefreshCw size={15} className={loading ? 'sv-spin' : ''} /> Refresh
        </button>
      </div>

      {error && <div className="load-error-banner" role="alert"><AlertCircle size={16} /> {error}</div>}

      <div className="sv-stats">
        <div className="sv-stat"><Eye size={20} /><strong>{stats?.opens ?? '–'}</strong><span>Times opened</span></div>
        <div className="sv-stat"><Users size={20} /><strong>{stats?.people ?? '–'}</strong><span>Different devices</span></div>
        <div className="sv-stat"><LogIn size={20} /><strong>{stats?.sign_ins ?? '–'}</strong><span>Sign-ins</span></div>
      </div>
      <p className="sv-live"><span className="status-dot" /> Updates every 30 seconds · you also get an alert on the bell (and on your phone if phone alerts are on)</p>

      <div className="sv-grid">
        <section className="panel">
          <div className="panel-heading"><div><h2>Visits</h2><p>Each card is one device. Steps show what they did.</p></div></div>
          <div className="sv-timeline">
            {!loading && sessions.length === 0 && <p className="sv-empty">No visits yet in this period.</p>}
            {byDay.map(group => (
              <div key={group.label}>
                <h3 className="sv-day">{group.label}</h3>
                {group.items.map(session => (
                  <article key={`${session.visitor}-${session.id}`} className={`sv-session ${session.mine ? 'mine' : ''}`}>
                    <div className="sv-session-head">
                      <span className="sv-device"><DeviceIcon device={session.device} /></span>
                      <div>
                        <strong>
                          {session.people.length ? session.people.join(', ') : `Visitor #${visitorNumbers[session.visitor]}`}
                        </strong>
                        <small>
                          {[session.device, session.browser, session.installed && 'installed app'].filter(Boolean).join(' · ')}
                          {session.people.length > 0 && ` · device #${visitorNumbers[session.visitor]}`}
                        </small>
                      </div>
                      <div className="sv-session-meta">
                        <time>{timeOf(session.start)}</time>
                        {session.mine ? <span className="sv-chip mine">You</span> : session.isNew ? <span className="sv-chip new">New</span> : <span className="sv-chip back">Returning</span>}
                      </div>
                    </div>
                    <ol className="sv-steps">
                      {session.steps.map(step => (
                        <li key={step.id} className={step.event}>
                          {step.event === 'sign_in' ? <LogIn size={14} /> : step.event === 'open' ? <Eye size={14} /> : <MousePointerClick size={14} />}
                          <span>{stepText(step)}{step.event === 'sign_in' && step.role && <em> · {roleLabels[step.role] || step.role}</em>}</span>
                          <time>{timeOf(step.at)}</time>
                        </li>
                      ))}
                    </ol>
                  </article>
                ))}
              </div>
            ))}
          </div>
        </section>

        <section className="panel">
          <div className="panel-heading"><div><h2>Who signed in</h2><p>Last sign-in for each account in this period</p></div></div>
          <ul className="sv-accounts">
            {!loading && accounts.length === 0 && <li className="sv-empty">Nobody has signed in yet.</li>}
            {accounts.map(item => (
              <li key={item.phone || item.name}>
                <div>
                  <strong>{item.name}{item.is_owner && <span className="sv-chip mine">You</span>}</strong>
                  <small>{roleLabels[item.role] || item.role} · {formatPhone(item.phone)}</small>
                </div>
                <span title={new Date(item.last_sign_in).toLocaleString()}>{timeAgo(item.last_sign_in)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  )
}
