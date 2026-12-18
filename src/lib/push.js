import { supabase } from './supabase'

// Public half of the Web Push (VAPID) key pair. The private half is a
// Supabase secret used only by the send-push edge function.
const VAPID_PUBLIC_KEY = 'BPb-PPIBGBm7qpczZrRCuWc4uKNElly1t1rAFMi6Gw1ESa9uFSBfmQCUBHn1HtjDBLw0-xV0FeUFvzpm5-w_kfE'

const swUrl = `${import.meta.env.BASE_URL}sw.js`

function keyBytes(base64) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(padded), char => char.charCodeAt(0))
}

export function isIos() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
}

export function isInstalled() {
  return window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone === true
}

export function pushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.register(swUrl).catch(error => console.warn('Service worker not registered:', error.message))
  // A tapped alert asks an open window to go to its screen.
  navigator.serviceWorker.addEventListener('message', event => {
    if (event.data?.type === 'open' && typeof event.data.url === 'string') window.location.href = event.data.url
  })
}

async function currentSubscription() {
  if (!pushSupported()) return null
  const registration = await navigator.serviceWorker.getRegistration(swUrl)
  return registration ? registration.pushManager.getSubscription() : null
}

async function saveSubscription(subscription) {
  const { endpoint, keys } = subscription.toJSON()
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: keys?.p256dh,
    p_auth: keys?.auth,
    p_user_agent: navigator.userAgent
  })
  if (error) throw error
}

// 'unsupported' | 'needs-install' (iPhone, not on home screen) | 'blocked' | 'off' | 'on'
export async function phoneAlertStatus() {
  if (!pushSupported()) return isIos() && !isInstalled() ? 'needs-install' : 'unsupported'
  if (Notification.permission === 'denied') return 'blocked'
  const subscription = await currentSubscription()
  if (subscription && Notification.permission === 'granted') {
    // Make sure this device belongs to whoever is signed in now.
    await saveSubscription(subscription).catch(() => {})
    return 'on'
  }
  return 'off'
}

export async function turnOnPhoneAlerts() {
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'blocked' : 'off'
  await navigator.serviceWorker.register(swUrl)
  const registration = await navigator.serviceWorker.ready
  const subscription = await registration.pushManager.getSubscription()
    || await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) })
  await saveSubscription(subscription)
  return 'on'
}

export async function turnOffPhoneAlerts() {
  const subscription = await currentSubscription()
  if (!subscription) return 'off'
  await supabase.from('push_subscriptions').delete().eq('endpoint', subscription.endpoint)
  await subscription.unsubscribe()
  return 'off'
}

// Call before signing out so the next person on this device doesn't get
// the previous person's alerts.
export async function forgetThisDevice() {
  try {
    const subscription = await currentSubscription()
    if (subscription) {
      await supabase.from('push_subscriptions').delete().eq('endpoint', subscription.endpoint)
      await subscription.unsubscribe()
    }
  } catch {
    // Signing out must never fail because of this.
  }
}
