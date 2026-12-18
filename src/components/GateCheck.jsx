import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Camera, Car, Check, CircleCheck, CircleX, CloudOff, Delete, Flashlight, FlashlightOff,
  Footprints, House, Keyboard, LogIn, LogOut, RefreshCw, TriangleAlert, User, Users,
  Volume2, VolumeX, Wifi, X
} from 'lucide-react'
import { supabase } from '../lib/supabase'
import { checkOffline, getPack, getQueue, isNetworkError, refreshPack, syncQueue } from '../lib/offlineGate'
import './GateCheck.css'

// Only these characters are ever used in a code, so the keypad shows nothing else.
const DIGITS = '23456789'.split('')
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('')
const CODE_LENGTH = 6
const CODE_PATTERN = /^[2-9A-HJ-NP-Z]{6}$|^[2-9A-HJ-NP-Z]{8}$/

const roleLabels = {
  landlord: 'Landlord',
  tenant: 'Tenant',
  owner: 'Shop owner',
  family_member: 'Resident',
  staff: 'Staff',
  other: 'Resident'
}
const vehicleTypeLabels = { car: 'Car', suv: 'SUV', motorcycle: 'Motorcycle', van: 'Van', bus: 'Bus', truck: 'Truck', other: 'Vehicle' }

function cleanCode(value) {
  return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}

