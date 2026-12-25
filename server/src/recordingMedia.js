import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'
import { pool } from './db.js'
import { prepareRecording } from './recordingEncode.js'
import { activeRecording } from './recordingPayments.js'

export function mediaDirectory(file) {
  if (!/^[\w-]+\.(mp4|webm)$/.test(file)) throw new Error('Invalid recording filename')
  return path.join(config.uploadDirectory, '.class-recordings', file + '.media')
}

async function exists(file) {
  try {
    return (await fs.stat(file)).isFile()
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    return false
  }
}

export function hasFastStart(file) {
  return exists(path.join(mediaDirectory(file), 'faststart.mp4'))
}

export function hasHls(file) {
  return exists(path.join(mediaDirectory(file), 'hls', 'master.m3u8'))
}

let activeJob
const retryAfter = new Map()

export async function removeMedia(file) {
  const directory = mediaDirectory(file)
  retryAfter.delete(file)
  if (activeJob?.file === file) {
    const { controller, finished } = activeJob
    controller.abort()
    await finished.catch(() => {})
  }
  await fs.rm(directory, { recursive: true, force: true, maxRetries: 2 })
}

// Originals stay available throughout conversion. The manifests on disk are the
// completion markers, so a restarted server can resume interrupted work.
export async function preparePendingRecordings(signal) {
  const db = await pool.connect()
  let locked = false
  try {
    // Only one encoder per database, including during a rolling deployment.
    const lock = await db.query('SELECT pg_try_advisory_lock(7736, 1) AS acquired')
    locked = lock.rows[0].acquired
    if (!locked) return
    const { rows } = await db.query(`
      SELECT v.id, v.file_name FROM class_recordings v WHERE ${activeRecording}
      ORDER BY v.created_at DESC, v.id DESC`)
    for (const { id, file_name: file } of rows) {
      if (signal.aborted) break
      if (retryAfter.get(file) > Date.now()) continue
      try {
        if (await hasHls(file)) continue
        const directory = mediaDirectory(file)
        const input = path.join(path.dirname(directory), file)
        const disk = await fs.statfs(path.dirname(directory))
        if (disk.bavail * disk.bsize < 3 * 1024 ** 3) throw new Error('Low free space on media volume')
        // Other recordings may have expired or been manually deleted during a long encode.
        const result = await db.query(`SELECT 1 FROM class_recordings v WHERE v.id = $1 AND ${activeRecording}`, [id])
        if (!result.rowCount || signal.aborted) continue
        const controller = new AbortController()
        const stop = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(3 * 60 * 60 * 1000)])
        const finished = prepareRecording(input, directory, stop)
        activeJob = { file, controller, finished }
        await finished
        retryAfter.delete(file)
        console.log('Adaptive playback ready for recording', id)
      } catch (error) {
        if (!signal.aborted && !activeJob?.controller.signal.aborted) {
          retryAfter.set(file, Date.now() + 30 * 60 * 1000)
          console.error('Playback preparation will retry for recording', id, error.message)
        }
      } finally {
        activeJob = null
      }
    }
  } finally {
    try {
      if (locked) await db.query('SELECT pg_advisory_unlock(7736, 1)')
    } finally {
      db.release()
    }
  }
}

export function startMediaWorker() {
  const controller = new AbortController()
  let running
  function tick() {
    if (running) return
    running = preparePendingRecordings(controller.signal)
      .catch(error => console.error('Recording worker failed:', error.message))
      .finally(() => { running = null })
  }
  tick()
  const timer = setInterval(tick, 30000)
  timer.unref()
  return () => {
    clearInterval(timer)
    controller.abort()
    return running
  }
}
