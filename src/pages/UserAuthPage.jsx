import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { getCountryCallingCode, parsePhoneNumberFromString } from 'libphonenumber-js/min'
import { CITY_OPTIONS, findCityOption } from '../data/cities'
import { getCountryName, getCountryOptions } from '../data/countries'
import { useLanguage } from '../i18n/useLanguage'
import { clearFirebaseGoogleSession, getFirebaseGoogleIdToken } from '../services/firebaseGoogleAuth'
import { completeFirebaseGoogleAuth, getUserSession, loginUser, requestUserOtp, verifyUserOtp } from '../services/userAuthApi'

function getSafeReturnTo(value) {
  return value?.startsWith('/') && !value.startsWith('//') ? value : '/dashboard'
}

function getCountryFlag(countryCode) {
  return String.fromCodePoint(...countryCode.split('').map((character) => 127397 + character.charCodeAt(0)))
}

function GoogleMark() {
  return (
    <svg className="user-auth-form__google-mark" viewBox="0 0 18 18" aria-hidden="true">
      <path fill="#4285f4" d="M17.64 9.205c0-.638-.057-1.252-.164-1.841H9v3.481h4.844c-.209 1.125-.843 2.078-1.797 2.715v2.258h2.909c1.702-1.567 2.684-3.874 2.684-6.613Z" />
      <path fill="#34a853" d="M9 18c2.43 0 4.468-.806 5.956-2.182l-2.909-2.258c-.806.54-1.836.859-3.047.859-2.344 0-4.328-1.585-5.037-3.715H.956v2.332A9 9 0 0 0 9 18Z" />
      <path fill="#fbbc05" d="M3.963 10.704A5.41 5.41 0 0 1 3.681 9c0-.592.102-1.167.282-1.704V4.964H.956A9 9 0 0 0 0 9c0 1.452.347 2.827.956 4.036l3.007-2.332Z" />
      <path fill="#ea4335" d="M9 3.58c1.321 0 2.507.454 3.441 1.346l2.581-2.582C13.464.892 11.426 0 9 0A9 9 0 0 0 .956 4.964l3.007 2.332C4.672 5.166 6.656 3.58 9 3.58Z" />
    </svg>
  )
}

