import { useEffect, useEffectEvent, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { getUserDashboard } from '../services/userDashboardApi'
import { guestPaymentReference } from '../utils/guestCheckout'
import { clearPaymentAttempt, readPaymentAttempt, savePaymentAttempt } from '../utils/paymentAttempt'

// Guest mode is local to one registration page. It never creates an account session.
export function useRegistrationAccess(paymentKey, populateAccount) {
  const location = useLocation()
  const [mode, setMode] = useState('loading')
  const [error, setError] = useState('')
  const [pendingPayment, setPendingPayment] = useState(null)
  const [refresh, setRefresh] = useState(0)
  const [accountKey, setAccountKey] = useState('')
  const loadAccount = useEffectEvent(populateAccount)
  const guest = mode === 'guest'
  const guestKey = paymentKey + '-guest'

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    getUserDashboard(signal)
      .then(data => {
        if (signal.aborted) return
        loadAccount(data)
        setMode('account')
        const key = paymentKey + '-account-' + data.user.id
        setAccountKey(key)
        setPendingPayment(readPaymentAttempt(key))
      })
      .catch(err => {
        if (signal.aborted) return
        if (err.status !== 401) {
          setError(err.message)
          setMode('error')
        } else if (location.state?.guest && !refresh) {
          setMode('guest')
          setPendingPayment(readPaymentAttempt(guestKey))
        } else setMode('choose')
      })
    return () => controller.abort()
  }, [refresh, location.state, paymentKey, guestKey])

  function saveAttempt(attempt) {
    setPendingPayment(attempt)
    if (!guest) return savePaymentAttempt(accountKey, attempt)
    // Keep only recovery references across reloads, never guest contact details or prefill.
    savePaymentAttempt(guestKey, guestPaymentReference(attempt.order))
  }

  function clearAttempt() {
    clearPaymentAttempt(guest ? guestKey : accountKey)
    setPendingPayment(null)
  }

  return {
    mode, guest, error, pendingPayment, saveAttempt, clearAttempt,
    onGuest() {
      setPendingPayment(readPaymentAttempt(guestKey))
      setMode('guest')
    },
    onSignedIn() {
      setMode('loading')
      setRefresh(value => value + 1)
    },
    signInInstead() {
      setPendingPayment(null)
      setMode('choose')
    },
  }
}
