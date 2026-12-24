import { useMemo } from 'react'
import { CITY_OPTIONS } from '../../data/cities'
import { getCountryName, getCountryOptions } from '../../data/countries'
import { useLanguage } from '../../i18n/useLanguage'

export function GuestFields({ form, setForm, disabled, onSignIn }) {
  const { t, language } = useLanguage()
  const options = useMemo(() => getCountryOptions(language), [language])
  function update(event) {
    const { name, value } = event.target
    setForm(current => ({ ...current, [name]: value }))
  }
  return (
    <>
      <div className="guest-contact__header">
        <strong>{t('access.guestTitle')}</strong>
        <button type="button" className="user-auth-form__secondary" disabled={disabled} onClick={onSignIn}>{t('access.signIn')}</button>
      </div>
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
        <select name="country" value={form.country} onChange={update} autoComplete="off" required disabled={disabled}>
          <option value="">{t('forms.selectCountry')}</option>
          {options.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
        </select>
      </label>
      <label className="guest-contact__phone">
        <span>{t('access.phone')}</span>
        <input type="tel" name="phone" autoComplete="off" value={form.phone} maxLength={30} onChange={update}
          placeholder="+91 98765 43210" required disabled={disabled} />
        <small>{t('access.phoneHint')}</small>
      </label>
    </>
  )
}
