import { useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { ProfileContext } from './lib/profile';
import { normalizePhone, residentLoginEmail } from './lib/phone';
import {
  AlertCircle, ArrowLeft, Building2, CheckCircle2, ClipboardCheck,
  Eye, EyeOff, Home, KeyRound, Mail, Phone, ShieldCheck, Ticket, UserRound, Users,
} from 'lucide-react';
import './Auth.css';

const LOGIN_MODE_KEY = 'irepo-login-mode';
const STRONG_PASSWORD_RULE = 'Use at least 12 characters, including uppercase, lowercase and a number.';

// Remember whether this page was opened from a password-reset email before
// Supabase reads (and clears) the link details.
const openedFromRecoveryLink =
  typeof window !== 'undefined' && /type=recovery/.test(window.location.hash);

// An expired or already-used email link comes back with an error in the URL.
const linkError = (() => {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.hash.slice(1));
  if (!params.get('error')) return '';
  window.history.replaceState(null, '', window.location.pathname);
  return params.get('error_code') === 'otp_expired'
    ? 'That email link has expired or was already used. Request a new one below.'
    : 'That email link could not be used. Request a new one below.';
})();

function readSavedMode() {
  try {
    const saved = localStorage.getItem(LOGIN_MODE_KEY);
    return ['resident', 'staff', 'security'].includes(saved) ? saved : 'resident';
  } catch {
    return 'resident';
  }
}

function isStrongPassword(value) {
  return value.length >= 12 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value);
}

// Turn technical errors into something a person can act on.
function friendlyError(error, mode = 'staff') {
  const text = String(error?.message || error || '');

  if (/failed to fetch|failed to send a request|networkerror|load failed|network request failed/i.test(text)) {
    return "Can't reach the estate server. Check your internet connection and try again.";
  }
  if (/invalid login credentials|invalid username or password/i.test(text)) {
    if (mode === 'security') return "That username and password don't match. Check them and try again.";
    if (mode === 'resident') return "That phone number and password don't match. New here? Choose Activate account.";
    return "That email and password don't match. Check them and try again.";
  }
  if (/email not confirmed/i.test(text)) {
    return "This account hasn't been activated yet. Use the link in your invitation email.";
  }
  if (/rate limit|too many/i.test(text)) {
    return text.includes('minute') ? text : 'Too many attempts. Wait a few minutes and try again.';
  }
  return text || 'Something went wrong. Please try again.';
}

async function functionErrorDetail(error) {
  try {
    const body = await error.context?.json();
    return body?.error || '';
  } catch {
    return '';
  }
}

function PasswordField({ label, value, onChange, autoComplete, placeholder, autoFocus }) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);

  const checkCaps = event => {
    if (typeof event.getModifierState === 'function') {
      setCapsLock(event.getModifierState('CapsLock'));
    }
  };

  return (
    <label className="auth-field">
      <span>{label}</span>
      <div className="auth-input-wrap">
        <KeyRound size={17} aria-hidden="true" />
        <input
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={event => onChange(event.target.value)}
          onKeyDown={checkCaps}
          onKeyUp={checkCaps}
          onBlur={() => setCapsLock(false)}
          required
          autoComplete={autoComplete}
          placeholder={placeholder}
          autoFocus={autoFocus}
        />
        <button
          type="button"
          className="auth-eye"
          aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible(current => !current)}
        >
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {capsLock && <small className="auth-caps">Caps Lock is on</small>}
    </label>
  );
}

