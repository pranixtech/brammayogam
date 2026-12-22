import fs from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import { config } from '../config.js'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'

const router = Router()

function toEntryPopup(row) {
  return row ? {
    id: String(row.id),
    classId: String(row.class_id),
    title: row.title,
    translations: row.translations || {},
    feeAmount: row.fee_amount === null ? null : Number(row.fee_amount),
    nonRefundable: row.non_refundable,
    image: `/uploads/${row.file_name}`,
    updatedAt: row.updated_at,
  } : null
}

const popupSelect = `
  SELECT popup.id, popup.class_id, popup.updated_at,
         upcoming.title, upcoming.translations, upcoming.fee_amount, upcoming.non_refundable, upcoming.file_name
  FROM site_entry_popup popup
  INNER JOIN upcoming_classes upcoming ON upcoming.id = popup.class_id
  WHERE popup.id = 1 AND upcoming.deleted_at IS NULL
`

router.get('/entry-popup', async (_request, response, next) => {
  try {
    const { rows } = await pool.query(popupSelect)
    response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
    return response.json({ popup: toEntryPopup(rows[0]) })
  } catch (error) {
    return next(error)
  }
})

router.post('/admin/entry-popup', authenticateAdmin, async (request, response, next) => {
  const classId = Number(request.body?.classId)
  if (!Number.isSafeInteger(classId) || classId <= 0) {
    return response.status(400).json({ message: 'Choose a valid upcoming class.' })
  }
  let oldFileName
  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1)', [20261207])
    const { rows: classRows } = await client.query('SELECT id FROM upcoming_classes WHERE id = $1 AND deleted_at IS NULL FOR SHARE', [classId])
    if (!classRows[0]) {
      await client.query('ROLLBACK')
      return response.status(404).json({ message: 'Upcoming class not found.' })
    }
    const { rows: existingRows } = await client.query('SELECT file_name FROM site_entry_popup WHERE id = 1')
    oldFileName = existingRows[0]?.file_name || ''
    await client.query(
      `INSERT INTO site_entry_popup (id, class_id, file_name, original_name, file_size, updated_at)
       VALUES (1, $1, NULL, NULL, NULL, NOW())
       ON CONFLICT (id) DO UPDATE
         SET class_id = EXCLUDED.class_id,
             file_name = NULL,
             original_name = NULL,
             file_size = NULL,
             updated_at = NOW()
       RETURNING id`,
      [classId],
    )
    const { rows } = await client.query(popupSelect)
    await client.query('COMMIT')
    if (oldFileName) {
      await fs.unlink(path.join(config.uploadDirectory, oldFileName)).catch(() => undefined)
    }
    return response.json({ popup: toEntryPopup(rows[0]) })
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => undefined)
    return next(error)
  } finally {
    client?.release()
  }
})

router.delete('/admin/entry-popup', authenticateAdmin, async (_request, response, next) => {
  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1)', [20261207])
    const { rows } = await client.query('DELETE FROM site_entry_popup WHERE id = 1 RETURNING file_name')
    if (!rows[0]) {
      await client.query('ROLLBACK')
      return response.status(404).json({ message: 'Entry popup not found.' })
    }
    await client.query('COMMIT')
    if (rows[0].file_name) {
      await fs.unlink(path.join(config.uploadDirectory, rows[0].file_name)).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
    }
    return response.status(204).end()
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => undefined)
    return next(error)
  } finally {
    client?.release()
  }
})

export { router as entryPopupRouter }
