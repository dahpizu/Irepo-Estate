import { Suspense, lazy } from 'react'
import App from './App.jsx'
import { useProfile } from './lib/profile'

const ResidentPortal = lazy(() => import('./components/ResidentPortal.jsx'))

// Residents and landlords get their own portal; staff get the estate app.
export default function Workspace() {
  const profile = useProfile()

  if (profile?.role === 'resident') {
    return (
      <Suspense fallback={<div className="auth-loading" role="status"><span className="auth-spinner" /><p>Loading your portal…</p></div>}>
        <ResidentPortal />
      </Suspense>
    )
  }

  return <App />
}
