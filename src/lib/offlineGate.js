import { supabase } from './supabase'

// Offline gate checks for security phones.
//
// While online the phone keeps an "offline list" (security_offline_pack):
// every active gate pass and the visitor codes valid in the next 24 hours,
// with codes stored only as SHA-256 hashes. With no network, checks are made
// against it and queued; the queue is uploaded (record_offline_checks) as
// soon as the phone is back online.

const PACK_KEY = 'irepo-gate-pack'
const QUEUE_KEY = 'irepo-gate-queue'
const PROFILE_KEY = 'irepo-offline-profile'

const roleText = {
  landlord: 'Landlord', tenant: 'Tenant', owner: 'Shop owner', family_member: 'Resident', staff: 'Staff', other: 'Other'
}

function read(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback
  } catch {
    return fallback
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage full or blocked: offline checks just won't be available.
  }
}

export function isNetworkError(error) {
  return !navigator.onLine
    || /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(String(error?.message || error || ''))
}

export function normalizeCode(value) {
  const code = String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '')
  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code
}

async function sha256(text) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('')
}

export function getPack() {
  return read(PACK_KEY, null)
}

export function getQueue() {
  return read(QUEUE_KEY, [])
}

export async function refreshPack() {
  const { data, error } = await supabase.rpc('security_offline_pack')
  if (error) throw error
  const pack = { ...data, saved_at: new Date().toISOString() }
  write(PACK_KEY, pack)
  return pack
}

export async function syncQueue() {
  const queue = getQueue()
  if (!queue.length) return 0
  const batch = queue.slice(0, 500)
  const { error } = await supabase.rpc('record_offline_checks', {
    p_checks: batch.map(({ id, code, gate_type, direction, result, reason, occurred_at }) => ({ id, code, gate_type, direction, result, reason, occurred_at }))
  })
  if (error) throw error
  const sent = new Set(batch.map(item => item.id))
  write(QUEUE_KEY, getQueue().filter(item => !sent.has(item.id)))
  return batch.length
}

// Check a code against the saved list. Returns the same shape as
// verify_access_code, plus offline: true, and queues it for upload.
export async function checkOffline(rawCode, gateType, direction) {
  const code = normalizeCode(rawCode)
  const pack = getPack()
  const now = new Date()
  let result

  if (!pack) {
    result = { decision: 'denied', reason: 'No offline list on this phone yet. Connect to the internet once so it can download.' }
  } else if (new Date(pack.expires_at) < now) {
    result = { decision: 'denied', reason: 'The offline list is more than a day old. Connect to the internet to update it, or call the estate office.' }
  } else {
    const hash = await sha256(code)
    const resident = pack.residents.find(item => item[0] === hash)
    const visitor = resident ? null : pack.visitors.find(item => item[0] === hash)

    if (resident) {
      const [, name, type, address, propertyCode, zone, cars = []] = resident
      result = {
        decision: 'allowed', reason: 'Valid resident code', entry_type: 'resident',
        resident_name: name, resident_role: type, property_address: address, property_code: propertyCode, zone_name: zone,
        vehicles: cars.map(([plate, vehicleType, make, colour]) => ({ plate, type: vehicleType, make, colour }))
      }
    } else if (visitor) {
      const [, name, party, singleUse, status, from, until, host, address, propertyCode, zone, plate] = visitor
      const usedHere = getQueue().some(item => item.hash === hash && item.direction === 'entry' && item.result === 'allowed')
      const used = status === 'used' || (singleUse && usedHere)
      let decision = 'allowed'
      let reason = party > 1 ? `Expected visitors: group of ${party} people` : 'Expected visitor'
      if (direction === 'exit') reason = 'Visitor leaving'
      else if (used) [decision, reason] = ['denied', 'Single-use visitor code already used']
      else if (now > new Date(until)) [decision, reason] = ['denied', 'Visitor code has expired']
      else if (now < new Date(from)) [decision, reason] = ['denied', 'Visitor code is not valid yet']
      result = {
        decision, reason, entry_type: 'visitor', resident_name: name, party_size: party, host_name: host,
        property_address: address, property_code: propertyCode, zone_name: zone, valid_until: until,
        vehicles: plate ? [{ plate, type: 'visitor' }] : []
      }
    } else {
      result = { decision: 'denied', reason: 'Code not recognised (offline list)' }
    }

    if (result.entry_type) {
      write(QUEUE_KEY, [...getQueue(), {
        id: crypto.randomUUID(), code, hash, gate_type: gateType, direction,
        result: result.decision, reason: result.reason, occurred_at: now.toISOString(),
        who: result.resident_name, entry_type: result.entry_type
      }])
    }
  }

  return { ...result, offline: true, checked_at: now.toISOString() }
}

export function roleLabel(type) {
  return roleText[type] || type
}

// Keep the security officer's profile so the gate screen opens offline.
export function rememberOfflineProfile(profile) {
  if (profile?.role === 'security_officer') write(PROFILE_KEY, profile)
  else localStorage.removeItem(PROFILE_KEY)
}

export function offlineProfileFor(userId) {
  const profile = read(PROFILE_KEY, null)
  return profile && (!userId || profile.id === userId) ? profile : null
}

export function hasStoredSession() {
  try {
    return Object.keys(localStorage).some(key => /^sb-.*-auth-token$/.test(key))
  } catch {
    return false
  }
}

// On sign-out: upload what we can, then forget the list and profile.
export async function clearOfflineData() {
  try {
    if (navigator.onLine) await syncQueue()
  } catch {
    // Keep the queue if the upload failed; the next sign-in uploads it.
  }
  localStorage.removeItem(PACK_KEY)
  localStorage.removeItem(PROFILE_KEY)
}
