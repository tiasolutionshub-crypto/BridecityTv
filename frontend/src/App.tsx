import { useEffect, useState, type FormEvent } from 'react'
import './App.css'
import ConferenceStudio from './features/conference/ConferenceStudio'
import DevelopmentPublicViewer from './features/conference/DevelopmentPublicViewer'
import MemberConference from './features/conference/MemberConference'
import ModeratorWorkspace from './features/conference/ModeratorWorkspace'
import InvitationAcceptance from './features/conference/InvitationAcceptance'
import AdminDashboard from './features/admin/AdminDashboard'
import ModeratorApplications from './features/admin/ModeratorApplications'
import { apiPath, appPath, isResetPasswordPath } from './app-paths'

type Page = 'home' | 'login' | 'register' | 'conferences' | 'dashboard' | 'moderator' | 'admin' | 'forgot-password' | 'reset-password' | 'tv'

type User = {
  id: string
  email: string
  displayName: string
  status: string
  roles?: string[]
}

type AuthResponse = {
  status?: string
  message?: string
  user?: User
  expiresAt?: string
}

async function getCsrfToken(): Promise<string> {
  const response = await fetch(apiPath('auth/csrf-token'), {
    credentials: 'same-origin',
    cache: 'no-store'
  })

  if (!response.ok) {
    throw new Error('Unable to initialize secure authentication.')
  }

  const data: { csrfToken?: string } = await response.json()

  if (!data.csrfToken) {
    throw new Error('Security token was not returned.')
  }

  return data.csrfToken
}


function PasswordVisibilityToggle({
  visible,
  onToggle,
}: {
  visible: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      className="bcc-password-eye"
      onClick={onToggle}
      aria-label={visible ? 'Hide password' : 'Show password'}
      aria-pressed={visible}
      title={visible ? 'Hide password' : 'Show password'}
    >
      {visible ? '🙈' : '👁'}
    </button>
  )
}

function PublicTelevisionApp() {
  return (
    <div
      style={{
        minHeight: '100vh',
        background: '#ffffff',
        color: '#142a4d'
      }}
    >
      <DevelopmentPublicViewer publicPresentation />
    </div>
  )
}

function AppEntry() {
  const params = new URLSearchParams(window.location.search)

  const publicTvMode =
    params.get('page') === 'tv' &&
    params.get('public_view') === '1'

  if (publicTvMode) {
    return <PublicTelevisionApp />
  }

  return <App />
}

