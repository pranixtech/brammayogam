let razorpayScriptPromise

export function loadRazorpayCheckout() {
  if (window.Razorpay) return Promise.resolve()
  if (razorpayScriptPromise) return razorpayScriptPromise
  razorpayScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-razorpay-checkout]')
    if (existing) {
      existing.addEventListener('load', resolve, { once: true })
      existing.addEventListener('error', () => reject(new Error('Unable to load Razorpay Checkout. Check your connection and try again.')), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.dataset.razorpayCheckout = 'true'
    script.addEventListener('load', resolve, { once: true })
    script.addEventListener('error', () => {
      script.remove()
      razorpayScriptPromise = undefined
      reject(new Error('Unable to load Razorpay Checkout. Check your connection and try again.'))
    }, { once: true })
    document.head.append(script)
  })
  return razorpayScriptPromise
}

export function openRazorpayCheckout(order, description, cancellation = 'Payment was cancelled. Your registration has not been submitted.') {
  return new Promise((resolve, reject) => {
    let completed = false
    let lastFailure = ''
    const checkout = new window.Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: order.organizationName,
      description,
      order_id: order.orderId,
      prefill: order.prefill,
      theme: { color: '#dd9934' },
      handler: (payment) => {
        completed = true
        resolve(payment)
      },
      modal: {
        ondismiss: () => {
          if (!completed) reject(new Error(lastFailure || cancellation))
        },
      },
    })
    checkout.on('payment.failed', (event) => {
      lastFailure = event?.error?.description || 'Razorpay could not complete the payment. You can try another card in Checkout.'
    })
    checkout.open()
  })
}
