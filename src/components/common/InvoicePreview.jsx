import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { formatPaymentAmount } from '../../utils/paymentAmount'
import { formatIndiaDate } from '../../utils/indiaTime'
import { request } from '../../services/apiClient'
import '../../styles/invoices.css'

const services = {
  personal: ['Personal class', 'தனிப்பட்ட வகுப்பு', 'PC'],
  classes: ['Online class', 'ஆன்லைன் வகுப்பு', 'CL'],
  deeksha: ['Deeksha', 'தீட்சை', 'DK'],
  recordings: ['Class recording', 'வகுப்புப் பதிவு', 'REC'],
}

function Document({ item, kind, tamil, close }) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])
  const paid = item.status === 'VERIFIED'
  const name = item.payer_name || item.full_name
  const total = formatPaymentAmount(item.fee_amount, item.currency)
  const code = item.invoice_id || 'BF-' + services[kind][2] + '-' + (item.submission_id || item.razorpay_order_id)
  return createPortal(
    <dialog ref={dialog} className="bf-invoice" aria-labelledby="invoice-heading" onCancel={close}>
      <header>
        <strong>Brahmam Foundation</strong>
        <button onClick={close} aria-label={tamil ? 'மூடு' : 'Close invoice'}>×</button>
      </header>
      <article>
        <div className="bf-invoice__row">
          <h2 id="invoice-heading">{tamil ? 'விலைப்பட்டியல்' : 'Invoice'}</h2>
          <b className={paid ? 'paid' : ''}>{paid ? (tamil ? 'செலுத்தப்பட்டது' : 'Paid') : (tamil ? 'உறுதி செய்யப்படவில்லை' : 'Awaiting confirmation')}</b>
        </div>
        <p>{item.invoice_id && 'Razorpay · '}{code}</p>
        <p>{tamil ? 'தேதி' : 'Date'} · {formatIndiaDate(item.created_at)}</p>
        <section>
          <small>{tamil ? 'பெறுநர்' : 'Billed to'}</small>
          <h3>{name}</h3>
          <dl className="bf-invoice__contact">
            <dt>{tamil ? 'பயனர் எண்' : 'User ID'}</dt>
            <dd>{item.registrationCode || (tamil ? 'விருந்தினர்' : 'Guest')}</dd>
            <dt>{tamil ? 'தொலைபேசி' : 'Phone'}</dt>
            <dd>{item.billing_phone || '—'}</dd>
            <dt>{tamil ? 'மின்னஞ்சல்' : 'Email'}</dt>
            <dd>{item.billing_email || '—'}</dd>
          </dl>
          {name !== item.full_name && <p>{tamil ? 'மாணவர்' : 'Attendee'} · {item.full_name}</p>}
        </section>
        <section>
          <small>{services[kind][tamil ? 1 : 0]}</small>
          {item.programs.map((program, index) => <p key={index}>{program.title}</p>)}
        </section>
        <div className="bf-invoice__row total"><strong>{tamil ? 'மொத்தம்' : 'Total'}</strong><strong>{total}</strong></div>
        {paid && <p>{tamil ? 'செலுத்த வேண்டிய தொகை' : 'Balance due'} · {formatPaymentAmount(0, item.currency)}</p>}
        <section>
          <p>{item.method.replaceAll('_', ' ')} {paid && item.payment_verified_at && ' · ' + formatIndiaDate(item.payment_verified_at)}</p>
          {item.razorpay_payment_id && <p>Payment · {item.razorpay_payment_id}</p>}
          {item.razorpay_order_id && <p>Order · {item.razorpay_order_id}</p>}
          {item.staff_receipt_id && <p>{tamil ? 'ரசீது' : 'Receipt'} #{item.staff_receipt_id}</p>}
        </section>
      </article>
      <footer>
        <button onClick={close}>{tamil ? 'மூடு' : 'Close'}</button>
        <button onClick={() => window.print()}>{tamil ? 'அச்சிடு / PDF' : 'Print / Save PDF'}</button>
      </footer>
    </dialog>, document.body,
  )
}

export function InvoicePreview({ item, kind, tamil = false }) {
  const [open, setOpen] = useState(false)
  if (!(item.fee_amount > 0) || !(item.status === 'VERIFIED' || (item.status === 'CREATED' && item.invoice_id))) return null
  return <>
    <button type="button" className="bf-preview" onClick={() => setOpen(true)}>{tamil ? 'விலைப்பட்டியலைப் பார்க்க' : 'Preview invoice'}</button>
    {open && <Document item={item} kind={kind} tamil={tamil} close={() => setOpen(false)} />}
  </>
}

export function AccountInvoices({ tamil }) {
  const [items, setItems] = useState(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    request('/api/account/invoices', { signal: controller.signal, cache: 'no-store' })
      .then(setItems).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [])
  return <section className="user-dashboard__section">
    <div className="user-dashboard__section-heading"><h2>{tamil ? 'விலைப்பட்டியல்கள்' : 'Your invoices'}</h2></div>
    {failed ? <p role="alert">{tamil ? 'விலைப்பட்டியல்களைப் பெற முடியவில்லை.' : 'Unable to load invoices.'}</p>
      : !items ? <p>…</p> : !items.length && <p>{tamil ? 'விலைப்பட்டியல் இல்லை.' : 'No invoices yet.'}</p>}
    {items?.map(item => (
      <div className="bf-invoice-summary" key={item.kind + '-' + (item.submission_id || item.razorpay_order_id)}>
        <div>
          <strong>{item.programs.map(p => p.title).join(', ')}</strong>
          <div>{formatIndiaDate(item.created_at)} · {formatPaymentAmount(item.fee_amount, item.currency)} · {item.status === 'VERIFIED' ? (tamil ? 'செலுத்தப்பட்டது' : 'Paid') : (tamil ? 'நிலுவை' : 'Pending')}</div>
        </div>
        <InvoicePreview kind={item.kind} item={item} tamil={tamil} />
      </div>
    ))}
  </section>
}
