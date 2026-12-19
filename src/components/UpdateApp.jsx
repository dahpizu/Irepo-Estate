import { useCallback, useEffect, useState } from 'react'
import { CheckCircle2, CloudOff, RefreshCw } from 'lucide-react'

const JUST_UPDATED = 'irepo.justUpdated'

// The build's main script name changes with every release (index-<hash>.js).
function scriptName(html) {
  return html.match(/assets\/index-[\w-]+\.js/)?.[0] || ''
}

function currentScript() {
  const tag = [...document.scripts].find(script => /assets\/index-[\w-]+\.js/.test(script.src))
  return tag ? scriptName(tag.src) : ''
}

async function latestScript() {
  const response = await fetch(`./index.html?check=${Date.now()}`, { cache: 'no-store' })
  if (!response.ok) throw new Error('Could not check for updates')
  return scriptName(await response.text())
}

// "Update app" in the top bar: shows when a newer version is out, and on tap
// fetches the newest version, refreshes the offline copy and reloads.
export default function UpdateApp({ online }) {
  const [state, setState] = useState(() => (sessionStorage.getItem(JUST_UPDATED) ? 'done' : 'idle'))
  const [hasUpdate, setHasUpdate] = useState(false)

  const check = useCallback(async () => {
    if (!navigator.onLine) return
    try {
      const latest = await latestScript()
      const mine = currentScript()
      setHasUpdate(Boolean(latest && mine && latest !== mine))
    } catch {
      // Try again later.
    }
  }, [])

  useEffect(() => {
    sessionStorage.removeItem(JUST_UPDATED)
    const doneTimer = window.setTimeout(() => setState(value => (value === 'done' ? 'idle' : value)), 4000)
    const first = window.setTimeout(check, 3000)
    const timer = window.setInterval(check, 10 * 60 * 1000)
    const onVisible = () => { if (document.visibilityState === 'visible') check() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearTimeout(doneTimer)
      window.clearTimeout(first)
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [check])

  async function update() {
    if (!navigator.onLine || state === 'updating') return
    setState('updating')
    try {
      // Refresh the browser's copy of the page, then the offline copy.
      await fetch('./', { cache: 'reload' }).catch(() => {})
      await fetch('./index.html', { cache: 'reload' }).catch(() => {})
      const registration = await navigator.serviceWorker?.getRegistration?.()
      await registration?.update?.().catch(() => {})
      if (window.caches) {
        const names = await caches.keys()
        await Promise.all(names.filter(name => name.startsWith('irepo-shell-')).map(name => caches.delete(name)))
      }
    } finally {
      sessionStorage.setItem(JUST_UPDATED, '1')
      window.location.reload()
    }
  }

  if (!online) {
    return <div className="update-app is-offline" role="status"><CloudOff size={15} /> <span>Offline</span></div>
  }

  return (
    <button
      type="button"
      className={`update-app ${hasUpdate ? 'has-update' : ''} ${state}`}
      onClick={update}
      disabled={state === 'updating'}
      title={hasUpdate ? 'A newer version is ready. Tap to update.' : 'Get the latest version of the app'}
    >
      {state === 'done' ? <CheckCircle2 size={15} /> : <RefreshCw size={15} className={state === 'updating' ? 'spinning' : ''} />}
      <span>{state === 'updating' ? 'Updating…' : state === 'done' ? 'Up to date' : hasUpdate ? 'Update ready' : <>Update<span className="ua-extra"> app</span></>}</span>
      {hasUpdate && state === 'idle' && <i aria-hidden="true" />}
    </button>
  )
}
