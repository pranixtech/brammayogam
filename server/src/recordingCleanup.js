import { pruneRecordingUploads } from './recordingUpload.js'
import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'
import { pool } from './db.js'
import { removeMedia } from './recordingMedia.js'

async function deleteQueuedFile(file) {
  try {
    if (!/^[\w-]+\.(mp4|webm|webp)$/.test(file)) throw new Error('Invalid recording filename')
    if (!file.endsWith('.webp')) await removeMedia(file)
    await fs.rm(path.join(config.uploadDirectory, '.class-recordings', file), { force: true })
    await pool.query('DELETE FROM recording_file_deletions WHERE file_name = $1', [file])
  } catch (error) {
    console.error('Recording file cleanup will retry:', error.message)
  }
}

// Revoke access and queue both files atomically so a disk error or restart is recoverable.
async function queueRemoval(condition, params) {
  return pool.query(`
    WITH removed AS (
      DELETE FROM class_recordings WHERE ${condition} RETURNING file_name, cover_file_name
    )
    INSERT INTO recording_file_deletions (file_name)
    SELECT file_name FROM removed
    UNION ALL SELECT cover_file_name FROM removed WHERE cover_file_name IS NOT NULL
    ON CONFLICT DO NOTHING
    RETURNING file_name
  `, params)
}

export async function deleteRecording(id) {
  const { rows } = await queueRemoval('id = $1', [id])
  if (!rows.length) return false
  for (const { file_name: file } of rows) await deleteQueuedFile(file)
  return true
}

export async function cleanupExpiredRecordings() {
  await queueRemoval('delete_at <= NOW()', [])
  const { rows } = await pool.query('SELECT file_name FROM recording_file_deletions')
  for (const { file_name: file } of rows) await deleteQueuedFile(file)
}

export function startRecordingCleanup() {
  let running
  function tick() {
    if (running) return
    running = cleanupExpiredRecordings()
      .then(pruneRecordingUploads)
      .catch(error => console.error('Recording cleanup failed:', error.message))
      .finally(() => { running = null })
  }
  tick()
  const timer = setInterval(tick, 60000)
  timer.unref()
  return () => {
    clearInterval(timer)
    return running
  }
}
