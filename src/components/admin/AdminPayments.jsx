import { InvoicePreview } from '../common/InvoicePreview'
import UserId from '../common/UserId'
import DateInput from './DateInput'
import { useSearchParams } from 'react-router-dom'
import { useEffect, useMemo, useState } from 'react'
import { getCountryName } from '../../data/countries'
import { request } from '../../services/apiClient'
import { formatIndiaTime } from '../../utils/indiaTime'
import { formatPaymentAmount } from '../../utils/paymentAmount'

const initial = { source: '', activity: 'current', page: 1, search: '', program: '', status: '', method: '', currency: '', country: '',
  dateFrom: '', dateTo: '', sortBy: 'createdAt', direction: 'desc' }
const activities = { current: 'Current activities', completed: 'Completed activities', all: 'All activities' }
const sources = { classes: 'Class registrations', deeksha: 'Deeksha', recordings: 'Class Recordings' }
const labels = { NONE: 'No method', REGISTERED: 'Received', LEGACY: 'Legacy submission', CREATED: 'Order created' }
const display = value => labels[value] || value

function PaymentRow({ item, programLabel, kind }) {
  return (
    <tr>
      <td data-label={item.source ? 'Source / Date' : 'ID / Date'}><div>
        <strong>{item.source || (item.submission_id ? '#' + item.submission_id : 'Order only')}</strong>
        {formatIndiaTime(item.created_at)}
      </div></td>
      <td data-label="Name / Contact"><div>
        <strong>{item.full_name}</strong>
        <UserId code={item.registrationCode} payer={item.attendee_relation && item.attendee_relation !== 'SELF'} />
        {item.payer_name && item.payer_name !== item.full_name && <small>Paid by {item.payer_name}</small>}
        {item.email && <a href={'mailto:' + item.email}>{item.email}</a>}
        {item.phone && <a href={'tel:' + item.phone.replace(/[^\d+]/g, '')}>{item.phone}</a>}
        {item.attendee_phone && item.attendee_phone !== item.phone && <small>Attendee {item.attendee_phone}</small>}
        <small>{[item.city, getCountryName(item.country)].filter(Boolean).join(', ')}</small>
      </div></td>
      <td data-label={programLabel}><div>{item.programs.map(p => p.title).join(', ')}<small>{activities[item.activity] || 'Unassigned'}</small></div></td>
      <td data-label="Amount"><div>
        <strong>{formatPaymentAmount(item.fee_amount, item.currency)}</strong>
        {display(item.method)}
        {item.non_refundable && <small>Non-refundable</small>}
        <InvoicePreview item={item} kind={kind} />
      </div></td>
      <td data-label="Status"><div>
        <span className={'admin-payment-status admin-payment-status--' + item.status.toLowerCase()}>{display(item.status)}</span>
        {item.payment_verified_at && <small>Verified {formatIndiaTime(item.payment_verified_at)} {item.payment_verified_by}</small>}
        {item.whatsapp_confirmation_status && item.whatsapp_confirmation_status !== 'NOT_REQUESTED' &&
          <small>WhatsApp · {item.whatsapp_confirmation_status}</small>}
        {item.whatsapp_confirmation_error && <small>{item.whatsapp_confirmation_error}</small>}
      </div></td>
      <td data-label="Transaction"><div>
        {item.staff_receipt_id && <div>Staff receipt #{item.staff_receipt_id}{item.staff_reference && <small>{item.staff_reference}</small>}</div>}
        {item.razorpay_payment_id && <div>Payment · {item.razorpay_payment_id}</div>}
        {item.razorpay_order_id && <div>Order · {item.razorpay_order_id}</div>}
        {item.has_proof && <a href={`/api/admin/registrations/${item.submission_id}/payment-screenshot`} target="_blank" rel="noreferrer">View proof</a>}
        {!item.razorpay_payment_id && !item.razorpay_order_id && !item.has_proof && !item.staff_receipt_id && '—'}
      </div></td>
    </tr>
  )
}

export function AdminPayments() {
  const [params, setParams] = useSearchParams()
  const kind = Object.hasOwn(sources, params.get('kind')) ? params.get('kind') : 'classes'
  const recordings = kind === 'recordings'
  const period = params.get('activity')
  const activity = Object.hasOwn(activities, period) ? period : recordings ? 'all' : 'current'
  const [queries, setQueries] = useState({ classes: initial, deeksha: initial, recordings: { ...initial, activity: 'all' } })
  const [results, setResults] = useState({})
  const saved = queries[kind]
  const query = useMemo(() => saved.activity === activity ? saved : {
    ...initial, activity, source: saved.source, search: saved.search, dateFrom: saved.dateFrom, dateTo: saved.dateTo,
    sortBy: saved.sortBy, direction: saved.direction,
  }, [saved, activity])
  const data = results[kind]
  const loading = data?.query !== query
  const programLabel = { classes: 'Class', deeksha: 'Deeksha', recordings: 'Recording' }[kind]
  const pages = data ? Math.ceil(data.total / data.pageSize) : 0

  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const payload = await request('/api/admin/payments?' + new URLSearchParams({ kind, ...query }), { signal: controller.signal })
        if (!controller.signal.aborted) setResults(prev => ({ ...prev, [kind]: { ...payload, query } }))
      } catch (err) {
        if (!controller.signal.aborted) setResults(prev => ({ ...prev, [kind]: { ...prev[kind], error: err.message, query } }))
      }
    }, query.search ? 250 : 0)
    return () => { clearTimeout(timer); controller.abort() }
  }, [kind, query])

  function update(changes) {
    setQueries(prev => ({ ...prev, [kind]: { ...query, page: 1, ...changes } }))
  }

  return (
    <section className="admin-payments" aria-label="Payment history">
      <div className="admin-payments__tabs" role="group" aria-label="Payment type">
        {Object.entries(sources).map(([key, title]) => (
          <button type="button" key={key} aria-pressed={kind === key} onClick={() => kind !== key && setParams({ kind: key, activity: queries[key].activity })}>{title}</button>
        ))}
      </div>
      <div className="payment-activities" role="group" aria-label="Activity period">
        {Object.entries(activities).map(([key, title]) => (
          <button type="button" key={key} aria-pressed={query.activity === key}
            onClick={() => {
              if (key === activity) return
              update({ activity: key, program: '', status: '', method: '', country: '', currency: '' })
              setParams({ kind, activity: key })
            }}>
            {title}
          </button>
        ))}
      </div>
      <p className="payment-activities__hint">
        {recordings
          ? 'Includes customer orders and staff receipts. Expired or deleted recordings appear under Completed activities.'
          : kind === 'classes'
          ? 'Upcoming classes are current. Removed classes are completed. All activities also includes general enquiries.'
          : 'Payments stay current while any selected Deeksha is published. Hidden or removed programs count as completed.'}
      </p>
      <div className="admin-registration-filters admin-payments__filters">
        <label>Search payments
          <input type="search" placeholder="ID, name, phone, email or order" maxLength={120} value={query.search} onChange={e => update({ search: e.target.value })} />
        </label>
        <label>{programLabel}
          <select value={query.program} onChange={e => update({ program: e.target.value })}>
            <option value="">All {recordings ? 'recordings' : kind === 'classes' ? 'classes' : 'programs'}</option>
            {data?.programs?.map(p => <option key={p.id} value={p.id}>{p.title}{p.id !== 'general' && ' (#' + p.id + ')'}</option>)}
          </select>
        </label>
        {[
          ...(recordings ? [['source', 'Payment source', ['Staff', 'Customer']]] : []),
          ['status', 'Status', data?.statuses], ['method', 'Payment method', data?.methods],
          ['currency', 'Currency', data?.currencies], ['country', 'Country', data?.countries],
        ].map(([field, title, options]) => (
          <label key={field}>{title}
            <select value={query[field]} onChange={e => update({ [field]: e.target.value })}>
              <option value="">All</option>
              {options?.map(value => <option key={value} value={value}>{field === 'country' ? getCountryName(value) : display(value)}</option>)}
            </select>
          </label>
        ))}
        <label>From date (IST)<DateInput type="date" value={query.dateFrom} max={query.dateTo || undefined} onChange={e => update({ dateFrom: e.target.value })} /></label>
        <label>To date (IST)<DateInput type="date" value={query.dateTo} min={query.dateFrom || undefined} onChange={e => update({ dateTo: e.target.value })} /></label>
        <label>Sort by
          <select value={query.sortBy} onChange={e => update({ sortBy: e.target.value })}>
            <option value="createdAt">Date</option><option value="name">Name</option>
            <option value="program">{programLabel}</option><option value="amount">Amount</option><option value="status">Status</option>
          </select>
        </label>
        <label>Order
          <select value={query.direction} onChange={e => update({ direction: e.target.value })}>
            <option value="desc">Descending</option><option value="asc">Ascending</option>
          </select>
        </label>
        <button className="admin-registration-filters__clear" type="button" onClick={() => update({ ...initial, activity: query.activity })}>Clear filters</button>
      </div>
      {loading ? <p role="status" className="admin-empty-state">Loading payment history…</p> : data.error ? (
        <p role="alert" className="admin-message admin-message--error">{data.error} <button type="button" onClick={() => update(query)}>Retry</button></p>
      ) : (
        <>
          <p className="admin-payments__count" role="status">{data.total} records · {recordings ? 'Includes unpaid orders marked Order created' : 'Includes unpaid orders and registrations'}</p>
          {data.items.length ? (
            <div className="admin-deeksha-table-wrap">
              <table className="admin-deeksha-table" aria-label={sources[kind] + ' payment history'}>
                <thead><tr><th>{recordings ? 'Source' : 'ID'} / Date (IST)</th><th>Name / Contact</th><th>{programLabel}</th><th>Amount</th><th>Status</th><th>Transaction</th></tr></thead>
                <tbody>{data.items.map(item => <PaymentRow kind={kind} key={item.submission_id || item.razorpay_order_id} item={item} programLabel={programLabel} />)}</tbody>
              </table>
            </div>
          ) : <p className="admin-empty-state">No records match these filters.</p>}
          {pages > 1 && <nav className="admin-submissions__pagination" aria-label="Payment history pages">
            <button type="button" disabled={query.page === 1} onClick={() => update({ page: query.page - 1 })}>Previous</button>
            <span>Page {query.page} of {pages}</span>
            <button type="button" disabled={query.page >= pages} onClick={() => update({ page: query.page + 1 })}>Next</button>
          </nav>}
        </>
      )}
    </section>
  )
}
