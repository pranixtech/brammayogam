import { startClassLinkWorker } from './classLinkWhatsApp.js'
import { startRecordingCleanup } from './recordingCleanup.js'
import { startMediaWorker } from './recordingMedia.js'
import http from 'node:http'
import { assertProductionConfiguration, config } from './config.js'
import { createApp } from './app.js'
import { initializeDatabase, pool } from './db.js'
import { initializeRealtime } from './realtime.js'
import { retryPendingPaymentWhatsAppConfirmations } from './paymentWhatsApp.js'
import { normalizePublishedFeedbackAudio } from './routes/submissions.js'
import { retryPendingWelcomeWhatsAppMessages } from './welcomeWhatsApp.js'

async function start() {
  assertProductionConfiguration()
  await initializeDatabase()
  const app = await createApp()
  const server = http.createServer(app)
  initializeRealtime(server)
  const stopClassLinks = startClassLinkWorker()
  const stopRecordingCleanup = startRecordingCleanup()
  const stopMediaWorker = startMediaWorker()
  server.listen(config.port, () => {
    console.log(`Brahmam Foundation API listening on port ${config.port}`)
    void retryPendingPaymentWhatsAppConfirmations().catch((error) => {
      console.error('Unable to retry pending payment WhatsApp confirmations:', error.message)
    })
    void retryPendingWelcomeWhatsAppMessages().catch((error) => {
      console.error('Unable to retry pending welcome WhatsApp messages:', error.message)
    })
    void normalizePublishedFeedbackAudio().catch((error) => {
      console.error('Unable to normalize published feedback audio:', error.message)
    })
  })

  const shutdown = (signal) => {
    console.log(`${signal} received. Shutting down.`)
    const mediaStopped = stopMediaWorker()
    server.close(async () => {
      await mediaStopped
      await stopClassLinks()
      await stopRecordingCleanup()
      await pool.end()
      process.exit(0)
    })
  }

  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

start().catch((error) => {
  console.error('Unable to start API', error)
  process.exit(1)
})