function Notice({ tone = 'error', children }) {
  if (!children) return null;
  const Icon = tone === 'success' ? CheckCircle2 : AlertCircle;
  return (
    <p className={`auth-notice ${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      <Icon size={17} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}

function AuthShell({ children }) {
  return (
    <main className="auth-page">
      <aside className="auth-brand" aria-hidden="true">
        <div className="auth-brand-top">
          <div className="auth-mark"><Building2 size={24} /></div>
          <div>
            <strong>Irepo Estate</strong>
            <span>ESTATE MANAGEMENT</span>
          </div>
        </div>

        <div className="auth-brand-body">
          <h2>Know every home.<br />Secure every gate.</h2>
          <p>The estate's census, gate access and resident portal, for residents, landlords, administrators and security.</p>

          <ul>
            <li><ClipboardCheck size={18} /><span><strong>Zone census</strong>Properties, households, residents and vehicles</span></li>
            <li><Users size={18} /><span><strong>Approvals</strong>Zone review before records are confirmed</span></li>
            <li><ShieldCheck size={18} /><span><strong>Gate access</strong>Personal codes checked by security</span></li>
            <li><Ticket size={18} /><span><strong>Visitor codes</strong>Residents invite guests from their phone</span></li>
          </ul>
        </div>

        <div className="auth-zones">
          {['A', 'B', 'C', 'D'].map(zone => <span key={zone}>Zone {zone}</span>)}
        </div>
      </aside>

      <section className="auth-panel">
        <div className="auth-mobile-brand">
          <div className="auth-mark"><Building2 size={20} /></div>
          <strong>Irepo Estate</strong>
        </div>
        <div className="auth-card">{children}</div>
        <p className="auth-footer">© {new Date().getFullYear()} Irepo Estate · Need help? Contact the estate office.</p>
      </section>
    </main>
  );
}

export default function Auth({ children }) {
  const [session, setSession] = useState(supabase ? undefined : null);
  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(Boolean(supabase));
  const [profileReloadKey, setProfileReloadKey] = useState(0);
  const [recovering, setRecovering] = useState(openedFromRecoveryLink);
  const [view, setView] = useState(linkError ? 'forgot' : 'login'); // login | forgot
  const [loginMode, setLoginMode] = useState(readSavedMode);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [phone, setPhone] = useState('');
  const [activationCode, setActivationCode] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    supabase ? linkError : 'The app is not connected to its database. Check .env.local and restart the app.'
  );
  const [success, setSuccess] = useState('');

  useEffect(() => {
    if (!supabase) return undefined;

    let alive = true;

    // Subscribe before reading the session so a password-reset event
    // from the email link is not missed.
    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!alive) return;

      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      setSession(nextSession);

      // Token refreshes and the initial session keep the same user.
      if (event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') return;

      setProfile(null);
      setProfileLoading(Boolean(nextSession));
      if (nextSession) setProfileReloadKey(key => key + 1);
    });

    supabase.auth.getSession().then(({ data, error }) => {
      if (!alive) return;
      if (error) setMessage(friendlyError(error));
      setSession(data?.session ?? null);
      if (!data?.session) setProfileLoading(false);
    });

    return () => {
      alive = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    let alive = true;

    async function loadProfile() {
      if (!session?.user?.id || !supabase) {
        setProfile(null);
        setProfileLoading(false);
        return;
      }

      setProfileLoading(true);

      const { data, error } = await supabase
        .from('profiles')
        .select('id, full_name, role, zone_id, username, security_rank, must_change_password, active')
        .eq('id', session.user.id)
        .maybeSingle();

      if (!alive) return;

      if (error || !data || data.active !== true) {
        setProfile(null);
        setProfileLoading(false);
        setMessage(
          data?.active === false
            ? 'This account has been deactivated. Contact the estate administrator.'
            : error
              ? friendlyError(error)
              : 'Your account could not be verified. Sign in again or contact the administrator.'
        );
        await supabase.auth.signOut();
        return;
      }

      setProfile(data);
      setProfileLoading(false);
    }

    loadProfile();

    return () => {
      alive = false;
    };
  }, [session?.user?.id, profileReloadKey]);

  function switchMode(mode) {
    setLoginMode(mode);
    setMessage('');
    setSuccess('');
    setPassword('');
    try {
      localStorage.setItem(LOGIN_MODE_KEY, mode);
    } catch {
      // Remembering the tab is optional.
    }
  }

  function showView(next) {
    setView(next);
    setMessage('');
    setSuccess('');
  }

  async function handleSignIn(event) {
    event.preventDefault();
    if (!supabase || busy) return;

    setMessage('');
    setSuccess('');
    setBusy(true);

    try {
      if (loginMode === 'security') {
        const { data, error } = await supabase.functions.invoke('security-login', {
          body: { username: username.trim().toUpperCase(), password },
        });

        if (error) throw new Error((await functionErrorDetail(error)) || error.message);
        if (!data?.session?.access_token || !data?.session?.refresh_token) {
          throw new Error(data?.error || 'Sign-in did not complete. Please try again.');
        }

        const { error: sessionError } = await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
        if (sessionError) throw sessionError;
      } else if (loginMode === 'resident') {
        const loginEmail = residentLoginEmail(phone);
        if (!loginEmail) throw new Error('Enter your phone number, e.g. 0803 123 4567.');
        const { error } = await supabase.auth.signInWithPassword({ email: loginEmail, password });
        if (error) throw error;
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (error) throw error;
      }
      setPassword('');
    } catch (error) {
      setMessage(friendlyError(error, loginMode));
    } finally {
      setBusy(false);
    }
  }

  async function handleActivate(event) {
    event.preventDefault();
    if (!supabase || busy) return;

    setMessage('');
    if (!normalizePhone(phone)) {
      setMessage('Enter your phone number, e.g. 0803 123 4567.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setMessage("The two passwords don't match.");
      return;
    }
    if (newPassword.length < 8 || !/[A-Za-z]/.test(newPassword) || !/[0-9]/.test(newPassword)) {
      setMessage('Use at least 8 characters with letters and numbers.');
      return;
    }

    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('activate-resident-account', {
        body: { phone, code: activationCode, password: newPassword },
      });
      if (error) throw new Error((await functionErrorDetail(error)) || error.message);
      if (data?.error) throw new Error(data.error);

      const { error: signInError } = await supabase.auth.signInWithPassword({
        email: residentLoginEmail(phone),
        password: newPassword,
      });
      if (signInError) throw signInError;

      setActivationCode('');
      setNewPassword('');
      setConfirmPassword('');
      setView('login');
      switchMode('resident');
    } catch (error) {
      setMessage(friendlyError(error, 'resident'));
    } finally {
      setBusy(false);
    }
  }

  async function handleForgot(event) {
    event.preventDefault();
    if (!supabase || busy) return;

    setMessage('');
    setBusy(true);
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
      redirectTo: window.location.origin,
    });
    setBusy(false);

    // Same answer whether or not the email exists, so accounts can't be discovered.
    if (error && /failed to fetch|rate limit/i.test(error.message)) {
      setMessage(friendlyError(error));
      return;
    }
    setSuccess('If that email belongs to a staff account, a reset link is on its way. Check your inbox and spam folder.');
  }

  async function handleNewPassword(event, kind) {
    event.preventDefault();
    if (!supabase || busy) return;

    setMessage('');
    setSuccess('');

    if (newPassword !== confirmPassword) {
      setMessage("The two passwords don't match.");
      return;
    }
    if (!isStrongPassword(newPassword)) {
      setMessage(STRONG_PASSWORD_RULE);
      return;
    }

    setBusy(true);

    try {
      if (kind === 'security') {
        const { data, error } = await supabase.functions.invoke('complete-security-password-change', {
          body: { new_password: newPassword },
        });
        if (error) throw new Error((await functionErrorDetail(error)) || error.message);
        if (data?.error) throw new Error(data.error);
        setProfile(current => (current ? { ...current, must_change_password: false } : current));
      } else {
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) throw error;
        setRecovering(false);
        window.history.replaceState(null, '', window.location.pathname);
      }
      setNewPassword('');
      setConfirmPassword('');
    } catch (error) {
      setMessage(friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    if (!supabase) return;
    await supabase.auth.signOut();
    setRecovering(false);
    setProfile(null);
    setMessage('');
    setNewPassword('');
    setConfirmPassword('');
  }

  if (session === undefined || (session && profileLoading)) {
    return (
      <div className="auth-loading" role="status">
        <div className="auth-mark"><Building2 size={22} /></div>
        <span className="auth-spinner" aria-hidden="true" />
        <p>Loading Irepo Estate…</p>
      </div>
    );
  }

  const newPasswordForm = kind => (
    <form onSubmit={event => handleNewPassword(event, kind)} noValidate>
      <PasswordField label="New password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" placeholder="At least 12 characters" autoFocus />
      <PasswordField label="Confirm new password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" placeholder="Type it again" />
      <p className="auth-hint">{STRONG_PASSWORD_RULE}</p>
      <Notice>{message}</Notice>
      <button className="auth-submit" type="submit" disabled={busy}>
        {busy ? 'Saving…' : 'Save new password'}
      </button>
      <button className="auth-link" type="button" onClick={handleSignOut}>Cancel and sign out</button>
    </form>
  );

  // Arrived from a password-reset email.
  if (session && recovering) {
    return (
      <AuthShell>
        <p className="auth-eyebrow">PASSWORD RESET</p>
        <h1>Choose a new password</h1>
        <p className="auth-subtitle">You'll use it the next time you sign in.</p>
        {newPasswordForm('staff')}
      </AuthShell>
    );
  }

  // Security officers must replace their temporary password first.
  if (session && profile?.must_change_password === true) {
    return (
      <AuthShell>
        <p className="auth-eyebrow">FIRST SIGN-IN</p>
        <h1>Set your own password</h1>
        <p className="auth-subtitle">Replace the temporary password you were given before using the system.</p>
        {newPasswordForm('security')}
      </AuthShell>
    );
  }

  if (session && profile) {
    return <ProfileContext.Provider value={profile}>{children}</ProfileContext.Provider>;
  }

  if (view === 'activate') {
    return (
      <AuthShell>
        <button className="auth-back" type="button" onClick={() => showView('login')}>
          <ArrowLeft size={16} /> Back to sign in
        </button>
        <p className="auth-eyebrow">RESIDENTS</p>
        <h1>Activate your account</h1>
        <p className="auth-subtitle">Use the activation code from your zone office. You can also use a new code here to reset a forgotten password.</p>

        <form onSubmit={handleActivate} noValidate>
          <label className="auth-field">
            <span>Phone number</span>
            <div className="auth-input-wrap">
              <Phone size={17} aria-hidden="true" />
              <input type="tel" inputMode="tel" value={phone} onChange={event => setPhone(event.target.value)} required autoComplete="tel" placeholder="0803 123 4567" autoFocus />
            </div>
          </label>
          <label className="auth-field">
            <span>Activation code</span>
            <div className="auth-input-wrap">
              <Ticket size={17} aria-hidden="true" />
              <input value={activationCode} onChange={event => setActivationCode(event.target.value.toUpperCase())} required autoComplete="one-time-code" autoCapitalize="characters" spellCheck="false" placeholder="XXXX-XXXX" maxLength={12} />
            </div>
          </label>
          <PasswordField label="Choose a password" value={newPassword} onChange={setNewPassword} autoComplete="new-password" placeholder="At least 8 characters" />
          <PasswordField label="Confirm password" value={confirmPassword} onChange={setConfirmPassword} autoComplete="new-password" placeholder="Type it again" />
          <p className="auth-hint">Use at least 8 characters with letters and numbers.</p>
          <Notice>{message}</Notice>
          <button className="auth-submit" type="submit" disabled={busy}>
            {busy ? <><span className="auth-spinner small" aria-hidden="true" /> Activating…</> : 'Activate and sign in'}
          </button>
        </form>
        <p className="auth-hint centered">No code yet? Your record must be approved first. Ask your zone office.</p>
      </AuthShell>
    );
  }

  if (view === 'forgot') {
    return (
      <AuthShell>
        <button className="auth-back" type="button" onClick={() => showView('login')}>
          <ArrowLeft size={16} /> Back to sign in
        </button>
        <h1>Reset your password</h1>
        <p className="auth-subtitle">Enter your staff email and we'll send you a link to choose a new password.</p>

        {success ? (
          <Notice tone="success">{success}</Notice>
        ) : (
          <form onSubmit={handleForgot}>
            <label className="auth-field">
              <span>Email address</span>
              <div className="auth-input-wrap">
                <Mail size={17} aria-hidden="true" />
                <input type="email" value={email} onChange={event => setEmail(event.target.value)} required autoComplete="email" placeholder="you@example.com" autoFocus />
              </div>
            </label>
            <Notice>{message}</Notice>
            <button className="auth-submit" type="submit" disabled={busy}>
              {busy ? 'Sending…' : 'Send reset link'}
            </button>
          </form>
        )}
        <p className="auth-hint centered">Security officers: ask your administrator or security chief to reset your password.</p>
      </AuthShell>
    );
  }

  const isSecurity = loginMode === 'security';
  const isResident = loginMode === 'resident';
  const tabs = [
    { id: 'resident', label: 'Resident', icon: Home },
    { id: 'staff', label: 'Staff', icon: UserRound },
    { id: 'security', label: 'Security', icon: ShieldCheck },
  ];

  return (
    <AuthShell>
      <h1>Sign in</h1>
      <p className="auth-subtitle">Welcome back. Choose how you sign in.</p>

      <div className="auth-tabs three" role="tablist" aria-label="Sign-in type">
        {tabs.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={loginMode === id} className={loginMode === id ? 'active' : ''} onClick={() => switchMode(id)}>
            <Icon size={16} /> {label}
          </button>
        ))}
      </div>

      <form onSubmit={handleSignIn}>
        {isResident ? (
          <label className="auth-field">
            <span>Phone number</span>
            <div className="auth-input-wrap">
              <Phone size={17} aria-hidden="true" />
              <input
                key="phone"
                type="tel"
                inputMode="tel"
                value={phone}
                onChange={event => setPhone(event.target.value)}
                required
                autoComplete="tel"
                placeholder="0803 123 4567"
                autoFocus
              />
            </div>
          </label>
        ) : isSecurity ? (
          <label className="auth-field">
            <span>Username</span>
            <div className="auth-input-wrap">
              <ShieldCheck size={17} aria-hidden="true" />
              <input
                key="username"
                value={username}
                onChange={event => setUsername(event.target.value.toUpperCase())}
                required
                autoComplete="username"
                autoCapitalize="characters"
                spellCheck="false"
                placeholder="Your assigned username"
                autoFocus
              />
            </div>
          </label>
        ) : (
          <label className="auth-field">
            <span>Email address</span>
            <div className="auth-input-wrap">
              <Mail size={17} aria-hidden="true" />
              <input
                key="email"
                type="email"
                value={email}
                onChange={event => setEmail(event.target.value)}
                required
                autoComplete="email"
                placeholder="you@example.com"
                autoFocus
              />
            </div>
          </label>
        )}

        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" placeholder="Your password" />

        {loginMode === 'staff' && (
          <button className="auth-link align-right" type="button" onClick={() => showView('forgot')}>Forgot password?</button>
        )}
        {isResident && (
          <button className="auth-link align-right" type="button" onClick={() => showView('activate')}>Forgot password?</button>
        )}

        <Notice>{message}</Notice>

        <button className="auth-submit" type="submit" disabled={busy}>
          {busy ? <><span className="auth-spinner small" aria-hidden="true" /> Signing in…</> : 'Sign in'}
        </button>
      </form>

      {isResident ? (
        <div className="auth-activate">
          <span>First time here?</span>
          <button type="button" className="auth-secondary" onClick={() => showView('activate')}>
            <Ticket size={16} /> Activate your account
          </button>
        </div>
      ) : (
        <p className="auth-hint centered">
          {isSecurity
            ? 'Use the username and password given to you by the estate. Forgotten it? Ask your security chief or administrator.'
            : 'Staff accounts are created by an estate administrator.'}
        </p>
      )}
    </AuthShell>
  );
}
