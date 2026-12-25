// The database is authoritative. Expire stale UI at the same instant even while offline.
export function recordingSnapshot(data, now) {
  const active = item => !item.deleteAt || Date.parse(item.deleteAt) > now
  if (data.classes) {
    const classes = data.classes.map(item => ({
      ...item,
      available: item.available && (!item.expiresAt || Date.parse(item.expiresAt) > now),
      sessions: item.sessions.filter(active),
    })).filter(item => item.sessions.length)
    return { ...data, classes }
  }
  if (data.orders) {
    return { ...data, orders: data.orders.map(order => active(order) ? order : { ...order, available: false }) }
  }
  const course = data.course
  if (!course) return data
  // Older class passes may cover several videos. Retire only the ones that have ended.
  const recordings = data.recordings?.filter(active)
  const removed = data.recordings?.length ? !recordings.length : !active(course)
  const expired = !course.purchased && Date.parse(course.expiresAt) <= now
  if (!removed && !expired) return { ...data, recordings }
  return { ...data, recordings: [], unavailable: removed ? 'removed' : 'expired' }
}

export function nextRecordingDeadline(data, now) {
  let next = Infinity
  function consider(date) {
    const time = Date.parse(date)
    if (time > now) next = Math.min(next, time)
  }
  for (const item of data.classes || []) {
    consider(item.expiresAt)
    for (const session of item.sessions) consider(session.deleteAt)
  }
  for (const order of data.orders || []) consider(order.deleteAt)
  for (const video of data.recordings || []) consider(video.deleteAt)
  consider(data.course?.deleteAt)
  if (!data.course?.purchased) consider(data.course?.expiresAt)
  return next
}
