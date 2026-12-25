import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'
import { pool } from './db.js'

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
  for (const { file_name: file } of rows) {
    try {
      if (!/^[\w-]+\.(mp4|webm)$/.test(file)) throw new Error('Invalid recording filename')
      await fs.rm(path.join(config.uploadDirectory, '.class-recordings', file), { force: true })
      await pool.query('DELETE FROM recording_file_deletions WHERE file_name = $1', [file])
    } catch (error) {
      console.error('Recording file cleanup will retry:', error.message)
    }
  }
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
