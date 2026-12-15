import { useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { ShieldCheck, Eye, EyeOff } from 'lucide-react';
import './Auth.css';

export default function Auth({ children }) {
  const [session, setSession] = useState(undefined);
  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileReloadKey, setProfileReloadKey] = useState(0);
  const [loginMode, setLoginMode] = useState('email');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [isSignup, setIsSignup] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let subscription;
    let alive = true;

    async function initialize() {
      if (!supabase) {
        setMessage('Supabase configuration is missing. Check .env.local and restart Vite.');
        setProfileLoading(false);
        setSession(null);
        return;
      }

      const { data, error } = await supabase.auth.getSession();

      if (!alive) return;

      if (error) setMessage(error.message);
      setSession(data?.session ?? null);
      if (!data?.session) setProfileLoading(false);

      const result = supabase.auth.onAuthStateChange((event, nextSession) => {
        console.log(
          'IREPO auth event:',
          event,
          'userId:',
          nextSession?.user?.id ?? null,
          'time:',
          new Date().toISOString()
        )
        if (!alive) return;

        setSession(nextSession);

        // Token refreshes and initial-session notifications must not
        // reset profile loading when the user ID has not changed.
        if (event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
          return;
        }

        console.log('IREPO profile reset by auth event:', event);
        setProfile(null);
        setProfileLoading(Boolean(nextSession));

        if (nextSession) {
          setProfileReloadKey(key => key + 1);
        } else {
          setProfileLoading(false);
        }
      });

      subscription = result.data.subscription;
    }

    initialize();

    return () => {
      alive = false;
      subscription?.unsubscribe();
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
        .select('full_name, role, username, security_rank, must_change_password, active')
        .eq('id', session.user.id)
        .maybeSingle();

      if (!alive) return;

      if (error || !data || data.active !== true) {
        setProfile(null);
        setProfileLoading(false);
        setMessage(
          data?.active === false
            ? 'This account is inactive. Contact the estate administrator.'
            : 'Your account profile could not be verified. Please sign in again or contact the administrator.'
        );

        if (data?.active === false) {
          await supabase.auth.signOut();
        }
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

  async function handleSubmit(event) {
    event.preventDefault();
    setMessage('');

    if (!supabase) {
      setMessage('Supabase is not configured.');
      return;
    }

    setBusy(true);

    try {
      if (isSignup) {
        const { error } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: { data: { full_name: fullName.trim() } },
        });

        if (error) throw error;

        setMessage(
          'Account request created. Check your email if confirmation is required. An administrator must assign your estate role before you can access estate records.'
        );
        setIsSignup(false);
      } else if (loginMode === 'security') {
        const { data, error } = await supabase.functions.invoke('security-login', {
          body: {
            username: username.trim().toUpperCase(),
            password,
          },
        });

        if (error) {
          let detail = '';
          try {
            const responseBody = await error.context?.json();
            detail = responseBody?.error || '';
          } catch {
            // Keep a generic login error if the response is not JSON.
          }
          throw new Error(detail || 'Invalid username or password.');
        }

        if (!data?.session?.access_token || !data?.session?.refresh_token) {
          throw new Error(data?.error || 'The security login did not return a valid session.');
        }

        const { error: sessionError } = await supabase.auth.setSession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });

        if (sessionError) throw sessionError;
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });

        if (error) throw error;
      }
    } catch (error) {
      setMessage(error.message || 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordChange(event) {
    event.preventDefault();
    setMessage('');

    if (!supabase) {
      setMessage('Supabase is not configured.');
      return;
    }

    if (newPassword !== confirmPassword) {
      setMessage('The new passwords do not match.');
      return;
    }

    if (
      newPassword.length < 12 ||
      !/[a-z]/.test(newPassword) ||
      !/[A-Z]/.test(newPassword) ||
      !/[0-9]/.test(newPassword)
    ) {
      setMessage('Use at least 12 characters, including uppercase, lowercase, and a number.');
      return;
    }

    setBusy(true);

    try {
      const { data, error } = await supabase.functions.invoke(
        'complete-security-password-change',
        { body: { new_password: newPassword } }
      );

      if (error) {
        let detail = '';
        try {
          const responseBody = await error.context?.json();
          detail = responseBody?.error || '';
        } catch {
          // Preserve the original function error.
        }
        throw new Error(detail || error.message || 'The password change failed.');
      }

      if (data?.error) throw new Error(data.error);

      setProfile(current => current ? { ...current, must_change_password: false } : current);
      setNewPassword('');
      setConfirmPassword('');
      setMessage(data?.message || 'Password updated successfully.');
    } catch (error) {
      setMessage(error.message || 'The password change failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    if (!supabase) return;

    const { error } = await supabase.auth.signOut();
    if (error) setMessage(error.message);
    else {
      setProfile(null);
      setMessage('');
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
    }
  }

  if (session === undefined || (session && profileLoading)) {
    return <div className="auth-loading">Loading Irepo Estate…</div>;
  }

  if (session && profile?.must_change_password === true) {
    return (
      <main className="auth-page">
        <section className="auth-card">
          <div className="auth-logo"><ShieldCheck size={32} /></div>
          <p className="auth-eyebrow">IREPO ESTATE · SECURITY</p>
          <h1>Set your new password</h1>
          <p className="auth-subtitle">
            For your security, you must replace the temporary password before using the system.
          </p>

          <form onSubmit={handlePasswordChange}>
            <label>
              New password
              <div className="auth-password">
                <input
                  type={showNewPassword ? 'text' : 'password'}
                  value={newPassword}
                  onChange={event => setNewPassword(event.target.value)}
                  required
                  minLength={12}
                  autoComplete="new-password"
                  placeholder="At least 12 characters"
                />
                <button
                  type="button"
                  className="auth-eye"
                  aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowNewPassword(value => !value)}
                >
                  {showNewPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>

            <label>
              Confirm new password
              <input
                type="password"
                value={confirmPassword}
                onChange={event => setConfirmPassword(event.target.value)}
                required
                minLength={12}
                autoComplete="new-password"
                placeholder="Enter the new password again"
              />
            </label>

            <p className="auth-password-hint">
              Use at least 12 characters, including uppercase, lowercase, and a number.
            </p>

            {message && <p className="auth-message" role="status">{message}</p>}

            <button className="auth-submit" type="submit" disabled={busy}>
              {busy ? 'Updating password…' : 'Save new password'}
            </button>
          </form>

          <button className="auth-toggle" type="button" onClick={handleSignOut}>
            Sign out
          </button>
        </section>
      </main>
    );
  }

  if (session && profile) {
    const displayName = profile.role === 'security_officer'
      ? profile.username
      : (session.user.email || profile.full_name || 'Signed-in user');

    return (
      <>
        <div className="auth-session-bar">
          <span>Signed in as {displayName}</span>
          <button type="button" onClick={handleSignOut}>Sign out</button>
        </div>
        {children}
      </>
    );
  }

  return (
    <main className="auth-page">
      <section className="auth-card">
        <div className="auth-logo"><ShieldCheck size={32} /></div>
        <p className="auth-eyebrow">IREPO ESTATE</p>
        <h1>{isSignup ? 'Request an account' : 'Welcome back'}</h1>
        <p className="auth-subtitle">Census and Security Management System</p>

        {!isSignup && (
          <div className="auth-login-modes" role="group" aria-label="Sign-in method">
            <button
              type="button"
              className={loginMode === 'email' ? 'active' : ''}
              onClick={() => { setLoginMode('email'); setMessage(''); }}
            >
              Email login
            </button>
            <button
              type="button"
              className={loginMode === 'security' ? 'active' : ''}
              onClick={() => { setLoginMode('security'); setMessage(''); }}
            >
              Security username
            </button>
          </div>
        )}

        <form onSubmit={handleSubmit}>
          {isSignup && (
            <label>
              Full name
              <input
                value={fullName}
                onChange={event => setFullName(event.target.value)}
                required
                autoComplete="name"
                placeholder="Enter your full name"
              />
            </label>
          )}

          {isSignup || loginMode === 'email' ? (
            <label>
              Email address
              <input
                type="email"
                value={email}
                onChange={event => setEmail(event.target.value)}
                required
                autoComplete="email"
                placeholder="you@example.com"
              />
            </label>
          ) : (
            <label>
              Security username
              <input
                value={username}
                onChange={event => setUsername(event.target.value.toUpperCase())}
                required
                autoComplete="username"
                autoCapitalize="characters"
                placeholder="Enter your assigned username"
              />
            </label>
          )}

          <label>
            Password
            <div className="auth-password">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={event => setPassword(event.target.value)}
                required
                minLength={isSignup ? 8 : undefined}
                autoComplete={isSignup ? 'new-password' : 'current-password'}
                placeholder={isSignup ? 'At least 8 characters' : 'Enter your password'}
              />
              <button
                type="button"
                className="auth-eye"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword(value => !value)}
              >
                {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
              </button>
            </div>
          </label>

          {message && <p className="auth-message" role="status">{message}</p>}

          <button className="auth-submit" type="submit" disabled={busy}>
            {busy ? 'Please wait…' : isSignup ? 'Request account' : 'Sign in'}
          </button>
        </form>

        <button
          className="auth-toggle"
          type="button"
          onClick={() => {
            setIsSignup(value => !value);
            setLoginMode('email');
            setMessage('');
          }}
        >
          {isSignup
            ? 'Already have an account? Sign in'
            : 'Need an account? Request access'}
        </button>

        <p className="auth-footnote">
          New accounts require an administrator to assign the appropriate estate role.
          Security officers use their assigned username.
        </p>
      </section>
    </main>
  );
}
