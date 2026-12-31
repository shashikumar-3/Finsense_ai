import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import AuthLayout from '../components/AuthLayout'
import GoogleSignInButton from '../components/GoogleSignInButton'
import { useAuth } from '../context/AuthContext'

const initialForm = {
  name: '',
  email: '',
  username: '',
  password: '',
}

function SignInPage() {
  const navigate = useNavigate()
  const { signUp, loginWithGoogle } = useAuth()
  const [formData, setFormData] = useState(initialForm)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    setMessage('')
    const result = await signUp(formData)

    if (!result.ok) {
      setError(result.message)
      return
    }

    if (result.requiresEmailConfirmation) {
      setMessage('Account created. Check your email to confirm your address before logging in.')
      return
    }

    navigate('/overview', { replace: true })
  }

  async function handleGoogleSignIn() {
    setError('')
    const result = await loginWithGoogle()

    if (!result.ok) {
      setError(result.message)
    }
  }

  return (
    <AuthLayout
      eyebrow="Register"
      title="Create your FinSense research workspace"
      description="Set up an account to track NSE holdings, review investing behavior, run macro sensitivity scenarios, and save financial plans."
      footer={
        <p>
          Already have an account?{' '}
          <Link to="/login" className="font-medium text-accent transition-colors duration-150 hover:opacity-80">
            Login here
          </Link>
        </p>
      }
    >
      <div>
        <p className="text-[12px] font-medium text-muted">New account</p>
        <h2 className="mt-1 text-[24px] font-medium tracking-[-0.02em] text-primary">Sign up</h2>
        <p className="mt-2 text-[13px] leading-5 text-muted">
          Email confirmation may be required before signing in.
        </p>
      </div>

      <form className="mt-6 space-y-4" onSubmit={handleSubmit}>
        <label className="block">
          <span className="mb-1.5 block text-[13px] font-medium text-secondary">Full name</span>
          <input
            className="input-shell h-10 w-full"
            placeholder="Aisha Mehta"
            value={formData.name}
            onChange={(event) =>
              setFormData((current) => ({ ...current, name: event.target.value }))
            }
            required
          />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[13px] font-medium text-secondary">Email</span>
          <input
            className="input-shell h-10 w-full"
            type="email"
            placeholder="aisha@example.com"
            value={formData.email}
            onChange={(event) =>
              setFormData((current) => ({ ...current, email: event.target.value }))
            }
            required
          />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[13px] font-medium text-secondary">Username</span>
          <input
            className="input-shell h-10 w-full"
            placeholder="aishamehta"
            value={formData.username}
            onChange={(event) =>
              setFormData((current) => ({ ...current, username: event.target.value }))
            }
            required
          />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-[13px] font-medium text-secondary">Password</span>
          <input
            className="input-shell h-10 w-full"
            type="password"
            placeholder="Minimum 8 characters"
            value={formData.password}
            onChange={(event) =>
              setFormData((current) => ({ ...current, password: event.target.value }))
            }
            minLength={8}
            required
          />
        </label>

        {error ? (
          <div role="alert" className="rounded-[8px] border border-negative/25 bg-negative/10 px-3.5 py-2.5 text-[13px] text-negative">
            {error}
          </div>
        ) : null}

        {message ? (
          <div role="status" className="rounded-[8px] border border-positive/25 bg-positive/10 px-3.5 py-2.5 text-[13px] text-positive">
            {message}
          </div>
        ) : null}

        <button type="submit" className="btn-primary h-10 w-full">
          Create account
        </button>
      </form>

      <div className="my-5 flex items-center gap-3">
        <div className="h-px flex-1 bg-hairline" />
        <span className="text-[12px] text-muted">or</span>
        <div className="h-px flex-1 bg-hairline" />
      </div>

      <GoogleSignInButton onSuccess={handleGoogleSignIn} onError={setError} text="signup_with" />
    </AuthLayout>
  )
}

export default SignInPage
