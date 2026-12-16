import { useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { ProfileContext } from './lib/profile';
import { normalizePhone, residentLoginEmail } from './lib/phone';
import {
  AlertCircle, ArrowLeft, Building2, CheckCircle2, ClipboardCheck,
  Eye, EyeOff, KeyRound, Phone, ShieldCheck, Ticket, Users,
} from 'lucide-react';
import './Auth.css';

const STRONG_PASSWORD_RULE = 'Use at least 12 characters, including uppercase, lowercase and a number.';

function isStrongPassword(value) {
  return value.length >= 12 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value);
}

// Turn technical errors into something a person can act on.
function friendlyError(error) {
  const text = String(error?.message || error || '');

  if (/failed to fetch|failed to send a request|networkerror|load failed|network request failed/i.test(text)) {
    return "Can't reach the estate server. Check your internet connection and try again.";
  }
  if (/invalid login credentials|don't match|do not match/i.test(text)) {
    return "That phone number and password don't match. Check them and try again.";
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
  const [view, setView] = useState('login'); // login | activate | forgot
  const [phone, setPhone] = useState('');
  const [activationCode, setActivationCode] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(
    supabase ? '' : 'The app is not connected to its database. Check .env.local and restart the app.'
  );

  useEffect(() => {
    if (!supabase) return undefined;

    let alive = true;

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!alive) return;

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

  function showView(next) {
    setView(next);
    setMessage('');
    setPassword('');
  }

  async function handleSignIn(event) {
    event.preventDefault();
    if (!supabase || busy) return;

    setMessage('');
    if (!normalizePhone(phone)) {
      setMessage('Enter your phone number, e.g. 0803 123 4567.');
      return;
    }

    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke('phone-login', {
        body: { phone, password },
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
      setPassword('');
    } catch (error) {
      setMessage(friendlyError(error));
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
    } catch (error) {
      setMessage(friendlyError(error));
    } finally {
      setBusy(false);
    }
  }

  async function handleNewPassword(event) {
    event.preventDefault();
    if (!supabase || busy) return;

    setMessage('');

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
      const { data, error } = await supabase.functions.invoke('complete-security-password-change', {
        body: { new_password: newPassword },
      });
      if (error) throw new Error((await functionErrorDetail(error)) || error.message);
      if (data?.error) throw new Error(data.error);
      setProfile(current => (current ? { ...current, must_change_password: false } : current));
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

  const newPasswordForm = (
    <form onSubmit={handleNewPassword} noValidate>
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

  // Anyone given a temporary password replaces it first.
  if (session && profile?.must_change_password === true) {
    return (
      <AuthShell>
        <p className="auth-eyebrow">FIRST SIGN-IN</p>
        <h1>Set your own password</h1>
        <p className="auth-subtitle">Replace the temporary password you were given before using the system.</p>
        {newPasswordForm}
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
        <p className="auth-eyebrow">RESIDENTS AND LANDLORDS</p>
        <h1>Activate your account</h1>
        <p className="auth-subtitle">Use the activation code from your zone office. A new code also lets you reset a forgotten password.</p>

        <form onSubmit={handleActivate} noValidate>
          <label className="auth-field">
            <span>Phone number</span>
            <div className="auth-input-wrap">
              <Phone size={17} aria-hidden="true" />
              <input type="tel" inputMode="tel" value={phone} onChange={event => setPhone(event.target.value)} required autoComplete="tel" placeholder="0803 123 4567" autoFocus />
            </div>
          </label>
          <label className="auth-field">
            <span>6-digit activation code</span>
            <div className="auth-input-wrap">
              <Ticket size={17} aria-hidden="true" />
              <input value={activationCode} onChange={event => setActivationCode(event.target.value.replace(/\D/g, '').slice(0, 6))} required inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" spellCheck="false" placeholder="6-digit code" maxLength={6} />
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
        <h1>Forgot your password?</h1>
        <p className="auth-subtitle">Passwords are reset in person, so nobody else can take over your account.</p>

        <div className="auth-help-list">
          <div>
            <strong>Residents and landlords</strong>
            <p>Ask your zone office for a new activation code, then use it to choose a new password.</p>
            <button type="button" className="auth-secondary" onClick={() => showView('activate')}>
              <Ticket size={16} /> I have a code
            </button>
          </div>
          <div>
            <strong>Staff and security</strong>
            <p>Ask your zone admin or the estate office to reset it. They'll give you a temporary password, and you'll choose your own after signing in.</p>
          </div>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <h1>Sign in</h1>
      <p className="auth-subtitle">Use the phone number registered with the estate.</p>

      <form onSubmit={handleSignIn} noValidate>
        <label className="auth-field">
          <span>Phone number</span>
          <div className="auth-input-wrap">
            <Phone size={17} aria-hidden="true" />
            <input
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

        <PasswordField label="Password" value={password} onChange={setPassword} autoComplete="current-password" placeholder="Your password" />

        <button className="auth-link align-right" type="button" onClick={() => showView('forgot')}>Forgot password?</button>

        <Notice>{message}</Notice>

        <button className="auth-submit" type="submit" disabled={busy}>
          {busy ? <><span className="auth-spinner small" aria-hidden="true" /> Signing in…</> : 'Sign in'}
        </button>
      </form>

      <div className="auth-activate">
        <span>Resident or landlord signing in for the first time?</span>
        <button type="button" className="auth-secondary" onClick={() => showView('activate')}>
          <Ticket size={16} /> Activate your account
        </button>
      </div>
    </AuthShell>
  );
}
