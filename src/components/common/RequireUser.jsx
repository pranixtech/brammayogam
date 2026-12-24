import { useEffect, useState } from 'react'
import { Navigate, useLocation } from 'react-router-dom'
import { getUserSession } from '../../services/userAuthApi'

export function RequireUser({ children, googleOnly = false }) {
  const location = useLocation()
  const [state, setState] = useState('loading')
  const [blockedMessage, setBlockedMessage] = useState('')

  useEffect(() => {
    let active = true
    getUserSession()
      .then(({ user }) => {
        if (active) setState(user && (!googleOnly || user.googleLinked) ? 'signed-in' : 'signed-out')
      })
      .catch((error) => {
        if (!active) return
        setBlockedMessage(error.code === 'ACCOUNT_BLOCKED' ? error.message : '')
        setState('signed-out')
      })
    return () => { active = false }
  }, [location.pathname, googleOnly])

  if (state === 'loading') return <section className="user-auth-page"><p role="status">Checking your account…</p></section>
  if (state === 'signed-out') {
    const returnTo = encodeURIComponent(`${location.pathname}${location.search}`)
    return <Navigate to={`/login?returnTo=${returnTo}`} state={blockedMessage ? { blockedMessage } : undefined} replace />
  }
  return children
}
