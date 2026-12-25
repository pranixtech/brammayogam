import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import fs from 'node:fs/promises'
import { setPriority } from 'node:os'
import path from 'node:path'

// Heights and peak video rates in kbps, ordered for a low-bandwidth startup.
const profiles = [[360, 360], [480, 600], [720, 1050], [1080, 1900]]

function run(command, args, cwd, signal) {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(command, ['-v', 'error', ...args], {
      cwd, signal, killSignal: 'SIGKILL', timeout: command === 'ffprobe' ? 15000 : 3 * 60 * 60 * 1000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (child.pid) {
      try { setPriority(child.pid, 10) } catch { /* Some platforms restrict process priorities. */ }
    }
    let output = ''
    let error = ''
    // Leave room for the database and the original uploads, even on very long sessions.
    let failure
    const stop = reason => {
      failure = reason
      child.kill('SIGKILL')
    }
    const diskCheck = setInterval(async () => {
      try {
        const { bavail, bsize } = await fs.statfs(cwd)
        if (bavail * bsize < 1024 ** 3) stop(new Error('Low disk space while preparing a recording'))
      } catch (err) { stop(err) }
    }, 10000)
    child.stdout.on('data', chunk => {
      output += chunk
      if (output.length > 1024 * 1024) stop(new Error('Recording metadata is too large'))
    })
    child.stderr.on('data', chunk => { error = (error + chunk).slice(-512) })
    child.on('error', err => { failure = err })
    child.on('close', code => {
      clearInterval(diskCheck)
      if (failure) reject(failure)
      else if (code === 0) resolve(output)
      else reject(new Error(`${command} failed (${code}): ${error.trim()}`))
    })
  })
}

function hlsOptions(streams) {
  const video = streams.find(s => s.codec_type === 'video' && !s.disposition?.attached_pic)
  const audio = streams.some(s => s.codec_type === 'audio')
  if (!video?.width || !video.height) throw new Error('Recording has no video track')
  const rotation = video.side_data_list?.find(s => s.rotation)?.rotation ?? video.tags?.rotate ?? 0
  const portrait = Math.abs(rotation) % 180 === 90
  const height = portrait ? video.width : video.height
  const width = portrait ? video.height : video.width
  const maxHeight = Math.floor(Math.min(height, 1920 * height / width) / 2) * 2
  if (maxHeight < 2) throw new Error('Invalid input dimensions')
  const levels = profiles.filter(([h]) => h <= maxHeight)
  if (!levels.length) levels.push([maxHeight, profiles[0][1]])

  // Decode once. Match the frame rate and closed GOPs across every rendition
  // so clients can switch at segment boundaries without skipping frames.
  const [n, d] = video.avg_frame_rate.split('/').map(Number)
  const fps = Math.min(30, Math.max(1, Math.round(n / d) || 30))
  const args = []
  const variants = []
  for (const [i, [h, rate]] of levels.entries()) {
    args.push('-map', '0:V:0')
    if (audio) args.push('-map', '0:a:0')
    args.push(`-filter:v:${i}`, `fps=${fps},scale=-2:${h}:flags=bilinear`,
      `-b:v:${i}`, rate + 'k', `-maxrate:v:${i}`, rate + 'k', `-bufsize:v:${i}`, rate * 2 + 'k')
    variants.push(`v:${i},${audio ? 'a:' + i + ',' : ''}name:${h}p`)
  }
  if (audio) args.push('-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-ar', '48000')
  return [
    ...args, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-threads', '1', '-preset', 'veryfast', '-crf', '23',
    '-flags:v', '+cgop', '-g', String(fps * 4), '-sc_threshold', '0',
    '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments',
    '-hls_segment_filename', '%v-%05d.ts', '-master_pl_name', 'master.m3u8',
    '-var_stream_map', variants.join(' '), '%v.m3u8',
  ]
}

export async function prepareRecording(inputPath, mediaDir, signal) {
  signal?.throwIfAborted()
  const mp4 = path.extname(inputPath).toLowerCase() === '.mp4'
  const input = ['-protocol_whitelist', 'file', '-f', mp4 ? 'mov' : 'matroska', '-i', path.resolve(inputPath)]
  const ffmpeg = ['-nostdin', '-threads', '1', '-filter_threads', '1', ...input, '-map_metadata', '-1', '-map_chapters', '-1']
  const fast = path.join(mediaDir, 'faststart.mp4')
  const hls = path.join(mediaDir, 'hls')
  const temp = path.join(mediaDir, 'encoding')
  await fs.mkdir(mediaDir, { recursive: true, mode: 0o700 })
  await fs.rm(temp, { recursive: true, force: true })
  const needHls = !existsSync(path.join(hls, 'master.m3u8'))
  const needFast = mp4 && !existsSync(fast)
  if (!needHls && !needFast) return

  await fs.mkdir(temp, { mode: 0o700 })
  try {
    if (needFast) {
      await run('ffmpeg', [...ffmpeg, '-map', '0:V:0', '-map', '0:a:0?', '-c', 'copy',
        '-movflags', '+faststart', 'faststart.mp4'], temp, signal)
      signal?.throwIfAborted()
      await fs.rename(path.join(temp, 'faststart.mp4'), fast)
    }
    if (needHls) {
      const { streams } = JSON.parse(await run('ffprobe', [...input, '-show_streams', '-of', 'json'], temp, signal))
      await run('ffmpeg', [...ffmpeg, ...hlsOptions(streams)], temp, signal)
      signal?.throwIfAborted()
      await fs.access(path.join(temp, 'master.m3u8'))
      await fs.rename(temp, hls)
    }
  } finally {
    await fs.rm(temp, { recursive: true, force: true })
  }
}
