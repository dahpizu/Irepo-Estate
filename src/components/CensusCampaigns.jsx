import { useEffect, useState } from 'react'
import { AlertCircle, ClipboardCheck, Plus, ShieldCheck } from 'lucide-react'
import { supabase } from '../lib/supabase'

export default function CensusCampaigns({ currentRole, availableZones, notify }) {
  const [campaigns, setCampaigns] = useState([])
  const [campaignZones, setCampaignZones] = useState([])
  const [assignments, setAssignments] = useState([])
  const [officers, setOfficers] = useState([])
  const [history, setHistory] = useState([])
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [selectedOfficer, setSelectedOfficer] = useState({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false

    async function loadCampaignData() {
      if (!supabase || currentRole !== 'central_admin') {
        setLoading(false)
        setCampaigns([])
        setCampaignZones([])
        setAssignments([])
        setOfficers([])
        setHistory([])
        return
      }

      setLoading(true)
      setError('')

      const [
        campaignResult,
        zoneResult,
        assignmentResult,
        officerResult,
        historyResult
      ] = await Promise.all([
        supabase
          .from('census_campaigns')
          .select('id, name, description, status, created_at, started_at, paused_at, closed_at')
          .order('created_at', { ascending: false }),
        supabase
          .from('census_campaign_zones')
          .select('campaign_id, zone_id'),
        supabase
          .from('census_campaign_officers')
          .select('campaign_id, officer_id, zone_id, assigned_at, revoked_at'),
        supabase
          .from('profiles')
          .select('id, full_name, zone_id')
          .eq('role', 'census_officer')
          .eq('active', true)
          .order('full_name'),
        supabase
          .from('census_campaign_history')
          .select('id, campaign_id, zone_id, officer_id, action, note, created_at')
          .order('created_at', { ascending: false })
          .limit(20)
      ])

      if (cancelled) return

      const results = [
        campaignResult,
        zoneResult,
        assignmentResult,
        officerResult,
        historyResult
      ]
      const failed = results.find(result => result.error)

      if (failed) {
        console.error('Campaign data could not be loaded:', failed.error.message)
        setError(failed.error.message)
      } else {
        setCampaigns(campaignResult.data || [])
        setCampaignZones(zoneResult.data || [])
        setAssignments(assignmentResult.data || [])
        setOfficers(officerResult.data || [])
        setHistory(historyResult.data || [])
      }

      setLoading(false)
    }

    loadCampaignData()

    return () => {
      cancelled = true
    }
  }, [currentRole, refresh])

  const zoneName = id =>
    availableZones.find(zone => zone.id === id)?.name || 'Unknown zone'

  const officerName = id =>
    officers.find(officer => officer.id === id)?.full_name || 'Census officer'

  async function runCampaignAction(action, campaignId, officerId) {
    if (!supabase || currentRole !== 'central_admin') {
      return notify('Only an authorised Central Admin can manage census campaigns.')
    }

    setBusy(true)

    let result

    if (action === 'create') {
      if (!name.trim()) {
        setBusy(false)
        return notify('Enter a name for the census campaign.')
      }

      result = await supabase.rpc('create_census_campaign', {
        p_name: name.trim(),
        p_description: description.trim() || null
      })
    } else if (action === 'status') {
      result = await supabase.rpc('set_census_campaign_status', {
        p_campaign_id: campaignId,
        p_new_status: officerId
      })
    } else if (action === 'assign') {
      if (!officerId) {
        setBusy(false)
        return notify('Choose a census officer first.')
      }

      result = await supabase.rpc('assign_census_officer', {
        p_campaign_id: campaignId,
        p_officer_id: officerId
      })
    } else if (action === 'revoke') {
      result = await supabase.rpc('revoke_census_officer_assignment', {
        p_campaign_id: campaignId,
        p_officer_id: officerId
      })
    }

    setBusy(false)

    if (result?.error) {
      console.error('Campaign action failed:', result.error.message)
      return notify(`Campaign action failed: ${result.error.message}`)
    }

    if (action === 'create') {
      setName('')
      setDescription('')
      notify('Campaign created successfully.')
    } else if (action === 'assign') {
      notify('Census officer assigned to the campaign.')
    } else if (action === 'revoke') {
      notify('Officer assignment revoked. The audit history is retained.')
    } else {
      notify('Campaign status updated.')
    }

    setRefresh(value => value + 1)
  }

  if (currentRole !== 'central_admin') {
    return (
      <section className="panel data-panel">
        <div className="empty-state">
          <ShieldCheck size={27} />
          <p>Central Admin access required</p>
          <span>Your current role cannot manage census campaigns.</span>
        </div>
      </section>
    )
  }

  if (!supabase) {
    return (
      <section className="panel data-panel">
        <div className="empty-state">
          <AlertCircle size={27} />
          <p>Supabase is not configured.</p>
        </div>
      </section>
    )
  }

  const inputStyle = {
    width: '100%',
    padding: '10px 11px',
    border: '1px solid #dce3ed',
    borderRadius: '7px',
    background: '#fff',
    color: '#253246',
    font: 'inherit',
    fontSize: '12px'
  }

  const activeAssignment = (campaignId, officerId) =>
    assignments.some(item =>
      item.campaign_id === campaignId &&
      item.officer_id === officerId &&
      !item.revoked_at
    )

  const statusStyle = status => ({
    display: 'inline-block',
    padding: '5px 8px',
    borderRadius: '6px',
    background: status === 'active' ? '#e5f7ed' :
      status === 'closed' ? '#edf0f4' :
      status === 'paused' ? '#fff2df' : '#eaf2ff',
    color: status === 'active' ? '#187346' :
      status === 'closed' ? '#596579' :
      status === 'paused' ? '#996018' : '#1c58b6',
    fontSize: '10px',
    fontWeight: 700,
    textTransform: 'capitalize'
  })

  return (
    <div style={{ display: 'grid', gap: '18px' }}>
      <section className="panel data-panel">
        <div className="panel-heading">
          <div>
            <h2>Create a census campaign</h2>
            <p>Campaigns organise temporary census access across Zones A–D.</p>
          </div>
          <span className="count-pill">Central Admin</span>
        </div>

        <form
          onSubmit={event => {
            event.preventDefault()
            runCampaignAction('create')
          }}
          style={{ padding: '18px', display: 'grid', gap: '12px' }}
        >
          <label style={{ display: 'grid', gap: '6px', fontSize: '12px', fontWeight: 600 }}>
            Campaign name *
            <input
              style={inputStyle}
              required
              maxLength={120}
              placeholder="e.g. 2026 Estate Census"
              value={name}
              onChange={event => setName(event.target.value)}
            />
          </label>
          <label style={{ display: 'grid', gap: '6px', fontSize: '12px', fontWeight: 600 }}>
            Description
            <textarea
              style={{ ...inputStyle, minHeight: '72px', resize: 'vertical' }}
              maxLength={1000}
              placeholder="Optional purpose, scope, or instructions"
              value={description}
              onChange={event => setDescription(event.target.value)}
            />
          </label>
          <div style={{ fontSize: '11px', color: '#687588', lineHeight: 1.6 }}>
            Campaign creation uses the database function, which registers the campaign and its four zone records. Creation does not start the campaign automatically.
          </div>
          <div>
            <button className="button button-primary" type="submit" disabled={busy}>
              <Plus size={16} /> Create campaign
            </button>
          </div>
        </form>
      </section>

      <section className="panel data-panel">
        <div className="panel-heading">
          <div>
            <h2>Campaign register</h2>
            <p>Start, pause, resume, or close census campaigns.</p>
          </div>
          <button
            type="button"
            className="button button-secondary"
            disabled={loading || busy}
            onClick={() => setRefresh(value => value + 1)}
          >
            Refresh
          </button>
        </div>

        {loading ? (
          <div className="empty-state"><p>Loading campaign data…</p></div>
        ) : error ? (
          <div className="empty-state">
            <AlertCircle size={25} />
            <p>Campaign data could not be loaded.</p>
            <small>{error}</small>
            <button className="button button-secondary" onClick={() => setRefresh(value => value + 1)}>
              Retry
            </button>
          </div>
        ) : campaigns.length === 0 ? (
          <div className="empty-state">
            <ClipboardCheck size={27} />
            <p>No census campaigns yet</p>
            <span>Create a campaign above to get started.</span>
          </div>
        ) : (
          <div style={{ padding: '16px', display: 'grid', gap: '14px' }}>
            {campaigns.map(campaign => {
              const coveredZones = campaignZones
                .filter(item => item.campaign_id === campaign.id)
                .map(item => zoneName(item.zone_id))

              const campaignAssignments = assignments.filter(
                item => item.campaign_id === campaign.id
              )

              const currentStatus = String(campaign.status).toLowerCase()

              return (
                <article
                  key={campaign.id}
                  style={{
                    border: '1px solid #e5eaf1',
                    borderRadius: '10px',
                    padding: '15px',
                    display: 'grid',
                    gap: '12px'
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <div>
                      <h3 style={{ margin: '0 0 5px', fontSize: '14px', color: '#253246' }}>
                        {campaign.name}
                      </h3>
                      <p style={{ margin: 0, color: '#687588', fontSize: '11px', lineHeight: 1.6 }}>
                        {campaign.description || 'No description provided.'}
                      </p>
                    </div>
                    <span style={statusStyle(currentStatus)}>{currentStatus}</span>
                  </div>

                  <div style={{ fontSize: '11px', color: '#687588', lineHeight: 1.8 }}>
                    <strong>Zones:</strong> {coveredZones.length ? coveredZones.join(', ') : 'No zone records visible'}
                    <br />
                    <strong>Created:</strong> {new Date(campaign.created_at).toLocaleString()}
                  </div>

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    {currentStatus === 'created' && (
                      <button
                        type="button"
                        className="button button-primary"
                        disabled={busy}
                        onClick={() => runCampaignAction('status', campaign.id, 'active')}
                      >
                        Start campaign
                      </button>
                    )}
                    {currentStatus === 'active' && (
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={busy}
                        onClick={() => runCampaignAction('status', campaign.id, 'paused')}
                      >
                        Pause campaign
                      </button>
                    )}
                    {currentStatus === 'paused' && (
                      <button
                        type="button"
                        className="button button-primary"
                        disabled={busy}
                        onClick={() => runCampaignAction('status', campaign.id, 'active')}
                      >
                        Resume campaign
                      </button>
                    )}
                    {currentStatus !== 'closed' && (
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm('Close this campaign? Census access through this campaign will no longer be active.')) {
                            runCampaignAction('status', campaign.id, 'closed')
                          }
                        }}
                      >
                        Close campaign
                      </button>
                    )}
                  </div>

                  <div style={{ borderTop: '1px solid #edf0f4', paddingTop: '12px', display: 'grid', gap: '10px' }}>
                    <strong style={{ fontSize: '12px' }}>Census officer assignments</strong>

                    <form
                      onSubmit={event => {
                        event.preventDefault()
                        runCampaignAction('assign', campaign.id, selectedOfficer[campaign.id])
                      }}
                      style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}
                    >
                      <select
                        aria-label={`Officer for ${campaign.name}`}
                        style={{ ...inputStyle, flex: '1 1 210px', minWidth: 0 }}
                        value={selectedOfficer[campaign.id] || ''}
                        onChange={event => setSelectedOfficer(old => ({
                          ...old,
                          [campaign.id]: event.target.value
                        }))}
                      >
                        <option value="">Choose an active census officer</option>
                        {officers.map(officer => (
                          <option
                            key={officer.id}
                            value={officer.id}
                            disabled={activeAssignment(campaign.id, officer.id)}
                          >
                            {officer.full_name || 'Unnamed officer'} — {zoneName(officer.zone_id)}
                            {activeAssignment(campaign.id, officer.id) ? ' (assigned)' : ''}
                          </option>
                        ))}
                      </select>
                      <button
                        type="submit"
                        className="button button-primary"
                        disabled={busy || currentStatus === 'closed' || !selectedOfficer[campaign.id]}
                      >
                        Assign officer
                      </button>
                    </form>

                    {campaignAssignments.length === 0 ? (
                      <p style={{ margin: 0, color: '#8994a4', fontSize: '11px' }}>
                        No officer assignments recorded.
                      </p>
                    ) : (
                      <div style={{ display: 'grid', gap: '8px' }}>
                        {campaignAssignments.map(assignment => (
                          <div
                            key={`${assignment.campaign_id}-${assignment.officer_id}`}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '10px',
                              flexWrap: 'wrap',
                              background: '#f7f9fc',
                              borderRadius: '7px',
                              padding: '10px'
                            }}
                          >
                            <div style={{ fontSize: '11px', lineHeight: 1.7 }}>
                              <strong>{officerName(assignment.officer_id)}</strong>
                              <br />
                              <span style={{ color: '#687588' }}>
                                {zoneName(assignment.zone_id)} · {assignment.revoked_at ? 'Revoked' : 'Assigned'}
                              </span>
                            </div>
                            {!assignment.revoked_at && (
                              <button
                                type="button"
                                className="button button-secondary"
                                disabled={busy}
                                onClick={() => {
                                  if (window.confirm('Revoke this officer assignment? The assignment history will be retained.')) {
                                    runCampaignAction('revoke', campaign.id, assignment.officer_id)
                                  }
                                }}
                              >
                                Revoke assignment
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </section>

      <section className="panel data-panel">
        <div className="panel-heading">
          <div>
            <h2>Recent campaign history</h2>
            <p>Latest recorded campaign and assignment actions.</p>
          </div>
        </div>
        {history.length === 0 ? (
          <div className="empty-state"><p>No campaign history entries visible.</p></div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>TIME</th>
                  <th>ACTION</th>
                  <th>ZONE</th>
                  <th>OFFICER</th>
                  <th>NOTE</th>
                </tr>
              </thead>
              <tbody>
                {history.map(entry => (
                  <tr key={entry.id}>
                    <td>{new Date(entry.created_at).toLocaleString()}</td>
                    <td>{entry.action}</td>
                    <td>{entry.zone_id ? zoneName(entry.zone_id) : 'All zones'}</td>
                    <td>{entry.officer_id ? officerName(entry.officer_id) : '—'}</td>
                    <td>{entry.note || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="role-notice">
          <ShieldCheck size={17} />
          <span>
            Campaign and assignment changes use authorised database functions. Revoked assignments and closed campaigns are retained for audit purposes; this screen does not delete officer accounts or census records.
          </span>
        </div>
      </section>
    </div>
  )
}
