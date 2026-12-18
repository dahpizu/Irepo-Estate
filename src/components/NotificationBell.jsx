import { useEffect, useRef, useState } from 'react'
import {
  Bell, BellOff, BellRing, CheckCheck, Smartphone, ClipboardCheck, DoorOpen, KeyRound, LogIn, LogOut,
  PartyPopper, ShieldAlert, Ticket, UserPlus, X, Eye
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { isIos, phoneAlertStatus, turnOffPhoneAlerts, turnOnPhoneAlerts } from '../lib/push'
import './NotificationBell.css'

// Icon and colour for each kind of notification the database sends.
const kinds = {
  visitor_arrived: { icon: LogIn, tone: 'good' },
  visitor_left: { icon: LogOut, tone: 'info' },
  visitor_refused: { icon: ShieldAlert, tone: 'bad' },
  pass_used: { icon: DoorOpen, tone: 'info' },
  pass_refused: { icon: ShieldAlert, tone: 'bad' },
  pass_ready: { icon: KeyRound, tone: 'good' },
  pass_cancelled: { icon: KeyRound, tone: 'bad' },
  visitor_expected: { icon: Ticket, tone: 'info' },
  visitor_code_by_office: { icon: Ticket, tone: 'good' },
  visitor_code_cancelled: { icon: Ticket, tone: 'muted' },
  approval_waiting: { icon: ClipboardCheck, tone: 'warn' },
  record_approved: { icon: ClipboardCheck, tone: 'good' },
  record_rejected: { icon: ClipboardCheck, tone: 'bad' },
  new_occupant: { icon: UserPlus, tone: 'info' },
  welcome: { icon: PartyPopper, tone: 'good' },
  site_visit: { icon: Eye, tone: 'info' },
  site_sign_in: { icon: LogIn, tone: 'good' }
}

function timeAgo(value) {
  const seconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000)
  if (seconds < 60) return 'Just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)} d ago`
  return new Date(value).toLocaleDateString([], { day: 'numeric', month: 'short' })
}


