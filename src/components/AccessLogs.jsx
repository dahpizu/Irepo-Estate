import { useEffect, useState } from 'react'
import { AlertCircle, RefreshCw } from 'lucide-react'
import { supabase } from '../lib/supabase'
import { Empty, Status } from './RecordDisplay'

function formatDateTime(value) {
  return new Date(value).toLocaleString([], {
    day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'
  })
}

// Real gate activity from public.gate_access_logs (latest 200 events).
export default function AccessLogs() {
  const [logs, setLogs] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    let cancelled = false

    async function loadLogs() {
      const { data, error: loadError } = await supabase
        .from('gate_access_logs')
        .select('id, occurred_at, gate_type, direction, event_type, result, notes, resident:residents(full_name, person_code), officer:profiles(full_name, username), zone:zones(name)')
        .order('occurred_at', { ascending: false })
        .limit(200)

      if (cancelled) return
      setError(loadError ? loadError.message : '')
      setLogs(data || [])
      setLoading(false)
    }

    loadLogs()
    return () => {
      cancelled = true
    }
  }, [refresh])

  return (
    <section className="panel data-panel">
      <div className="panel-heading">
        <div>
          <h2>Gate access activity</h2>
          <p>Every code check recorded at the estate gates (latest 200)</p>
        </div>
        <button type="button" className="text-button" onClick={() => { setLoading(true); setRefresh(value => value + 1) }}>
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {error ? (
        <div className="empty-state"><AlertCircle size={24} /><p>Gate activity could not be loaded.</p><span>{error}</span></div>
      ) : loading ? (
        <div className="empty-state"><p>Loading gate activity…</p></div>
      ) : logs.length === 0 ? (
        <Empty />
      ) : (
        <div className="table-scroll">
          <table>
            <thead>
              <tr><th>TIME</th><th>GATE</th><th>PERSON</th><th>ZONE</th><th>OFFICER</th><th>DETAIL</th><th>RESULT</th></tr>
            </thead>
            <tbody>
              {logs.map(item => (
                <tr key={item.id}>
                  <td>{formatDateTime(item.occurred_at)}</td>
                  <td>{item.gate_type === 'vehicle' ? 'Vehicle' : 'Pedestrian'} · {item.direction}</td>
                  <td>{item.resident?.full_name || (item.event_type === 'visitor' ? 'Visitor' : '—')}{item.resident?.person_code && <span className="code-cell"> {item.resident.person_code}</span>}</td>
                  <td>{item.zone?.name || '—'}</td>
                  <td>{item.officer?.full_name || item.officer?.username || '—'}</td>
                  <td>{item.notes || '—'}</td>
                  <td><Status value={item.result === 'allowed' ? 'Allowed' : 'Denied'} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
