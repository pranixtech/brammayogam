import { request } from './apiClient'

async function sendChunk(url, body) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request(url, { method: 'PUT', body, headers: { 'Content-Type': 'application/octet-stream' } })
    } catch (err) {
      if (attempt >= 2 || (err.status < 500 && ![408, 409, 429].includes(err.status))) throw err
      await new Promise(resolve => setTimeout(resolve, 1000 * (attempt + 1)))
    }
  }
}

export async function uploadRecording(path, body, progress) {
  const video = body.get('video')
  const type = /\.mp4$/i.test(video.name) ? 'video/mp4' : /\.webm$/i.test(video.name) ? 'video/webm' : video.type
  if (!['video/mp4', 'video/webm'].includes(type) || !video.size || video.size > 2 * 1024 ** 3) {
    throw new Error('Choose a non-empty MP4 or WebM video up to 2 GB.')
  }
  const { token, chunkSize } = await request(path + '/uploads', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type, size: video.size }),
  })
  for (let offset = 0; offset < video.size; offset += chunkSize) {
    const end = Math.min(video.size, offset + chunkSize)
    await sendChunk(path + '/uploads/' + token + '/' + offset, video.slice(offset, end))
    progress(Math.floor(end / video.size * 100))
  }
  body.delete('video')
  body.set('uploadToken', token)
  return request(path, { method: 'POST', body })
}
