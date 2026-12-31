import { useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout'
import GoogleSignInButton from '../components/GoogleSignInButton'
import { useAuth } from '../context/AuthContext'

const initialForm = {
  identifier: '',
  password: '',
}

function LoginPage() {
  const navigate = useNavigate()
  const location = useLocation()
  const { login, loginWithGoogle } = useAuth()
  const [formData, setFormData] = useState(initialForm)
  const [error, setError] = useState('')

  const redirectTo = location.state?.from
    ? `${location.state.from.pathname}${location.state.from.search ?? ''}`
    : '/overview'

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    const result = await login(formData)

    if (!result.ok) {
      setError(result.message)
      return
    }

    navigate(redirectTo, { replace: true })
  }

  async function handleGoogleLogin() {
    setError('')
    const result = await loginWithGoogle()

    if (!result.ok) {
      setError(result.message)
    }
  }

  return (
    <AuthLayout
      eyebrow="Account"
      title="Indian equity research and portfolio tracking in one desk"
      description="Sign in with your email to open your FinSense workspace, holdings ledger, scenario tools, and saved reports."
      footer={
        <p>
          New here?{' '}
          <Link to="/sign-in" className="font-medium text-accent transition-colors duration-150 hover:opacity-80">
            Create an account
          </Link>
        </p>
      }
    >
      <div>
        <p className="text-[12px] font-medium text-muted">Account access</p>
        <h2 className="mt-1 text-[24px] font-medium tracking-[-0.02em] text-primary">Sign in</h2>
        {import.meta.env.DEV ? (
          <p className="mt-2 text-[13px] leading-5 text-muted">
            Development demo credentials are available only in the local environment.
          </p>
        ) : null}
      </div>

      <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-medium text-secondary">Email address</span>
          <input
            className="input-shell h-10 w-full"
            type="email"
            placeholder="you@example.com"
            value={formData.identifier}
            onChange={(event) =>
              setFormData((current) => ({ ...current, identifier: event.target.value }))
            }
            required
          />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[13px] font-medium text-secondary">Password</span>
          <input
            className="input-shell h-10 w-full"
            type="password"
            placeholder="Enter password"
            value={formData.password}
            onChange={(event) =>
              setFormData((current) => ({ ...current, password: event.target.value }))
            }
            required
          />
        </label>

        {error ? (
          <div role="alert" className="rounded-[8px] border border-negative/25 bg-negative/10 px-3.5 py-2.5 text-[13px] text-negative">
            {error}
          </div>
        ) : null}

        <button type="submit" className="btn-primary h-10 w-full">
          Login
        </button>
      </form>

      <div className="my-5 flex items-center gap-3">
        <div className="h-px flex-1 bg-hairline" />
        <span className="text-[12px] text-muted">or</span>
        <div className="h-px flex-1 bg-hairline" />
      </div>

      <GoogleSignInButton onSuccess={handleGoogleLogin} onError={setError} text="signin_with" />
    </AuthLayout>
  )
}

export default LoginPage
