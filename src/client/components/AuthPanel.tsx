import { useState, type FormEvent } from 'react';
import type { AuthResponse } from '../../shared/types.js';
import { login, signup } from '../api.js';
import { UserIcon } from './Icons.js';

interface AuthPanelProps {
  auth: AuthResponse | null;
  onAuthenticated: (auth: AuthResponse) => void;
  onLogout: () => void;
}

export function AuthPanel({ auth, onAuthenticated, onLogout }: AuthPanelProps) {
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);

  if (auth) {
    return (
      <section className="panel auth-panel" aria-label="Account">
        <div className="panel-header">
          <h2 className="panel-title-icon">
            <UserIcon width={16} height={16} className="icon-green" />
            Account
          </h2>
          <span className={`role-pill role-${auth.user.role}`}>{auth.user.role}</span>
        </div>
        <div className="user-card">
          <div className="user-info">
            <p className="user-name">{auth.user.name}</p>
            <p className="user-email">{auth.user.email}</p>
          </div>
          <button type="button" className="btn btn-secondary touch-target" onClick={onLogout}>
            Log out
          </button>
        </div>
      </section>
    );
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (mode === 'signup' && !trimmedName) {
      setErrorTick((t) => t + 1);
      setError('Please enter your name.');
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorTick((t) => t + 1);
      setError('Please enter a valid email address (e.g. you@example.com).');
      return;
    }

    if (mode === 'signup' && password.length < 6) {
      setErrorTick((t) => t + 1);
      setError('Password must be at least 6 characters.');
      return;
    }

    if (mode === 'login' && password.length === 0) {
      setErrorTick((t) => t + 1);
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);

    try {
      const response =
        mode === 'signup'
          ? await signup({ name: trimmedName, email: trimmedEmail, password })
          : await login({ email: trimmedEmail, password });

      onAuthenticated(response);
      setPassword('');
    } catch (err) {
      setErrorTick((t) => t + 1);
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="panel auth-panel" aria-label="Authentication">
      <div className="auth-tabs" role="tablist" aria-label="Account access">
        <div
          className="auth-tab-indicator"
          style={{ transform: mode === 'signup' ? 'translateX(100%)' : 'translateX(0%)' }}
          aria-hidden="true"
        />
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'login'}
          className={`auth-tab ${mode === 'login' ? 'active' : ''}`}
          onClick={() => {
            setMode('login');
            setError(null);
          }}
        >
          Log in
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'signup'}
          className={`auth-tab ${mode === 'signup' ? 'active' : ''}`}
          onClick={() => {
            setMode('signup');
            setError(null);
          }}
        >
          Sign up
        </button>
      </div>

      <form className="auth-form" noValidate onSubmit={(e) => void handleSubmit(e)}>
        {mode === 'signup' && (
          <div className="field">
            <label htmlFor="auth-name">Name</label>
            <input
              id="auth-name"
              name="name"
              type="text"
              autoComplete="name"
              required
              minLength={1}
              maxLength={100}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Aarav Fan"
            />
          </div>
        )}

        <div className="field">
          <label htmlFor="auth-email">Email</label>
          <input
            id="auth-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
          />
        </div>

        <div className="field">
          <label htmlFor="auth-password">Password</label>
          <input
            id="auth-password"
            name="password"
            type="password"
            autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
            required
            minLength={mode === 'signup' ? 6 : 1}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder={mode === 'signup' ? 'At least 6 characters' : 'Your password'}
          />
        </div>

        {error && (
          <p key={errorTick} className="form-error shake-once" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="btn btn-primary touch-target" disabled={submitting}>
          {submitting ? 'Please wait…' : mode === 'signup' ? 'Create fan account' : 'Log in'}
        </button>
      </form>
    </section>
  );
}