function App() {
  const [page, setPage] = useState<Page>(() =>
    isResetPasswordPath()
      ? 'reset-password'
      : new URLSearchParams(window.location.search).get('page') === 'tv'
        ? 'tv'
      : new URLSearchParams(window.location.search)
          .get('page') === 'conferences'
        ? 'conferences'
        : new URLSearchParams(window.location.search)
            .get('page') === 'login'
          ? 'login'
          : 'home'
  )
  const [resetToken, setResetToken] = useState(() =>
    new URLSearchParams(window.location.search).get('token') || ''
  )
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [notice, setNotice] = useState('')
  const [user, setUser] = useState<User | null>(null)
  const [pendingConference, setPendingConference] = useState(
    () => new URLSearchParams(window.location.search)
      .get('page') === 'conferences'
  )
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [confirmRegistrationPassword, setConfirmRegistrationPassword] = useState('')


  const [visiblePasswords, setVisiblePasswords] =
    useState<Record<string, boolean>>({})

  function togglePasswordVisibility(field: string) {
    setVisiblePasswords(previous => ({
      ...previous,
      [field]: !previous[field],
    }))
  }

  const [busy, setBusy] = useState(false)
  const [checkingSession, setCheckingSession] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    let refreshInProgress = false

    async function refreshSession() {
      if (refreshInProgress) return
      refreshInProgress = true

      try {
        const response = await fetch(apiPath('auth/browser-me'), {
          credentials: 'same-origin',
          cache: 'no-store'
        })

        if (!active) return

        if (response.ok) {
          const data: AuthResponse = await response.json()
          if (data.user) setUser(data.user)
        } else if (response.status === 401) {
          setUser(null)
        }
      } catch {
        // Keep the existing in-memory session after a transient failure.
      } finally {
        refreshInProgress = false
      }
    }

    function handleWindowFocus() {
      void refreshSession()
    }

    async function restoreSession() {
      try {
        const response = await fetch(apiPath('auth/browser-me'), {
          credentials: 'same-origin',
          cache: 'no-store'
        })

        if (response.ok) {
          const data: AuthResponse = await response.json()

          if (active && data.user) {
            setUser(data.user)
            if (!isResetPasswordPath()) {
              setPage(current =>
                current === 'conferences' ||
                current === 'tv' ||
                current === 'login'
                  ? current
                  : 'dashboard'
              )
            }
          }
        }
      } catch {
        // A temporary connection failure does not establish a session.
      } finally {
        if (active) {
          setCheckingSession(false)
        }
      }
    }

    void restoreSession()
    window.addEventListener('focus', handleWindowFocus)

    return () => {
      active = false
      window.removeEventListener('focus', handleWindowFocus)
    }
  }, [])

  function navigate(destination: Page) {
    setError('')
    setNotice('')

    if (destination === 'conferences') {
      window.history.replaceState(
        {},
        '',
        `${appPath()}?page=conferences`
      )
      setPage('conferences')
      return
    }

    if (destination !== 'login') {
      setPendingConference(false)
    }

    if (destination !== 'reset-password') {
      window.history.replaceState({}, '', appPath())
    }

    if (destination === 'moderator' &&
        !user?.roles?.includes('approved_moderator')) {
      setPage('dashboard')
      return
    }

    if (
      destination === 'admin' &&
      !user?.roles?.some(role => role === 'admin' || role === 'super_admin')
    ) {
      setPage(user ? 'dashboard' : 'login')
      return
    }

    setPage(destination)
  }

  async function handleForgotPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    setBusy(true)
    setError('')
    setNotice('')

    try {
      const csrfToken = await getCsrfToken()
      const response = await fetch(apiPath('auth/forgot-password'), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'csrf-token': csrfToken
        },
        body: JSON.stringify({ email })
      })

      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? 'Too many password recovery requests. Please try again later.'
            : 'Unable to process your request. Please try again.'
        )
      }

      setNotice(
        'If an eligible account exists, a password reset email will be sent.'
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request unsuccessful.')
    } finally {
      setBusy(false)
    }
  }

  async function handleResetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    setError('')
    setNotice('')

    if (newPassword.length < 8 || newPassword.length > 128) {
      setError('Password must contain 12–128 characters.')
      return
    }

    if (newPassword !== confirmPassword) {
      setError('The passwords do not match.')
      return
    }

    if (!/^[A-Za-z0-9_-]{43}$/.test(resetToken)) {
      setError('This password-reset link is invalid or incomplete.')
      return
    }

    setBusy(true)

    try {
      const csrfToken = await getCsrfToken()
      const response = await fetch(apiPath('auth/reset-password'), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'csrf-token': csrfToken
        },
        body: JSON.stringify({ token: resetToken, newPassword })
      })

      const data: AuthResponse = await response.json()

      if (!response.ok) {
        throw new Error(data.message || 'Password reset unsuccessful.')
      }

      setNewPassword('')
      setConfirmPassword('')
      setPassword('')
      setResetToken('')
      window.history.replaceState({}, '', appPath())
      setPage('login')
      setNotice('Your password has been updated. Please sign in.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password reset failed.')
    } finally {
      setBusy(false)
    }
  }


  async function handleRegistration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    setError('')
    setNotice('')

    if (displayName.trim().length < 2 || displayName.trim().length > 100) {
      setError('Display name must contain 2-100 characters.')
      return
    }

    if (password.length < 8 || password.length > 128) {
      setError('Password must contain 8-128 characters.')
      return
    }

    if (password !== confirmRegistrationPassword) {
      setError('The passwords do not match.')
      return
    }

    setBusy(true)

    try {
      const response = await fetch(apiPath('auth/register'), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email.trim(),
          displayName: displayName.trim(),
          password
        })
      })

      const data: AuthResponse = await response.json()

      if (!response.ok) {
        throw new Error(
          response.status === 409
            ? 'This email address cannot be registered. Try signing in or recovering your account.'
            : data.message || 'Registration unsuccessful.'
        )
      }

      setPassword('')
      setConfirmRegistrationPassword('')
      setDisplayName('')
      setPage('login')
      setNotice(
        'Registration received. Check your email and complete verification before signing in.'
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.')
    } finally {
      setBusy(false)
    }
  }

  async function handleResendVerification() {
    if (busy) return

    setError('')
    setNotice('')

    const normalizedEmail = email.trim()

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('Enter a valid email address to request verification.')
      return
    }

    setBusy(true)

    try {
      const response = await fetch(apiPath('auth/resend-verification'), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail })
      })

      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? 'Too many requests. Please try again later.'
            : 'Unable to process the request. Please try again later.'
        )
      }

      setNotice(
        'If your account is awaiting verification and is eligible for another email, a verification link will be sent. Please check your inbox and spam folder.'
      )
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to request verification email.'
      )
    } finally {
      setBusy(false)
    }
  }

  async function handleLogin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return

    setBusy(true)
    setError('')

    try {
      const csrfToken = await getCsrfToken()

      const response = await fetch(apiPath('auth/browser-login'), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
          'Content-Type': 'application/json',
          'csrf-token': csrfToken
        },
        body: JSON.stringify({ email, password })
      })

      const data: AuthResponse = await response.json()

      if (!response.ok || !data.user) {
        throw new Error(
          response.status === 401
            ? 'Invalid credentials or account not yet verified.'
            : data.message || 'Sign in was unsuccessful.'
        )
      }

      setUser(data.user)
      setPassword('')

      if (pendingConference) {
        setPendingConference(false)
        window.history.replaceState(
          {},
          '',
          `${appPath()}?page=conferences`
        )
        setPage('conferences')
        return
      }

      setPage('dashboard')
      setPendingConference(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.')
    } finally {
      setBusy(false)
    }
  }

  async function handleLogout() {
    if (busy) return

    setBusy(true)
    setError('')

    try {
      const csrfToken = await getCsrfToken()

      const response = await fetch(apiPath('auth/browser-logout'), {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'csrf-token': csrfToken }
      })

      if (!response.ok && response.status !== 401) {
        throw new Error('Sign out could not be completed. Please try again.')
      }

      setUser(null)
      setEmail('')
      setPassword('')
      setPage('home')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign out.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="connect-app">
      <header className="connect-header">
        <div className="connect-brand">
          <span className="brand-symbol">BC</span>
          <span>
            <strong>BRIDE CITY</strong>
            <small>CONNECT V2</small>
          </span>
        </div>

        <nav aria-label="Main navigation">
          <button onClick={() => navigate('home')}>Home</button>
          <button onClick={() => navigate('conferences')}>Conferences</button>
          {user ? (
            <>
              <button onClick={() => navigate('dashboard')}>Dashboard</button>
              {user.roles?.includes('approved_moderator') && (
                <button onClick={() => navigate('moderator')}>
                  Moderator Workspace
                </button>
              )}
              {user.roles?.some(role => role === 'admin' || role === 'super_admin') && (
                <button onClick={() => navigate('admin')}>
                  Administration
                </button>
              )}
              <button className="primary-button" disabled={busy}
                onClick={() => void handleLogout()}>
                {busy ? 'Please wait...' : 'Sign Out'}
              </button>
            </>
          ) : (
            <>
              <button onClick={() => navigate('login')}>Sign In</button>
              <button className="primary-button" onClick={() => navigate('register')}>
                Get Started
              </button>
            </>
          )}
        </nav>
      </header>

      <main className="connect-main">
        {checkingSession ? (
          <section className="placeholder-section">
            <h1>Loading Bride City Connect...</h1>
          </section>
        ) : page === 'home' ? (
          <section className="welcome-section">
            <div className="welcome-content">
              <span className="eyebrow">WELCOME TO BRIDE CITY CONNECT</span>
              <h1>Connect. Communicate. Collaborate.</h1>
              <p>
                A unified digital meeting and conferencing platform
                connecting people, communities and organizations.
              </p>
              <div className="welcome-actions">
                <button className="primary-button"
                  onClick={() => navigate(user ? 'dashboard' : 'register')}>
                  {user ? 'Open Dashboard' : 'Join Bride City Connect'}
                </button>
                <button className="secondary-button"
                  onClick={() => navigate(user ? 'dashboard' : 'login')}>
                  {user ? 'My Account' : 'Sign In'}
                </button>
              </div>
            </div>
            <div className="welcome-visual" aria-hidden="true">
              <div className="visual-circle">BCC</div>
              <div className="visual-label">ONE COMMUNITY. MANY CONNECTIONS.</div>
            </div>
          </section>
        ) : page === 'login' && !user ? (
          <section className="placeholder-section">
            <span className="eyebrow">SECURE MEMBER ACCESS</span>
            <h1>Sign In</h1>
            <p>Access your Bride City Connect account.</p>

            <form onSubmit={(event) => void handleLogin(event)}
              style={{ maxWidth: 390, width: '100%', margin: '24px auto',
                display: 'grid', gap: 14, textAlign: 'left' }}>
              <label htmlFor="login-email">Email address</label>
              <input id="login-email" type="email" required
                autoComplete="username" maxLength={254}
                value={email} onChange={event => setEmail(event.target.value)}
                style={{ padding: 13, borderRadius: 8, border: '1px solid #a9b4c6',
                  width: '100%', boxSizing: 'border-box' }} />

              <label htmlFor="login-password">Password</label>
              <div className="bcc-password-field">
<input id="login-password" type={visiblePasswords["login-password"] ? "text" : "password"} required
                autoComplete="current-password" maxLength={128}
                value={password}
                onChange={event => setPassword(event.target.value)}
                style={{ padding: "13px 48px 13px 13px", borderRadius: 8, border: '1px solid #a9b4c6',
                  width: '100%', boxSizing: 'border-box' }} />
              <PasswordVisibilityToggle
                visible={Boolean(visiblePasswords["login-password"])}
                onToggle={() => togglePasswordVisibility("login-password")}
              />
</div>

              <button type="button" className="secondary-button"
                onClick={() => navigate('forgot-password')}>
                Forgot Password?
              </button>

              {notice && <p role="status">{notice}</p>}
              {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}

              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? 'Signing in...' : 'Sign In Securely'}
              </button>
            </form>

            <button className="secondary-button" onClick={() => navigate('home')}>
              Back to Home
            </button>
          </section>
        ) : page === 'forgot-password' && !user ? (
          <section className="placeholder-section">
            <span className="eyebrow">ACCOUNT RECOVERY</span>
            <h1>Forgot Password?</h1>
            <p>Enter your registered email address to request a reset link.</p>

            <form onSubmit={(event) => void handleForgotPassword(event)}
              style={{ maxWidth: 390, width: '100%', margin: '24px auto',
                display: 'grid', gap: 14, textAlign: 'left' }}>
              <label htmlFor="recovery-email">Email address</label>
              <input id="recovery-email" type="email" required
                autoComplete="email" maxLength={254}
                value={email} onChange={event => setEmail(event.target.value)}
                style={{ padding: 13, borderRadius: 8,
                  border: '1px solid #a9b4c6', width: '100%',
                  boxSizing: 'border-box' }} />

              {notice && <p role="status">{notice}</p>}
              {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}

              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? 'Processing...' : 'Send Password Reset Link'}
              </button>
            </form>

            <button className="secondary-button"
              onClick={() => navigate('login')}>
              Back to Sign In
            </button>
          </section>
        ) : page === 'reset-password' ? (
          <section className="placeholder-section">
            <span className="eyebrow">SECURE ACCOUNT RECOVERY</span>
            <h1>Reset Password</h1>
            <p>Choose a new password containing 12–128 characters.</p>

            <form onSubmit={(event) => void handleResetPassword(event)}
              style={{ maxWidth: 390, width: '100%', margin: '24px auto',
                display: 'grid', gap: 14, textAlign: 'left' }}>
              <label htmlFor="reset-new-password">New password</label>
              <div className="bcc-password-field">
<input id="reset-new-password" type={visiblePasswords["reset-new-password"] ? "text" : "password"} required
                minLength={8} maxLength={128}
                autoComplete="new-password" value={newPassword}
                onChange={event => setNewPassword(event.target.value)}
                style={{ padding: "13px 48px 13px 13px", borderRadius: 8,
                  border: '1px solid #a9b4c6', width: '100%',
                  boxSizing: 'border-box' }} />
              <PasswordVisibilityToggle
                visible={Boolean(visiblePasswords["reset-new-password"])}
                onToggle={() => togglePasswordVisibility("reset-new-password")}
              />
</div>

              <label htmlFor="reset-confirm-password">Confirm new password</label>
              <div className="bcc-password-field">
<input id="reset-confirm-password" type={visiblePasswords["reset-confirm-password"] ? "text" : "password"} required
                minLength={8} maxLength={128}
                autoComplete="new-password" value={confirmPassword}
                onChange={event => setConfirmPassword(event.target.value)}
                style={{ padding: "13px 48px 13px 13px", borderRadius: 8,
                  border: '1px solid #a9b4c6', width: '100%',
                  boxSizing: 'border-box' }} />
              <PasswordVisibilityToggle
                visible={Boolean(visiblePasswords["reset-confirm-password"])}
                onToggle={() => togglePasswordVisibility("reset-confirm-password")}
              />
</div>

              {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}

              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? 'Updating...' : 'Update Password'}
              </button>
            </form>

            <button className="secondary-button"
              onClick={() => navigate('login')}>
              Back to Sign In
            </button>
          </section>
        ) : page === 'dashboard' && user ? (
          <section className="member-dashboard">
            <div className="dashboard-heading">
              <div>
                <span className="eyebrow">BRIDE CITY CONNECT V2</span>
                <h1>Welcome, {user.displayName}</h1>
                <p>Manage your programmes, invitations and account.</p>
              </div>
              <span className="dashboard-role">
                {user.roles?.includes('super_admin')
                  ? 'Super Administrator'
                  : user.roles?.includes('admin')
                    ? 'Administrator'
                    : user.roles?.includes('approved_moderator')
                  ? 'Approved Moderator'
                  : 'Member'}
              </span>
            </div>

            <div className="dashboard-layout">
              <div className="dashboard-main">
                <div className="dashboard-card">
                  <div className="dashboard-card-heading">
                    <h2>Programme Invitations</h2>
                    <span className="dashboard-card-tag">Private access</span>
                  </div>
                  <InvitationAcceptance />
                </div>

                <div className="dashboard-card">
                  <div className="dashboard-card-heading">
                    <h2>Available Programmes</h2>
                  </div>
                  <p className="dashboard-description">
                    Explore programmes available to your account.
                  </p>
                  <p className="dashboard-description">
                    Open the dedicated widescreen Conference Studio
                    to join meetings, manage participants and access
                    conference controls.
                  </p>
                  <button
                    className="primary-button"
                    onClick={() => navigate('conferences')}
                  >
                    Open Conference Studio
                  </button>
                </div>
              </div>

              <aside className="dashboard-sidebar">
                <div className="dashboard-card">
                  <h2>Account Overview</h2>
                  <dl className="dashboard-account">
                    <dt>Name</dt>
                    <dd>{user.displayName}</dd>
                    <dt>Email</dt>
                    <dd>{user.email}</dd>
                    <dt>Status</dt>
                    <dd>{user.status}</dd>
                    <dt>Platform Role</dt>
                    <dd>
                      {user.roles?.length
                        ? user.roles.join(', ')
                        : 'Member'}
                    </dd>
                  </dl>
                </div>

                {user.roles?.includes('approved_moderator') && (
                  <div className="dashboard-card">
                    <h2>Moderator Tools</h2>
                    <p className="dashboard-description">
                      Manage programmes, issue invitations and
                      coordinate your conferences.
                    </p>
                    <button
                      className="primary-button"
                      onClick={() => navigate('moderator')}
                    >
                      Open Moderator Workspace
                    </button>
                  </div>
                )}
              </aside>
            </div>

            {!user.roles?.some(role =>
              role === 'admin' ||
              role === 'super_admin' ||
              role === 'approved_moderator'
            ) && <ModeratorApplications />}

            {error && <p role="alert">{error}</p>}
          </section>
        ) : page === 'register' ? (
          <section className="placeholder-section">
            <span className="eyebrow">BRIDE CITY CONNECT V2</span>
            <h1>Create Your Account</h1>
            <p>Join Bride City Connect. Email verification is required.</p>

            <form onSubmit={(event) => void handleRegistration(event)}
              style={{ maxWidth: 390, width: '100%', margin: '24px auto',
                display: 'grid', gap: 14, textAlign: 'left' }}>

              <label htmlFor="registration-name">Display name</label>
              <input id="registration-name" type="text" required
                minLength={2} maxLength={100}
                autoComplete="name" value={displayName}
                onChange={event => setDisplayName(event.target.value)}
                style={{ padding: 13, borderRadius: 8,
                  border: '1px solid #a9b4c6', width: '100%',
                  boxSizing: 'border-box' }} />

              <label htmlFor="registration-email">Email address</label>
              <input id="registration-email" type="email" required
                maxLength={254} autoComplete="email" value={email}
                onChange={event => setEmail(event.target.value)}
                style={{ padding: 13, borderRadius: 8,
                  border: '1px solid #a9b4c6', width: '100%',
                  boxSizing: 'border-box' }} />

              <label htmlFor="registration-password">Password</label>
              <div className="bcc-password-field">
<input id="registration-password" type={visiblePasswords["registration-password"] ? "text" : "password"} required
                minLength={8} maxLength={128}
                autoComplete="new-password" value={password}
                onChange={event => setPassword(event.target.value)}
                style={{ padding: "13px 48px 13px 13px", borderRadius: 8,
                  border: '1px solid #a9b4c6', width: '100%',
                  boxSizing: 'border-box' }} />
              <PasswordVisibilityToggle
                visible={Boolean(visiblePasswords["registration-password"])}
                onToggle={() => togglePasswordVisibility("registration-password")}
              />
</div>

              <label htmlFor="registration-confirm">Confirm password</label>
              <div className="bcc-password-field">
<input id="registration-confirm" type={visiblePasswords["registration-confirm"] ? "text" : "password"} required
                minLength={8} maxLength={128}
                autoComplete="new-password"
                value={confirmRegistrationPassword}
                onChange={event => setConfirmRegistrationPassword(event.target.value)}
                style={{ padding: "13px 48px 13px 13px", borderRadius: 8,
                  border: '1px solid #a9b4c6', width: '100%',
                  boxSizing: 'border-box' }} />
              <PasswordVisibilityToggle
                visible={Boolean(visiblePasswords["registration-confirm"])}
                onToggle={() => togglePasswordVisibility("registration-confirm")}
              />
</div>

              {error && <p role="alert" style={{ color: '#b42318' }}>{error}</p>}

              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? 'Registering...' : 'Create Account'}
              </button>
            </form>

            <button
              className="secondary-button"
              type="button"
              disabled={busy}
              onClick={() => void handleResendVerification()}
            >
              Resend Verification Email
            </button>

            {notice && <p role="status">{notice}</p>}

            <button className="secondary-button"
              onClick={() => navigate('login')}>
              Already registered? Sign In
            </button>
          </section>
        ) : page === 'tv' ? (
          <DevelopmentPublicViewer />
        ) : page === 'moderator' &&
            user?.roles?.includes('approved_moderator') ? (
          <ModeratorWorkspace onOpenConferences={() => navigate('conferences')} />
        ) : page === 'admin' && user?.roles?.some(role => role === 'admin' || role === 'super_admin') ? (
          <AdminDashboard currentUserId={user.id} />
        ) : page === 'conferences' ? (
          user?.roles?.includes('approved_moderator') ? (
            <ConferenceStudio />
          ) : (
            <MemberConference
              isAuthenticated={Boolean(user)}
              onSignIn={() => {
                setPendingConference(true)
                navigate('login')
              }}
            />
          )
        ) : (
          <section className="placeholder-section">
            <span className="eyebrow">BRIDE CITY CONNECT V2</span>
            <h1>{user ? 'Member Dashboard' : 'Sign In'}</h1>
            {user ? (
              <>
                <p>Welcome, {user.displayName}.</p>
              </>
            ) : (
              <p>Please sign in to access your dashboard.</p>
            )}
            <button className="secondary-button"
              onClick={() => navigate(user ? 'dashboard' : 'home')}>
              Back
            </button>
          </section>
        )}
      </main>

      <footer className="connect-footer">
        <span>© {new Date().getFullYear()} Bride City Connect</span>
        <span>Connecting people. Building communities.</span>
      </footer>
    </div>
  )
}

export default AppEntry
