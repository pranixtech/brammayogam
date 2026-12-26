import { randomUUID } from 'node:crypto'
import { raw } from 'express'
import fs from 'node:fs/promises'
import path from 'node:path'
import { config } from './config.js'

const maxSize = 2 * 1024 ** 3
const chunkSize = 8 * 1024 ** 2
const pending = () => path.join(config.uploadDirectory, '.class-recordings', '.pending')
const writing = new Set()

function identify(classId, token) {
  const match = typeof token === 'string' && /^([a-f0-9-]{36})-([1-9]\d{0,9})\.(mp4|webm)$/.exec(token)
  if (!match || Number(match[2]) > maxSize) throw Object.assign(new Error('Invalid recording upload.'), { statusCode: 400 })
  return { target: path.join(pending(), classId + '-' + token), size: Number(match[2]), extension: match[3] }
}

export function registerRecordingUploads(router, classPath) {
  const uploads = classPath + '/uploads'
  router.post(uploads, async (req, res) => {
    const { size, type } = req.body ?? {}
    if (!Number.isInteger(size) || size < 1 || size > maxSize || !['video/mp4', 'video/webm'].includes(type)) {
      return res.status(400).json({ message: 'Choose an MP4 or WebM video up to 2 GB.' })
    }
    const token = randomUUID() + '-' + size + '.' + type.slice(6)
    const { target } = identify(req.params.classId, token)
    await fs.mkdir(pending(), { recursive: true, mode: 0o700 })
    await fs.writeFile(target, '', { flag: 'wx', mode: 0o600 })
    res.status(201).json({ token, chunkSize })
  })

  router.put(uploads + '/:token/:offset', raw({ limit: chunkSize, inflate: false }), async (req, res) => {
    const { target, size } = identify(req.params.classId, req.params.token)
    const offset = Number(req.params.offset)
    if (!Buffer.isBuffer(req.body) || !Number.isInteger(offset) || offset < 0 || offset >= size ||
        offset % chunkSize || req.body.length !== Math.min(chunkSize, size - offset)) {
      return res.status(400).json({ message: 'Invalid recording chunk.' })
    }
    if (writing.has(target)) return res.sendStatus(409)
    writing.add(target)
    try {
      const current = (await fs.stat(target)).size
      // A successful write may have lost its HTTP response. Never append it twice.
      if (current === offset) await fs.appendFile(target, req.body)
      else if (current !== offset + req.body.length) return res.sendStatus(409)
      res.sendStatus(204)
    } catch (err) {
      if (err.code === 'ENOENT') return res.status(404).json({ message: 'Upload expired. Please start again.' })
      throw err
    } finally {
      writing.delete(target)
    }
  })
}

export async function takeRecording(classId, token) {
  const { target, size, extension } = identify(classId, token)
  const filename = randomUUID() + '.' + extension
  const destination = path.join(config.uploadDirectory, '.class-recordings', filename)
  try {
    if (writing.has(target) || (await fs.stat(target)).size !== size) return null
    await fs.rename(target, destination)
    return { filename, path: destination, mimetype: 'video/' + extension }
  } catch (err) {
    if (err.code === 'ENOENT') return null
    throw err
  }
}

export async function pruneRecordingUploads() {
  const entries = await fs.readdir(pending()).catch(err => {
    if (err.code !== 'ENOENT') throw err
    return []
  })
  for (const name of entries) {
    const target = path.join(pending(), name)
    const stat = await fs.stat(target).catch(err => { if (err.code !== 'ENOENT') throw err })
    if (stat && Date.now() - stat.mtimeMs > 6 * 3600000 && !writing.has(target)) await fs.rm(target, { force: true })
  }
}
