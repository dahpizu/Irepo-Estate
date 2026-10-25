import { useEffect, useState } from 'react';
import { supabase } from './lib/supabase';
import { ShieldCheck, Eye, EyeOff } from 'lucide-react';
import './Auth.css';

export default function Auth({ children }) {
  const [session, setSession] = useState(undefined);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [isSignup, setIsSignup] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');

  useEffect(() => {
    let subscription;

    async function initialize() {
      if (!supabase) {
        setMessage('Supabase configuration is missing. Check .env.local and restart Vite.');
        setBusy(false);
        return;
      }

      const { data, error } = await supabase.auth.getSession();

      if (error) setMessage(error.message);
      setSession(data?.session ?? null);
      setBusy(false);

      const result = supabase.auth.onAuthStateChange((_event, nextSession) => {
        setSession(nextSession);
      });

      subscription = result.data.subscription;
    }

    initialize();

    return () => subscription?.unsubscribe();
  }, []);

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
          email,
          password,
          options: {
            data: { full_name: fullName },
          },
        });

        if (error) throw error;

        setMessage(
          'Account request created. Check your email if confirmation is required. An administrator must assign your estate role before you can access estate records.'
        );
        setIsSignup(false);
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email,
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

  async function handleSignOut() {
    if (!supabase) return;

    const { error } = await supabase.auth.signOut();
    if (error) setMessage(error.message);
  }

  if (busy && session === undefined) {
    return <div className="auth-loading">Loading Irepo Estate…</div>;
  }

  if (session) {
    return (
      <>
        <div className="auth-session-bar">
          <span>Signed in as {session.user.email}</span>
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
        <p className="auth-subtitle">
          Census and Security Management System
        </p>

        <form onSubmit={handleSubmit}>
          {isSignup && (
            <label>
              Full name
              <input
                value={fullName}
                onChange={(event) => setFullName(event.target.value)}
                required
                autoComplete="name"
                placeholder="Enter your full name"
              />
            </label>
          )}

          <label>
            Email address
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
              autoComplete="email"
              placeholder="you@example.com"
            />
          </label>

          <label>
            Password
            <div className="auth-password">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                minLength={8}
                autoComplete={isSignup ? 'new-password' : 'current-password'}
                placeholder="At least 8 characters"
              />
              <button
                type="button"
                className="auth-eye"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword(!showPassword)}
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
            setIsSignup(!isSignup);
            setMessage('');
          }}
        >
          {isSignup
            ? 'Already have an account? Sign in'
            : 'Need an account? Request access'}
        </button>

        <p className="auth-footnote">
          New accounts require an administrator to assign the appropriate estate role.
        </p>
      </section>
    </main>
  );
}
