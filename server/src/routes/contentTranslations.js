import { Router } from 'express'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { cleanTranslations, legacyValue } from '../localizedContent.js'

const router = Router()
// SQL identifiers come exclusively from this fixed map.
const titleFields = { title: { required: true, maxLength: 160 } }
const resources = {
  activities: { table: 'upcoming_activities', columns: { title: 'title', description: 'description' }, fields: { ...titleFields, description: { maxLength: 500 } } },
  photos: { table: 'photos', columns: { alt: 'alt_text' }, fields: { alt: { maxLength: 240 } } },
  videos: { table: 'youtube_videos', columns: { title: 'title' }, fields: titleFields },
  'home-videos': { table: 'homepage_youtube_videos', columns: { title: 'title' }, fields: titleFields },
  'guru-interviews': { table: 'guru_interview_videos', columns: { title: 'title' }, fields: titleFields },
}

router.put('/admin/content-translations/:resource/:id', authenticateAdmin, async (request, response, next) => {
  const resource = Object.hasOwn(resources, request.params.resource) ? resources[request.params.resource] : null
  const id = String(request.params.id)
  if (!resource || !/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) return response.status(400).json({ message: 'Choose a valid content entry.' })
  const translations = cleanTranslations(request.body?.translations, resource.fields)
  if (!translations) return response.status(400).json({ message: 'Enter both English and Tamil versions for each populated field, within the character limits.' })
  const keys = Object.keys(resource.columns)
  const assignments = keys.map((key, index) => `${resource.columns[key]} = $${index + 2}`)
  try {
    const result = await pool.query(
      `UPDATE ${resource.table} SET translations = $1::jsonb, ${assignments.join(', ')} WHERE id = $${keys.length + 2} RETURNING id`,
      [JSON.stringify(translations), ...keys.map((key) => legacyValue(translations, key)), id],
    )
    if (!result.rows[0]) return response.status(404).json({ message: 'Content entry not found.' })
    return response.json({ translations })
  } catch (error) { return next(error) }
})

export { router as contentTranslationsRouter }