// The bell in the staff top bar and the resident portal header. Shows the
// signed-in person's notifications live, and phone/browser pop-ups for new
// ones once they allow them.
export default function NotificationBell({ profileId, onOpenLink, onNew, className = '' }) {
  const onNewRef = useRef(onNew)
  useEffect(() => {
    onNewRef.current = onNew
  }, [onNew])
  const [items, setItems] = useState([])
  const [open, setOpen] = useState(false)
  const [alerts, setAlerts] = useState('checking')
  const [alertsBusy, setAlertsBusy] = useState(false)
  const [alertsError, setAlertsError] = useState('')
  const panelRef = useRef(null)

  useEffect(() => {
    if (!profileId) return undefined
    let cancelled = false

    async function load() {
      const { data, error } = await supabase
        .from('notifications')
        .select('id, kind, title, body, link, created_at, read_at')
        .order('created_at', { ascending: false })
        .limit(40)
      if (!cancelled && !error) setItems(data || [])
    }

    load()

    const channel = supabase
      .channel(`notifications-${profileId}`)
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'notifications',
        filter: `profile_id=eq.${profileId}`
      }, payload => {
        const item = payload.new
        setItems(current => [item, ...current.filter(old => old.id !== item.id)].slice(0, 40))
        onNewRef.current?.(item)
      })
      .subscribe()

    // Fallback in case the live connection drops.
    const timer = window.setInterval(load, 60000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      supabase.removeChannel(channel)
    }
  }, [profileId])

  useEffect(() => {
    if (!profileId) return undefined
    let cancelled = false
    phoneAlertStatus()
      .then(status => { if (!cancelled) setAlerts(status) })
      .catch(() => { if (!cancelled) setAlerts('off') })
    return () => {
      cancelled = true
    }
  }, [profileId])

  useEffect(() => {
    if (!open) return undefined
    const close = event => {
      if (event.key === 'Escape') setOpen(false)
      if (event.type === 'mousedown' && panelRef.current && !panelRef.current.contains(event.target)) setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  const unread = items.filter(item => !item.read_at).length

  async function markRead(ids) {
    if (!ids.length) return
    const now = new Date().toISOString()
    setItems(current => current.map(item => (ids.includes(item.id) ? { ...item, read_at: item.read_at || now } : item)))
    await supabase.from('notifications').update({ read_at: now }).in('id', ids)
  }

  async function clearAll() {
    const ids = items.map(item => item.id)
    setItems([])
    if (ids.length) await supabase.from('notifications').delete().in('id', ids)
  }

  async function switchAlerts(on) {
    setAlertsBusy(true)
    setAlertsError('')
    try {
      setAlerts(on ? await turnOnPhoneAlerts() : await turnOffPhoneAlerts())
    } catch (error) {
      setAlertsError(error?.message ? `Couldn't change phone alerts: ${error.message}` : "Couldn't change phone alerts.")
    } finally {
      setAlertsBusy(false)
    }
  }

  function openItem(item) {
    if (!item.read_at) markRead([item.id])
    setOpen(false)
    if (item.link && onOpenLink) onOpenLink(item.link)
  }

  return (
    <div className={`nb ${className}`} ref={panelRef}>
      <button
        type="button"
        className={`nb-trigger ${unread ? 'has-unread' : ''}`}
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
      >
        {unread ? <BellRing size={19} /> : <Bell size={19} />}
        {unread > 0 && <span className="nb-count">{unread > 9 ? '9+' : unread}</span>}
      </button>

      {open && (
        <section className="nb-panel" aria-label="Notifications">
          <header className="nb-head">
            <strong>Notifications</strong>
            <div>
              {unread > 0 && (
                <button type="button" className="nb-link" onClick={() => markRead(items.filter(i => !i.read_at).map(i => i.id))}>
                  <CheckCheck size={15} /> Mark all read
                </button>
              )}
              <button type="button" className="nb-close" aria-label="Close" onClick={() => setOpen(false)}><X size={16} /></button>
            </div>
          </header>

          {alerts === 'off' && (
            <button type="button" className="nb-popups" onClick={() => switchAlerts(true)} disabled={alertsBusy}>
              <Smartphone size={16} />
              <span><strong>{alertsBusy ? 'Turning on…' : 'Turn on phone alerts'}</strong>Get an alert on this phone or computer the moment something happens, even when the app is closed.</span>
            </button>
          )}
          {alerts === 'needs-install' && (
            <div className="nb-popups static">
              <Smartphone size={16} />
              <span><strong>Get alerts on your iPhone</strong>Tap the Share button, choose <b>Add to Home Screen</b>, then open Irepo Estate from your home screen and turn on alerts here.</span>
            </div>
          )}
          {alerts === 'blocked' && (
            <div className="nb-popups static muted">
              <BellOff size={16} />
              <span><strong>Alerts are blocked</strong>{isIos() ? 'Allow notifications for Irepo Estate in your iPhone Settings → Notifications.' : "Allow notifications for this site in your browser's site settings, then reload."}</span>
            </div>
          )}
          {alertsError && <p className="nb-error">{alertsError}</p>}

          <div className="nb-list">
            {items.length === 0 ? (
              <div className="nb-empty">
                <Bell size={22} />
                <p>You're all caught up.</p>
                <span>Gate activity, visitor codes and approvals will show here.</span>
              </div>
            ) : items.map(item => {
              const meta = kinds[item.kind] || { icon: Bell, tone: 'info' }
              const Icon = meta.icon
              return (
                <button key={item.id} type="button" className={`nb-item ${item.read_at ? '' : 'unread'}`} onClick={() => openItem(item)}>
                  <span className={`nb-icon ${meta.tone}`}><Icon size={16} /></span>
                  <span className="nb-text">
                    <strong>{item.title}</strong>
                    {item.body && <span>{item.body}</span>}
                    <small>{timeAgo(item.created_at)}</small>
                  </span>
                  {!item.read_at && <i className="nb-dot" aria-hidden="true" />}
                </button>
              )
            })}
          </div>

          {(items.length > 0 || alerts === 'on') && (
            <footer className="nb-foot">
              {alerts === 'on'
                ? <span className="nb-on"><Smartphone size={13} /> Phone alerts on · <button type="button" className="nb-link small" onClick={() => switchAlerts(false)} disabled={alertsBusy}>Turn off</button></span>
                : <span />}
              {items.length > 0 && <button type="button" className="nb-link" onClick={clearAll}>Clear all</button>}
            </footer>
          )}
        </section>
      )}
    </div>
  )
}
