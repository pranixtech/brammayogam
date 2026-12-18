import path from 'node:path'
import { fileURLToPath } from 'node:url'

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function numberFromEnvironment(name, fallback) {
  const value = Number(process.env[name] ?? fallback)
  if (!Number.isFinite(value)) throw new Error(`${name} must be a number`)
  return value
}

export const config = {
  port: numberFromEnvironment('PORT', 4000),
  databaseUrl: process.env.DATABASE_URL ?? 'postgres://brahmam:brahmam@localhost:5432/brahmam',
  adminUsername: process.env.ADMIN_USERNAME ?? 'admin',
  adminPassword: process.env.ADMIN_PASSWORD ?? 'change-this-password',
  credentialSyncSecret: process.env.CREDENTIAL_SYNC_SECRET ?? '',
  jwtSecret: process.env.JWT_SECRET ?? 'change-this-jwt-secret-before-production',
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  uploadDirectory: process.env.UPLOAD_DIR ?? path.join(serverRoot, 'uploads'),
  registrationPaymentDirectory: process.env.REGISTRATION_PAYMENT_DIR
    ?? path.join(process.env.UPLOAD_DIR ?? path.join(serverRoot, 'uploads'), 'registration-payments'),
  maxUploadBytes: numberFromEnvironment('MAX_UPLOAD_BYTES', 10 * 1024 * 1024),
  maxActivityUploadBytes: numberFromEnvironment('MAX_ACTIVITY_UPLOAD_BYTES', 100 * 1024 * 1024),
  blackSmsApiKey: process.env.BLACKSMS_API_KEY ?? '',
  blackSmsSenderId: process.env.BLACKSMS_SENDER_ID ?? '',
  blackSmsSmsRoute: numberFromEnvironment('BLACKSMS_SMS_ROUTE', 1),
  firebaseProjectId: process.env.FIREBASE_PROJECT_ID ?? '',
  twilioAccountSid: process.env.TWILIO_ACCOUNT_SID ?? '',
  twilioAuthToken: process.env.TWILIO_AUTH_TOKEN ?? '',
  twilioWhatsAppFrom: process.env.TWILIO_WHATSAPP_FROM ?? '',
  twilioWhatsAppContentSid: process.env.TWILIO_WHATSAPP_CONTENT_SID ?? '',
  twilioWhatsAppOtpVariable: process.env.TWILIO_WHATSAPP_OTP_VARIABLE ?? '1',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID ?? '',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET ?? '',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET ?? '',
  whatsappCloudAccessToken: process.env.WHATSAPP_CLOUD_ACCESS_TOKEN ?? '',
  whatsappCloudPhoneNumberId: process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID ?? '',
  whatsappCloudApiVersion: process.env.WHATSAPP_CLOUD_API_VERSION ?? 'v27.0',
  whatsappWebhookVerifyToken: process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ?? '',
  whatsappAppSecret: process.env.WHATSAPP_APP_SECRET ?? '',
  whatsappPaymentTemplateName: process.env.WHATSAPP_PAYMENT_TEMPLATE_NAME ?? 'brahmam_payment_confirmation',
  whatsappPaymentTemplateLanguage: process.env.WHATSAPP_PAYMENT_TEMPLATE_LANGUAGE ?? 'en',
  whatsappWelcomeTemplateName: process.env.WHATSAPP_WELCOME_TEMPLATE_NAME ?? 'welcome_note',
  whatsappWelcomeTemplateLanguage: process.env.WHATSAPP_WELCOME_TEMPLATE_LANGUAGE ?? 'en',
  whatsappAppointmentRecipient: process.env.WHATSAPP_APPOINTMENT_RECIPIENT ?? '919514313331',
  whatsappAppointmentTemplateName: process.env.WHATSAPP_APPOINTMENT_TEMPLATE_NAME ?? 'brahmam_appointment_request',
  whatsappAppointmentTemplateLanguage: process.env.WHATSAPP_APPOINTMENT_TEMPLATE_LANGUAGE ?? 'en',
}

export function assertProductionConfiguration() {
  if (process.env.NODE_ENV !== 'production') return

  const unsafeValues = ['change-this-password', 'change-this-jwt-secret-before-production']
  if (unsafeValues.includes(config.adminPassword) || unsafeValues.includes(config.jwtSecret)) {
    throw new Error('ADMIN_PASSWORD and JWT_SECRET must be changed in production')
  }
  if (config.credentialSyncSecret.length < 32) {
    throw new Error('CREDENTIAL_SYNC_SECRET must contain at least 32 characters in production')
  }
}
