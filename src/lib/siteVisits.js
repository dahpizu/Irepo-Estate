// Records site visits for the owner's "Site Visits" page. No IP address or
// personal data is sent: just a random id for this browser and the kind of device.
import { supabase } from './supabase'

const KEY = 'irepo.visitor'

function visitorId() {
  try {
    let id = localStorage.getItem(KEY)
    if (!id) {
      id = crypto.randomUUID()
      localStorage.setItem(KEY, id)
    }
    return id
  } catch {
    return crypto.randomUUID()
  }
}

function deviceInfo() {
  const ua = navigator.userAgent || ''
  const device = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
      : /Android/.test(ua) ? (/Mobile/.test(ua) ? 'Android phone' : 'Android tablet')
        : /Windows/.test(ua) ? 'Windows computer'
          : /Macintosh/.test(ua) ? 'Mac'
            : /Linux/.test(ua) ? 'Linux computer' : 'Unknown device'
  const browser = /SamsungBrowser/.test(ua) ? 'Samsung Internet'
    : /OPR\/|Opera/.test(ua) ? 'Opera'
      : /Edg\//.test(ua) ? 'Edge'
        : /FBAN|FBAV|Instagram/.test(ua) ? 'Facebook/Instagram'
          : /WhatsApp/.test(ua) ? 'WhatsApp'
            : /CriOS|Chrome\//.test(ua) ? 'Chrome'
              : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
                : /Safari\//.test(ua) ? 'Safari' : 'Other browser'
  const installed = window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true
  return { device, browser, installed: Boolean(installed) }
}

export function logVisit(event, detail = null) {
  if (!supabase || !navigator.onLine) return
  if (/^(localhost|127\.)/.test(window.location.hostname)) return
  const { device, browser, installed } = deviceInfo()
  supabase.rpc('log_site_visit', {
    p_visitor: visitorId(),
    p_event: event,
    p_detail: detail,
    p_device: device,
    p_browser: browser,
    p_installed: installed
  }).then(() => {}, () => {})
}
