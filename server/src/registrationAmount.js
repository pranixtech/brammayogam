// Pure calculation shared by the registration forms and order creation.
// Razorpay uses currency subunits. Three-decimal orders must end in a zero.
export function registrationAmount(inrPaise, quote) {
  if (!Number.isFinite(quote?.rate) || quote.rate <= 0 || !Number.isSafeInteger(inrPaise) || inrPaise <= 0) return null
  const digits = quote.digits
  const scale = 10 ** Math.min(2, digits)
  // Treat the published rate as a decimal. Binary multiplication can turn
  // ₹450 × 0.0113 into 508.499999… cents instead of exactly 508.5.
  const [mantissa, exponent] = quote.rate.toExponential().split('e')
  const coefficient = mantissa.replace('.', '')
  const shift = Number(exponent) - (coefficient.length - 1)
  const numerator = BigInt(inrPaise * scale) * BigInt(coefficient) * 10n ** BigInt(Math.max(0, shift))
  const denominator = 100n * 10n ** BigInt(Math.max(0, -shift))
  const rounded = Number((numerator + denominator / 2n) / denominator)
  const amount = digits === 3 ? rounded * 10 : rounded
  const feeAmount = rounded / scale
  // Keep unsupported or out-of-range amounts display-only. The original INR
  // price always remains available, including for very small fees.
  const payable = quote.supported && Number.isSafeInteger(amount) &&
    amount >= 100 && amount <= 2147483647 && feeAmount < 100000000
  return { amount, feeAmount, currency: quote.currency, payable }
}
