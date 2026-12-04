import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { ErrorBoundary } from './components/ErrorBoundary'
import { installGlobalErrorHandlers, reportError } from './utils/diagnostics'

// Every error is recorded and sent to the server (field bug 2026-12-04: a
// blank screen on a pompiste's phone, with nothing to tell why).
installGlobalErrorHandlers()

createRoot(document.getElementById('root')!, {
  // Caught by a boundary: already reported by it (componentDidCatch).
  onUncaughtError: (error, info) => reportError('react-uncaught', error, { component: info.componentStack?.slice(0, 4000) ?? null }),
  onRecoverableError: (error) => reportError('react-recoverable', error),
}).render(
  <StrictMode>
    <ErrorBoundary scope="app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
)

// The app is drawn: the blank-screen watchdog in index.html stands down for the boot.
;(window as unknown as { __appBooted?: boolean }).__appBooted = true