function formatTime(value) {
  return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

function minutesAgo(value) {
  const minutes = Math.round((Date.now() - new Date(value).getTime()) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.round(minutes / 60)} h ago`
}

// ---- Feedback: sound, vibration and a spoken word, so the guard does not need to read.
let audioContext = null
function beep(ok) {
  try {
    audioContext = audioContext || new (window.AudioContext || window.webkitAudioContext)()
    const notes = ok ? [[660, 0], [990, 0.14]] : [[220, 0], [180, 0.22]]
    notes.forEach(([frequency, at]) => {
      const osc = audioContext.createOscillator()
      const gain = audioContext.createGain()
      osc.type = ok ? 'sine' : 'square'
      osc.frequency.value = frequency
      const start = audioContext.currentTime + at
      gain.gain.setValueAtTime(0.0001, start)
      gain.gain.exponentialRampToValueAtTime(ok ? 0.25 : 0.12, start + 0.02)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + (ok ? 0.18 : 0.3))
      osc.connect(gain).connect(audioContext.destination)
      osc.start(start)
      osc.stop(start + 0.35)
    })
  } catch {
    // Sound is a bonus; ignore devices that block it.
  }
}

function announce(result, soundOn) {
  const ok = result.decision === 'allowed'
  navigator.vibrate?.(ok ? [80] : [250, 120, 250])
  if (!soundOn) return
  beep(ok)
  try {
    if (!window.speechSynthesis) return
    window.speechSynthesis.cancel()
    const people = result.party_size > 1 ? `. ${result.party_size} people` : ''
    const words = ok
      ? (result.direction === 'exit' ? 'O K. Let out' : `Let in${people}`)
      : 'Stop. Do not let in'
    const speech = new SpeechSynthesisUtterance(words)
    speech.rate = 0.95
    window.setTimeout(() => window.speechSynthesis.speak(speech), 380)
  } catch {
    // Speech is optional.
  }
}

// ---- Camera scanner: uses the phone's built-in QR reader when it has one,
// otherwise a small QR library that is only downloaded when needed.
function QrScanner({ onCode, onClose }) {
  const videoRef = useRef(null)
  const [problem, setProblem] = useState('')
  const [torch, setTorch] = useState(null) // null = not available
  const trackRef = useRef(null)

  useEffect(() => {
    let stream = null
    let stopped = false
    let frame = 0
    let lastScan = 0
    let detector = null
    let jsQR = null
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })

    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setProblem('This phone cannot open the camera here. Use TYPE CODE instead.')
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        })
      } catch (error) {
        setProblem(error?.name === 'NotAllowedError'
          ? 'Camera permission was refused. Allow the camera for this site in the phone settings, or use TYPE CODE.'
          : 'The camera could not start. Use TYPE CODE instead.')
        return
      }
      if (stopped) { stream.getTracks().forEach(track => track.stop()); return }

      const track = stream.getVideoTracks()[0]
      trackRef.current = track
      if (track?.getCapabilities?.().torch) setTorch(false)

      const video = videoRef.current
      video.srcObject = stream
      await video.play().catch(() => {})

      if ('BarcodeDetector' in window) {
        try {
          const formats = await window.BarcodeDetector.getSupportedFormats()
          if (formats.includes('qr_code')) detector = new window.BarcodeDetector({ formats: ['qr_code'] })
        } catch {
          detector = null
        }
      }
      if (!detector) jsQR = (await import('jsqr')).default

      const tick = async time => {
        if (stopped) return
        frame = requestAnimationFrame(tick)
        if (time - lastScan < 160 || video.readyState < 2) return
        lastScan = time
        let text = ''
        try {
          if (detector) {
            const found = await detector.detect(video)
            text = found[0]?.rawValue || ''
          } else {
            const width = 480
            const height = Math.round(width * (video.videoHeight / video.videoWidth)) || 360
            canvas.width = width
            canvas.height = height
            context.drawImage(video, 0, 0, width, height)
            const image = context.getImageData(0, 0, width, height)
            text = jsQR(image.data, width, height, { inversionAttempts: 'dontInvert' })?.data || ''
          }
        } catch {
          // Unreadable frame; try the next one.
        }
        if (text && !stopped) {
          stopped = true
          cancelAnimationFrame(frame)
          onCode(text)
        }
      }
      frame = requestAnimationFrame(tick)
    }

    start()
    return () => {
      stopped = true
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach(track => track.stop())
    }
  }, [onCode])

  async function toggleTorch() {
    const next = !torch
    try {
      await trackRef.current?.applyConstraints({ advanced: [{ torch: next }] })
      setTorch(next)
    } catch {
      setTorch(null)
    }
  }

  return (
    <div className="gc-scanner" role="dialog" aria-label="Scan a code">
      <video ref={videoRef} playsInline muted />
      <div className="gc-scan-frame" aria-hidden="true"><span /><i /></div>
      <p className="gc-scan-hint">{problem || 'Point the camera at the QR code'}</p>
      <div className="gc-scan-actions">
        {torch !== null && (
          <button type="button" className="gc-round" onClick={toggleTorch} aria-label={torch ? 'Torch off' : 'Torch on'}>
            {torch ? <FlashlightOff size={28} /> : <Flashlight size={28} />}
          </button>
        )}
        <button type="button" className="gc-round close" onClick={onClose} aria-label="Close camera">
          <X size={34} />
        </button>
      </div>
    </div>
  )
}

// ---- Big on-screen keypad with only the characters a code can contain.
function CodePad({ value, onChange, onSubmit, onClose }) {
  useEffect(() => {
    function onKey(event) {
      if (event.key === 'Backspace') { onChange(value.slice(0, -1)); event.preventDefault() }
      else if (event.key === 'Enter') onSubmit(value)
      else if (event.key === 'Escape') onClose()
      else {
        const key = event.key.toUpperCase()
        if (key.length === 1 && (DIGITS.includes(key) || LETTERS.includes(key)) && value.length < CODE_LENGTH) {
          onChange(value + key)
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [value, onChange, onSubmit, onClose])

  const press = key => {
    if (value.length >= CODE_LENGTH) return
    navigator.vibrate?.(12)
    onChange(value + key)
  }

  return (
    <div className="gc-pad" role="dialog" aria-label="Type a code">
      <div className="gc-pad-top">
        <button type="button" className="gc-back" onClick={onClose} aria-label="Back"><X size={26} /></button>
        <div className="gc-boxes" aria-live="polite" aria-label={`Code: ${value.split('').join(' ')}`}>
          {Array.from({ length: CODE_LENGTH }, (_, index) => (
            <span key={index} className={`${value[index] ? 'filled' : ''} ${index === value.length ? 'next' : ''}`}>{value[index] || ''}</span>
          ))}
        </div>
      </div>
      <div className="gc-keys">
        {DIGITS.map(key => <button type="button" key={key} className="digit" onClick={() => press(key)}>{key}</button>)}
        {LETTERS.map(key => <button type="button" key={key} onClick={() => press(key)}>{key}</button>)}
      </div>
      <div className="gc-pad-actions">
        <button type="button" className="gc-delete" onClick={() => onChange(value.slice(0, -1))} disabled={!value} aria-label="Delete last">
          <Delete size={30} />
        </button>
        <button type="button" className="gc-go" onClick={() => onSubmit(value)} disabled={value.length < CODE_LENGTH}>
          <Check size={30} strokeWidth={3} /> CHECK
        </button>
      </div>
    </div>
  )
}

// ---- Full-screen answer: colour, big symbol and the key facts.
function GateAnswer({ result, onScan, onDone }) {
  const ok = result.decision === 'allowed'
  const isVisitor = result.entry_type === 'visitor'
  const vehicles = Array.isArray(result.vehicles) ? result.vehicles : []
  const atCarGate = result.gate_type === 'vehicle'
  const carWarning = ok && atCarGate && result.direction === 'entry' && vehicles.length === 0 && result.resident_name
  const people = Math.min(result.party_size || 1, 12)

  return (
    <div className={`gc-answer ${ok ? 'ok' : 'stop'}`} role="alertdialog" aria-live="assertive">
      <div className="gc-answer-head">
        <div className="gc-answer-icon">{ok ? <CircleCheck size={92} strokeWidth={2.2} /> : <CircleX size={92} strokeWidth={2.2} />}</div>
        <h2>{ok ? (result.direction === 'exit' ? 'OK — LET OUT' : 'LET IN') : 'STOP'}</h2>
        <p>{ok ? result.reason : `Do not let in · ${result.reason}`}</p>
        {result.offline && <em className="gc-offline-tag"><CloudOff size={14} /> Checked without internet</em>}
      </div>

      {result.resident_name && (
        <div className="gc-answer-card">
          <div className="gc-who">
            <span className="gc-who-icon">{isVisitor ? (people > 1 ? <Users size={30} /> : <User size={30} />) : <House size={30} />}</span>
            <div>
              <small>{isVisitor ? 'VISITOR' : (roleLabels[result.resident_role] || 'Resident').toUpperCase()}</small>
              <strong>{result.resident_name}</strong>
            </div>
          </div>

          {isVisitor && people > 1 && (
            <div className="gc-people" aria-label={`${people} people`}>
              <div>{Array.from({ length: people }, (_, index) => <User key={index} size={26} />)}</div>
              <strong>{result.party_size} people</strong>
            </div>
          )}

          <div className="gc-where">
            <House size={20} />
            <span>
              {isVisitor && result.host_name && <><b>Visiting {result.host_name}</b><br /></>}
              {result.property_address}
              {result.zone_name && <small> · {result.zone_name}</small>}
            </span>
          </div>

          {vehicles.length > 0 && (
            <div className="gc-cars">
              <small><Car size={16} /> {isVisitor ? 'CAR' : vehicles.length > 1 ? `${vehicles.length} CARS` : 'CAR'}</small>
              {vehicles.map(vehicle => (
                <div key={vehicle.plate} className="gc-car">
                  <span className="gc-plate">{vehicle.plate}</span>
                  <span>{isVisitor ? 'Plate given by host' : [vehicle.colour, vehicle.make || vehicleTypeLabels[vehicle.type]].filter(Boolean).join(' ')}</span>
                </div>
              ))}
            </div>
          )}

          {carWarning && (
            <div className="gc-car-warning"><TriangleAlert size={22} /> <span>No car registered. Check the car before opening.</span></div>
          )}
        </div>
      )}

      <div className="gc-answer-actions">
        <button type="button" className="gc-answer-scan" onClick={onScan}><Camera size={26} /> SCAN NEXT</button>
        <button type="button" className="gc-answer-done" onClick={onDone}><Check size={26} strokeWidth={3} /> DONE</button>
      </div>
    </div>
  )
}

// Security officer workspace: check a resident's or visitor's code at the gate.
export default function GateCheck({ officerName }) {
  const [mode, setMode] = useState('home') // home | scan | type | checking | result
  const [code, setCode] = useState('')
  const [gateType, setGateType] = useState(() => localStorage.getItem('irepo.gate.type') || 'pedestrian')
  const [direction, setDirection] = useState('entry')
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [recent, setRecent] = useState([])
  const [recentRefresh, setRecentRefresh] = useState(0)
  const [online, setOnline] = useState(() => navigator.onLine)
  const [pack, setPack] = useState(() => getPack())
  const [queue, setQueue] = useState(() => getQueue())
  const [syncing, setSyncing] = useState(false)
  const [soundOn, setSoundOn] = useState(() => localStorage.getItem('irepo.gate.sound') !== 'off')
  const settings = useRef({ gateType, direction, soundOn })

  useEffect(() => {
    settings.current = { gateType, direction, soundOn }
    localStorage.setItem('irepo.gate.type', gateType)
    localStorage.setItem('irepo.gate.sound', soundOn ? 'on' : 'off')
  }, [gateType, direction, soundOn])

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
        .limit(6)
      if (!cancelled) setRecent(data || [])
    }
    loadRecent().catch(() => {})
    return () => { cancelled = true }
  }, [recentRefresh])

  const runCheck = useCallback(async rawCode => {
    const { gateType: gate, direction: way, soundOn: sound } = settings.current
    const value = cleanCode(rawCode)
    setError('')

    if (!CODE_PATTERN.test(value)) {
      const outcome = { decision: 'denied', reason: 'This is not an Irepo Estate code', gate_type: gate, direction: way }
      setResult(outcome)
      setMode('result')
      announce(outcome, sound)
      return
    }

    setMode('checking')
    let outcome = null
    if (navigator.onLine) {
      const { data, error: checkError } = await supabase.rpc('verify_access_code', {
        p_code: value,
        p_gate_type: gate,
        p_direction: way
      })
      if (checkError && !isNetworkError(checkError)) {
        setError(checkError.message)
        setMode('home')
        return
      }
      if (!checkError) outcome = Array.isArray(data) ? data[0] : data
      else setOnline(false)
    }
    if (!outcome) {
      outcome = await checkOffline(value, gate, way)
      setQueue(getQueue())
    }

    const full = { ...outcome, gate_type: gate, direction: way }
    setResult(full)
    setCode('')
    setMode('result')
    announce(full, sound)
    if (!outcome.offline) setRecentRefresh(n => n + 1)
  }, [])

  const onScanned = useCallback(text => { runCheck(text) }, [runCheck])
  const closeOverlay = useCallback(() => { setMode('home'); setCode('') }, [])
  const updateCode = useCallback(next => {
    setCode(next)
    if (next.length === CODE_LENGTH) window.setTimeout(() => runCheck(next), 120)
  }, [runCheck])

  const checks = [
    ...[...queue].reverse().map(item => ({ id: item.id, at: item.occurred_at, ok: item.result === 'allowed', way: item.direction, gate: item.gate_type, text: `${item.who ? `${item.who}: ` : ''}${item.reason}`, waiting: true })),
    ...recent.map(item => ({ id: item.id, at: item.occurred_at, ok: item.result === 'allowed', way: item.direction, gate: item.gate_type, text: item.notes }))
  ].slice(0, 6)

  return (
    <section className="gc">
      <div className="gc-top">
        <button type="button" className={`gc-net ${online ? 'online' : 'offline'}`} onClick={syncNow} disabled={!online || syncing}>
          {online ? <Wifi size={18} /> : <CloudOff size={18} />}
          <span>{online ? (syncing ? 'Updating…' : 'Online') : 'No internet — still works'}</span>
          {online && !syncing && <RefreshCw size={15} />}
        </button>
        <button type="button" className="gc-sound" onClick={() => setSoundOn(value => !value)} aria-label={soundOn ? 'Sound on' : 'Sound off'}>
          {soundOn ? <Volume2 size={22} /> : <VolumeX size={22} />}
        </button>
      </div>
      <p className="gc-hello">Welcome, <b>{officerName || 'Security'}</b></p>

      <div className="gc-choice" role="group" aria-label="In or out">
        <button type="button" className={`in ${direction === 'entry' ? 'active' : ''}`} onClick={() => setDirection('entry')} aria-pressed={direction === 'entry'}>
          <LogIn size={34} /><span>IN</span>
        </button>
        <button type="button" className={`out ${direction === 'exit' ? 'active' : ''}`} onClick={() => setDirection('exit')} aria-pressed={direction === 'exit'}>
          <LogOut size={34} /><span>OUT</span>
        </button>
      </div>
      <div className="gc-choice" role="group" aria-label="Walking or car">
        <button type="button" className={`walk ${gateType === 'pedestrian' ? 'active' : ''}`} onClick={() => setGateType('pedestrian')} aria-pressed={gateType === 'pedestrian'}>
          <Footprints size={34} /><span>WALKING</span>
        </button>
        <button type="button" className={`car ${gateType === 'vehicle' ? 'active' : ''}`} onClick={() => setGateType('vehicle')} aria-pressed={gateType === 'vehicle'}>
          <Car size={34} /><span>CAR</span>
        </button>
      </div>

      <div className="gc-actions">
        <button type="button" className="gc-big scan" onClick={() => { setError(''); setMode('scan') }}>
          <Camera size={54} strokeWidth={1.8} />
          <span>SCAN</span>
          <small>Camera</small>
        </button>
        <button type="button" className="gc-big type" onClick={() => { setError(''); setCode(''); setMode('type') }}>
          <Keyboard size={54} strokeWidth={1.8} />
          <span>TYPE CODE</span>
          <small>6 letters/numbers</small>
        </button>
      </div>

      {error && <div className="gc-error" role="alert"><TriangleAlert size={22} /> {error}</div>}

      <div className="gc-recent">
        <h3>Last checks</h3>
        {checks.length === 0 ? <p className="gc-empty">No checks yet.</p> : (
          <ul>
            {checks.map(item => (
              <li key={item.id} className={item.ok ? 'ok' : 'bad'}>
                <span className="gc-recent-icon">{item.ok ? <Check size={18} strokeWidth={3} /> : <X size={18} strokeWidth={3} />}</span>
                <span className="gc-recent-meta">
                  {item.way === 'exit' ? <LogOut size={15} /> : <LogIn size={15} />}
                  {item.gate === 'vehicle' ? <Car size={15} /> : <Footprints size={15} />}
                  {formatTime(item.at)}
                </span>
                <span className="gc-recent-text">{item.text}{item.waiting && <em> · waiting to upload</em>}</span>
              </li>
            ))}
          </ul>
        )}
        <p className="gc-pack">
          {pack ? `Saved list for no-internet checks: ${pack.residents.length} passes, ${pack.visitors.length} visitor codes · updated ${minutesAgo(pack.saved_at)}` : 'Saved list not downloaded yet. Connect to the internet once.'}
          {queue.length > 0 && ` · ${queue.length} waiting to upload`}
        </p>
      </div>

      {mode !== 'home' && createPortal(
        <div className="gc-layer">
        {mode === 'scan' && <QrScanner onCode={onScanned} onClose={closeOverlay} />}
        {mode === 'type' && <CodePad value={code} onChange={updateCode} onSubmit={runCheck} onClose={closeOverlay} />}
        {mode === 'checking' && (
          <div className="gc-checking" role="status"><span className="gc-spinner" /> <strong>Checking…</strong></div>
        )}
        {mode === 'result' && result && (
          <GateAnswer result={result} onScan={() => setMode('scan')} onDone={() => setMode('home')} />
        )}
        </div>,
        document.body
      )}
    </section>
  )
}
