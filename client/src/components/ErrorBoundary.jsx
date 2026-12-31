import React from 'react'
import { AlertTriangle } from 'lucide-react'

export class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = { hasError: false, error: null }
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error }
  }

  componentDidCatch(error, errorInfo) {
    if (import.meta.env.DEV) {
      console.error('[FinSense ErrorBoundary caught error]:', error, errorInfo)
    }
  }

  handleReload = () => {
    window.location.reload()
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null })
    window.location.href = '/'
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-canvas px-6 text-primary">
          <div className="glass-panel max-w-md rounded-[16px] p-8 text-center">
            <div className="mx-auto mb-4 flex h-10 w-10 items-center justify-center rounded-[10px] border border-negative/25 bg-negative/10 text-negative">
              <AlertTriangle className="h-5 w-5" strokeWidth={1.5} />
            </div>
            <h1 className="text-[18px] font-medium tracking-[-0.01em] text-primary">
              Something went wrong
            </h1>
            <p className="mt-2 text-[14px] leading-6 text-secondary">
              An unexpected error prevented this view from displaying.
            </p>
            {import.meta.env.DEV && this.state.error?.message ? (
              <div className="mt-4 max-h-32 overflow-auto rounded-[8px] border border-hairline bg-raised p-3 text-left font-mono text-[12px] text-negative">
                {this.state.error.message}
              </div>
            ) : null}
            <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-center">
              <button
                type="button"
                onClick={this.handleReload}
                className="btn-primary"
              >
                Reload page
              </button>
              <button
                type="button"
                onClick={this.handleReset}
                className="btn-secondary"
              >
                Return home
              </button>
            </div>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}

export default ErrorBoundary
