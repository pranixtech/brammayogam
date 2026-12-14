import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import { sendAppointmentWhatsApp } from '../appointmentWhatsApp.js'

const router = Router()
const limiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many appointment requests. Please try again later.' },
})

function requiredText(value, maxLength) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text && text.length <= maxLength ? text : null
}

export function appointmentFields(body) {
  const name = requiredText(body?.name, 120)
  const phone = requiredText(body?.phone, 24)
  const purpose = requiredText(body?.purpose, 160)
  const description = requiredText(body?.description, 600)
  if (!name || !phone || !purpose || !description) return null
  const phoneDigits = phone.replace(/\D/g, '')
  if (!/^\+?[\d\s().-]+$/.test(phone) || phoneDigits.length < 10 || phoneDigits.length > 15) return null
  return { name, phone, purpose, description }
}

router.post('/appointments', limiter, async (request, response) => {
  const details = appointmentFields(request.body)
  if (!details) return response.status(400).json({ code: 'INVALID_APPOINTMENT', message: 'Enter valid appointment details.' })

  response.set('Cache-Control', 'no-store')
  try {
    const messageId = await sendAppointmentWhatsApp(details)
    return response.status(202).json({ messageId })
  } catch (error) {
    console.error('Appointment WhatsApp send failed:', error.message)
    return response.status(error.statusCode || 502).json({
      code: error.code || 'META_SEND_FAILED',
      message: 'Your appointment request could not be sent. Please try again later.',
    })
  }
})

export { router as appointmentsRouter }