export function UserAuthPage({ mode }) {
  const isRegistering = mode === 'register'
  const isResetting = mode === 'reset'
  const navigate = useNavigate()
  const location = useLocation()
  const { language } = useLanguage()
  const returnTo = useMemo(() => getSafeReturnTo(new URLSearchParams(location.search).get('returnTo')), [location.search])
  const [fullName, setFullName] = useState('')
  const [phone, setPhone] = useState('')
  const [whatsappNumber, setWhatsappNumber] = useState('')
  const [whatsappDialCountry, setWhatsappDialCountry] = useState('IN')
  const [whatsappSameAsPhone, setWhatsappSameAsPhone] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [city, setCity] = useState('')
  const [country, setCountry] = useState('IN')
  const [otp, setOtp] = useState('')
  const [challengeId, setChallengeId] = useState('')
  const [deliveryDestination, setDeliveryDestination] = useState('')
  const [devOtp, setDevOtp] = useState('')
  const [googleRegistration, setGoogleRegistration] = useState(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState(() => location.state?.blockedMessage ?? '')
  const countryOptions = useMemo(() => getCountryOptions(language), [language])
  const callingCodeOptions = useMemo(() => countryOptions.flatMap(({ code }) => {
    try {
      return [{ code, callingCode: getCountryCallingCode(code) }]
    } catch {
      return []
    }
  }), [countryOptions])

  useEffect(() => {
    let active = true
    getUserSession()
      .then(({ user }) => {
        if (active && user) navigate(returnTo, { replace: true })
      })
      .catch((sessionError) => {
        if (active && sessionError.code === 'ACCOUNT_BLOCKED') setError(sessionError.message)
      })
    return () => { active = false }
  }, [navigate, returnTo])

  const requestCode = async (event) => {
    event.preventDefault()
    setError('')
    setDevOtp('')
    if (password.length < 8) {
      setError('Choose a password with at least 8 characters.')
      return
    }
    if (password !== confirmPassword) {
      setError('Your password confirmation does not match.')
      return
    }
    setIsSubmitting(true)
    try {
      const payload = await requestUserOtp({ phone, purpose: isResetting ? 'LOGIN' : 'REGISTER', fullName, email, city, country, password })
      setChallengeId(payload.challengeId)
      setDeliveryDestination(payload.destination ?? payload.phone)
      setDevOtp(payload.devOtp ?? '')
      setOtp('')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const verifyCode = async (event) => {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await verifyUserOtp({
        challengeId,
        otp,
        whatsappNumber: isRegistering
          ? (whatsappSameAsPhone ? deliveryDestination : whatsappNumber)
          : undefined,
      })
      navigate(returnTo, { replace: true })
    } catch (verificationError) {
      setError(verificationError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const login = async (event) => {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await loginUser({ identifier: email, password })
      navigate(returnTo, { replace: true })
    } catch (loginError) {
      setError(loginError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const continueWithGoogle = async (googleMode) => {
    setError('')
    setIsSubmitting(true)
    try {
      const googleAccount = await getFirebaseGoogleIdToken()
      if (googleMode === 'REGISTER') {
        setGoogleRegistration(googleAccount)
      } else {
        await completeFirebaseGoogleAuth({ idToken: googleAccount.idToken, mode: googleMode })
        await clearFirebaseGoogleSession()
        navigate(returnTo, { replace: true })
      }
    } catch (googleError) {
      await clearFirebaseGoogleSession()
      setError(googleError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const completeGoogleRegistration = async (event) => {
    event.preventDefault()
    setError('')
    if (!googleRegistration) {
      setError('Continue with Google before completing registration.')
      return
    }
    if (!city.trim() || !country || !whatsappNumber.trim()) {
      setError('Enter your city, country and WhatsApp number.')
      return
    }
    const parsedWhatsappNumber = parsePhoneNumberFromString(whatsappNumber, whatsappDialCountry)
    if (!parsedWhatsappNumber?.isValid()) {
      setError('Enter a valid WhatsApp number for the selected country code.')
      return
    }
    if (password.length < 8) {
      setError('Choose a password with at least 8 characters.')
      return
    }
    if (password !== confirmPassword) {
      setError('Your password confirmation does not match.')
      return
    }
    setIsSubmitting(true)
    try {
      await completeFirebaseGoogleAuth({
        idToken: googleRegistration.idToken,
        mode: 'REGISTER',
        city,
        country,
        whatsappNumber: parsedWhatsappNumber.number,
        password,
      })
      await clearFirebaseGoogleSession()
      navigate(returnTo, { replace: true })
    } catch (googleError) {
      setError(googleError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  const cancelGoogleRegistration = async () => {
    await clearFirebaseGoogleSession()
    setGoogleRegistration(null)
    setWhatsappNumber('')
    setPassword('')
    setConfirmPassword('')
    setError('')
  }

  const updateCountry = (nextCountry) => {
    setCountry(nextCountry)
    try {
      getCountryCallingCode(nextCountry)
      setWhatsappDialCountry(nextCountry)
    } catch {
      // Some territories do not have a calling code; keep the current selection.
    }
  }

  const updateCity = (event) => {
    const nextCity = event.target.value
    const selectedCity = findCityOption(nextCity)
    setCity(selectedCity?.name ?? nextCity)
    if (selectedCity) updateCountry(selectedCity.countryCode)
  }

  const switchPath = isRegistering || isResetting ? '/login' : '/register'
  const switchLabel = isRegistering || isResetting ? 'Back to login' : 'New here? Create an account'
  const switchHref = `${switchPath}${returnTo !== '/dashboard' ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}`
  const isIndianRegistration = country === 'IN'

  return (
    <section className="user-auth-page">
      <div className="user-auth-page__glow" aria-hidden="true" />
      <div className="user-auth-card">
        <p className="section-kicker">Brahmam Foundation</p>
        <h1>{isRegistering ? 'Create your account' : isResetting ? 'Set your password' : 'Welcome back'}</h1>
        <p className="user-auth-card__intro">
          {isRegistering
            ? googleRegistration
              ? 'Your Google account is verified. Complete your contact details and create your password.'
              : isIndianRegistration
              ? 'Create a password, then verify your Indian mobile number with a six-digit SMS OTP.'
              : 'Verify your Google account, then complete your location and WhatsApp details.'
            : isResetting ? 'Verify the Indian mobile number on your account with an SMS OTP to set a new password.'
              : 'Sign in using the mobile number or email address linked to your account, together with your password.'}
        </p>

        {!isRegistering && !isResetting ? (
          <form className="user-auth-form" onSubmit={login}>
            <label>
              Mobile number or email address
              <input autoComplete="username" inputMode="email" placeholder="+91 98765 43210 or you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} required />
            </label>
            <label>
              Password
              <span className="user-auth-form__password-row">
                <input type={showPassword ? 'text' : 'password'} autoComplete="current-password" minLength="8" maxLength="128" value={password} onChange={(event) => setPassword(event.target.value)} required />
                <button type="button" onClick={() => setShowPassword((current) => !current)}>{showPassword ? 'Hide' : 'Show'}</button>
              </span>
            </label>
            {error && <p className="user-auth-message user-auth-message--error" role="alert">{error}</p>}
            <button className="user-auth-form__submit" disabled={isSubmitting} type="submit">{isSubmitting ? 'Signing in…' : 'Log in'}</button>
            <Link className="user-auth-form__secondary" to={`/reset-password${returnTo !== '/dashboard' ? `?returnTo=${encodeURIComponent(returnTo)}` : ''}`}>Forgot or need to set a password?</Link>
            <div className="user-auth-form__divider"><span>or</span></div>
            <button className="user-auth-form__google" disabled={isSubmitting} type="button" onClick={() => continueWithGoogle('LOGIN')}>
              <GoogleMark />
              Continue with Google
            </button>
          </form>
        ) : isResetting && !challengeId ? (
          <form className="user-auth-form" onSubmit={requestCode}>
            <label>
              Indian mobile number
              <span className="user-auth-form__otp-row">
                <input type="tel" inputMode="tel" autoComplete="username" placeholder="+91 98765 43210" value={phone} onChange={(event) => setPhone(event.target.value)} required />
                <button className="user-auth-form__send" disabled={isSubmitting} type="submit">{isSubmitting ? 'Sending…' : 'Send OTP'}</button>
              </span>
              <small>The verification code will be sent as a normal SMS.</small>
            </label>
            <label>
              New password
              <span className="user-auth-form__password-row">
                <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength="8" maxLength="128" required />
                <button type="button" onClick={() => setShowPassword((current) => !current)}>{showPassword ? 'Hide' : 'Show'}</button>
              </span>
            </label>
            <label>
              Confirm new password
              <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength="8" maxLength="128" required />
            </label>
            {error && <p className="user-auth-message user-auth-message--error" role="alert">{error}</p>}
          </form>
        ) : !challengeId ? (
          <form className="user-auth-form" onSubmit={isIndianRegistration && !googleRegistration ? requestCode : completeGoogleRegistration}>
            {isIndianRegistration && !googleRegistration && (
              <>
                <label>
                  Full name
                  <input autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} minLength="2" maxLength="120" required />
                </label>
                <label>
                  Email address
                  <input type="email" inputMode="email" autoComplete="email" placeholder="you@example.com" value={email} onChange={(event) => setEmail(event.target.value)} maxLength="254" required />
                  <small>You can use this email address to log in later.</small>
                </label>
                <label>
                  Password
                  <span className="user-auth-form__password-row">
                    <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength="8" maxLength="128" required />
                    <button type="button" onClick={() => setShowPassword((current) => !current)}>{showPassword ? 'Hide' : 'Show'}</button>
                  </span>
                  <small>Use at least 8 characters.</small>
                </label>
                <label>
                  Confirm password
                  <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength="8" maxLength="128" required />
                </label>
              </>
            )}
            {googleRegistration && (
              <div className="user-auth-card__google-profile" role="status">
                <GoogleMark />
                <span>
                  <small>Verified Google account</small>
                  <strong>{googleRegistration.fullName || 'Google user'}</strong>
                  <em>{googleRegistration.email}</em>
                </span>
              </div>
            )}
            <div className={`user-auth-form__location${!isIndianRegistration && !googleRegistration ? ' user-auth-form__location--country-only' : ''}`}>
              {(isIndianRegistration || googleRegistration) && (
                <label>
                  City
                  <input autoComplete="address-level2" list="user-auth-city-options" maxLength="100" placeholder="Select or enter your city" value={city} onChange={updateCity} required />
                  <datalist id="user-auth-city-options">
                    {CITY_OPTIONS.map(({ name, countryCode }) => <option value={name} label={getCountryName(countryCode, language)} key={`${countryCode}-${name}`} />)}
                  </datalist>
                </label>
              )}
              <label>
                Country
                <select value={country} autoComplete="country" onChange={(event) => updateCountry(event.target.value)} required>
                  <option value="">Select country</option>
                  {countryOptions.map(({ code, label }) => <option value={code} key={code}>{label}</option>)}
                </select>
              </label>
            </div>
            {googleRegistration ? (
              <div className="user-auth-card__foreign-registration">
                <label>
                  WhatsApp number *
                  <span className="user-auth-form__phone-row">
                    <select aria-label="WhatsApp country code" value={whatsappDialCountry} onChange={(event) => setWhatsappDialCountry(event.target.value)}>
                      {callingCodeOptions.map(({ code, callingCode }) => (
                        <option value={code} key={code}>{getCountryFlag(code)} +{callingCode} {code}</option>
                      ))}
                    </select>
                    <input type="tel" inputMode="tel" autoComplete="tel-national" placeholder={isIndianRegistration ? '98765 43210' : 'Mobile number'} value={whatsappNumber} onChange={(event) => setWhatsappNumber(event.target.value)} maxLength="30" required />
                  </span>
                  <small>This number is required for class and Deeksha communication.</small>
                </label>
                <label>
                  Create password *
                  <span className="user-auth-form__password-row">
                    <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength="8" maxLength="128" required />
                    <button type="button" onClick={() => setShowPassword((current) => !current)}>{showPassword ? 'Hide' : 'Show'}</button>
                  </span>
                  <small>Use at least 8 characters. You can use this password with your Google email to log in.</small>
                </label>
                <label>
                  Confirm password *
                  <input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength="8" maxLength="128" required />
                </label>
                <button className="user-auth-form__submit" disabled={isSubmitting} type="submit">
                  {isSubmitting ? 'Creating account…' : 'Complete registration'}
                </button>
                <button className="user-auth-form__secondary" disabled={isSubmitting} type="button" onClick={cancelGoogleRegistration}>Use another Google account</button>
              </div>
            ) : isIndianRegistration ? (
              <>
                <label>
                  Indian mobile number
                  <span className="user-auth-form__otp-row">
                    <input type="tel" inputMode="tel" autoComplete="tel" placeholder="+91 98765 43210" value={phone} onChange={(event) => setPhone(event.target.value)} required />
                    <button className="user-auth-form__send" disabled={isSubmitting} type="submit">{isSubmitting ? 'Sending…' : 'Send OTP'}</button>
                  </span>
                  <small>The six-digit verification code will be sent as a normal SMS.</small>
                </label>
                <div className="user-auth-form__divider"><span>or register with</span></div>
                <button className="user-auth-form__google" disabled={isSubmitting} type="button" onClick={() => continueWithGoogle('REGISTER')}>
                  <GoogleMark />
                  Continue with Google
                </button>
                <p className="user-auth-form__privacy-note">Google verifies your email. You will create your account password in the next step.</p>
              </>
            ) : country ? (
              <div className="user-auth-card__foreign-registration">
                <p>Use Google to verify your name and email. You will add your contact details and create a password in the next step.</p>
                <button className="user-auth-form__google" disabled={isSubmitting} type="button" onClick={() => continueWithGoogle('REGISTER')}>
                  <GoogleMark />
                  Continue with Google
                </button>
                <p>Brahmam Foundation does not receive your Google password.</p>
              </div>
            ) : null}
            {error && <p className="user-auth-message user-auth-message--error" role="alert">{error}</p>}
          </form>
        ) : (
          <form className="user-auth-form" onSubmit={verifyCode}>
            <div className="user-auth-card__otp-notice" role="status">
              <span className="user-auth-card__otp-notice-icon" aria-hidden="true">✓</span>
              <div>
                <strong>Check your SMS</strong>
                <p>We sent a six-digit SMS verification code to {deliveryDestination}.</p>
              </div>
            </div>
            <label>
              Verification code
              <input className="user-auth-form__otp" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" value={otp} onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))} required autoFocus />
            </label>
            {isRegistering && (
              <fieldset className="user-auth-form__whatsapp">
                <legend>WhatsApp number *</legend>
                <label className="user-auth-form__same-number">
                  <input
                    type="checkbox"
                    checked={whatsappSameAsPhone}
                    onChange={(event) => setWhatsappSameAsPhone(event.target.checked)}
                  />
                  <span>My WhatsApp number is the same as my SMS-verified mobile number.</span>
                </label>
                {whatsappSameAsPhone ? (
                  <p>The verified number {deliveryDestination} will be saved as your WhatsApp number.</p>
                ) : (
                  <label>
                    Enter your WhatsApp number
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      placeholder="Include country code, for example +91 98765 43210"
                      value={whatsappNumber}
                      onChange={(event) => setWhatsappNumber(event.target.value)}
                      required
                    />
                    <small>This number is required for class and Deeksha communication.</small>
                  </label>
                )}
              </fieldset>
            )}
            {devOtp && <p className="user-auth-message user-auth-message--development">Local development code: <strong>{devOtp}</strong></p>}
            {error && <p className="user-auth-message user-auth-message--error" role="alert">{error}</p>}
            <button className="user-auth-form__submit" disabled={isSubmitting || otp.length !== 6 || (isRegistering && !whatsappSameAsPhone && !whatsappNumber.trim())} type="submit">{isSubmitting ? 'Verifying…' : 'Verify and continue'}</button>
            <button className="user-auth-form__secondary" type="button" onClick={() => { setChallengeId(''); setOtp(''); setError('') }}>Use a different mobile number</button>
          </form>
        )}

        <Link className="user-auth-card__switch" to={switchHref}>{switchLabel}</Link>
      </div>
    </section>
  )
}
