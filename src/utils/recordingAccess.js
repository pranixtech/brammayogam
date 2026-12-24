function needsActiveCode(course) {
  return !course.purchased && !(course.returningBuyer && course.priceInr > 0)
}

// The database is authoritative. Expire stale UI at the same instant even while offline.
export function recordingSnapshot(data, now) {
  if (data.classes) {
    const classes = data.classes.filter(item => !item.deleteAt || Date.parse(item.deleteAt) > now)
      .map(item => {
        if (!item.expiresAt || Date.parse(item.expiresAt) > now) return item
        return {
          ...item, available: false, authorized: false,
          sessions: item.sessions.map(session => ({ ...session, unlocked: false })),
        }
      })
    return { ...data, classes }
  }
  const course = data.course
  if (!course) return data
  const removed = course.deleteAt && Date.parse(course.deleteAt) <= now
  const expired = needsActiveCode(course) && Date.parse(course.expiresAt) <= now
  if (!removed && !expired) return data
  return { ...data, recordings: [], unavailable: removed ? 'removed' : 'expired' }
}

export function nextRecordingDeadline(data, now) {
  let next = Infinity
  for (const course of data.classes || (data.course ? [data.course] : [])) {
    for (const date of [course.deleteAt, course.expiresAt]) {
      const time = Date.parse(date)
      if (time > now) next = Math.min(next, time)
    }
  }
  return next
}
