import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'
import { pool } from './db.js'

async function deleteQueuedFile(file) {
  try {
    if (!/^[\w-]+\.(mp4|webm)$/.test(file)) throw new Error('Invalid recording filename')
    await fs.rm(path.join(config.uploadDirectory, '.class-recordings', file), { force: true })
    await pool.query('DELETE FROM recording_file_deletions WHERE file_name = $1', [file])
  } catch (error) {
    console.error('Recording file cleanup will retry:', error.message)
  }
}

// Remove access immediately. Persist the filename in the same statement so the
// cleanup worker can finish the deletion after a disk error or restart.
export async function deleteRecording(id) {
  const { rows: [removed] } = await pool.query(`
    WITH removed AS (
      DELETE FROM class_recordings WHERE id = $1 RETURNING file_name
    )
    INSERT INTO recording_file_deletions (file_name) SELECT file_name FROM removed
    RETURNING file_name
  `, [id])
  if (!removed) return false
  await deleteQueuedFile(removed.file_name)
  return true
}

export async function cleanupExpiredRecordings() {
  // Commit removal and the file queue together. A restart or disk error must not lose the filenames.
  await pool.query(`
    WITH removed AS (
      DELETE FROM class_recordings WHERE delete_at <= NOW() RETURNING file_name
    )
    INSERT INTO recording_file_deletions (file_name) SELECT file_name FROM removed
    ON CONFLICT DO NOTHING
  `)
  const { rows } = await pool.query('SELECT file_name FROM recording_file_deletions')
  for (const { file_name: file } of rows) await deleteQueuedFile(file)
}

export function startRecordingCleanup() {
  let running
  function tick() {
    if (running) return
    running = cleanupExpiredRecordings()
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
