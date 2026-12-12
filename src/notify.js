import { failureText, routeLabel } from './policy.js'

export function switchText(info, relation = 'address') {
  const from = routeLabel(info.from)
  const to = routeLabel(info.to)
  const where = relation === 'own' ? 'in this conversation' : `in session ${info.sessionId}`
  if (info.refusal) {
    return `Model fallback: ${from} refused to answer or its filter blocked the reply, ${where}. `
      + `The refused reply was hidden, and ${to} is answering instead.`
  }
  return `Model fallback: ${from} failed (${failureText(info.failure)}) ${where}. `
    + `The work continues on ${to}.`
}

export async function sendNotice(ctx, logger, info, notify) {
  const via = typeof notify?.via === 'string' ? notify.via.trim() : ''
  if (via === '') return
  let service
  try {
    service = ctx.get(via)
  } catch {
    service = undefined
  }
  if (typeof service?.send !== 'function') {
    logger.warn('notify: no running service %s with a send method', via)
    return
  }
  const to = typeof notify.to === 'string' ? notify.to.trim() : notify.to == null ? '' : String(notify.to)
  const from = { label: 'dsh-fallback-models', sessionId: info.sessionId }
  try {
    let request
    if (to !== '') {
      request = { to, text: switchText(info), files: [], from }
    } else {
      if (typeof service.topics !== 'function') {
        logger.warn('notify: service %s cannot say where a conversation lives (no topics method); set notify.to', via)
        return
      }
      const topics = await service.topics()
      const topic = Array.isArray(topics) && topics.find(entry =>
        entry?.threadId != null && entry.sessionId != null && String(entry.sessionId) === info.sessionId)
      if (!topic) {
        logger.info('notify: session %s has no place in %s; no message sent', info.sessionId, via)
        return
      }
      request = {
        to: String(topic.threadId),
        ...topic.chatId == null ? {} : { chat: topic.chatId },
        text: switchText(info, 'own'),
        files: [],
        from,
      }
    }
    await service.send(request)
  } catch (error) {
    logger.warn('notify through %s failed: %s', via, error instanceof Error ? error.message : String(error))
  }
}
