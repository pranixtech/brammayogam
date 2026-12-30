import { useId, useMemo } from 'react'
import { getCountries, getCountryCallingCode } from 'libphonenumber-js/min'
import { guestDialCountry, guestPhoneFields } from '../../utils/guestCheckout'
import { CITY_OPTIONS } from '../../data/cities'
import { getCountryName, getCountryOptions } from '../../data/countries'
import { useLanguage } from '../../i18n/useLanguage'

export function GuestFields({ form, setForm, disabled, onSignIn, fixedCountry = false }) {
  const { t, language } = useLanguage()
  const options = useMemo(() => getCountryOptions(language), [language])
  const dialingOptions = useMemo(() => getCountryOptions(language, getCountries()), [language])
  const phoneId = useId()
  const dialCountry = guestDialCountry(form)
  const flag = String.fromCodePoint(...[...dialCountry].map(letter => 127397 + letter.charCodeAt(0)))

  function update(event) {
    const { name, value } = event.target
    setForm(current => ({
      ...current,
      ...(name === 'phone' ? guestPhoneFields(current, value) : { [name]: value }),
    }))
  }
  return (
    <>
      {onSignIn && <div className="guest-contact__header">
        <strong>{t('access.guestTitle')}</strong>
        <button type="button" className="user-auth-form__secondary" disabled={disabled} onClick={onSignIn}>{t('access.signIn')}</button>
      </div>}
      <label>
        <span>{t('forms.city')}</span>
        <input name="city" list="guest-cities" placeholder={t('forms.selectCity')} value={form.city} onChange={update}
          autoComplete="off" maxLength={80} required disabled={disabled} />
        <datalist id="guest-cities">
          {CITY_OPTIONS.map(({ name, countryCode }) => <option key={countryCode + name} value={name} label={getCountryName(countryCode, language)} />)}
        </datalist>
      </label>
      <label>
        <span>{t('forms.country')}</span>
        <select name="country" value={form.country} onChange={update} autoComplete="off" required disabled={disabled || fixedCountry}>
          <option value="">{t('forms.selectCountry')}</option>
          {options.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
        </select>
      </label>
      <div className="guest-contact__phone">
        <label htmlFor={phoneId}>{t('access.phone')}</label>
        <div className="guest-contact__number">
          <div className="guest-contact__dial">
            <select name="dialCountry" aria-label={t('access.dialCountry')} value={dialCountry}
              onChange={update} autoComplete="off" required disabled={disabled}>
              {dialingOptions.map(({ code, label }) => (
                <option key={code} value={code}>{label} (+{getCountryCallingCode(code)})</option>
              ))}
            </select>
            <span aria-hidden="true">{flag} +{getCountryCallingCode(dialCountry)}</span>
          </div>
          <input id={phoneId} type="tel" name="phone" autoComplete="off" value={form.phone} maxLength={30}
            aria-describedby={phoneId + '-hint'} onChange={update} required disabled={disabled}
            placeholder={dialCountry === 'IN' ? '98765 43210' : t('access.localNumber')} />
        </div>
        <small id={phoneId + '-hint'}>{t('access.phoneHint')}</small>
      </div>
    </>
  )
}
