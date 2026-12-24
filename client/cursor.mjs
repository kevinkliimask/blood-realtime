const max = 18446744073709551615n
const format = /^([1-9][0-9]{0,19}):(0|[1-9][0-9]{0,19})$/

/**
 * Check one ordered event against the last applied cursor, initially null.
 * Skip a null result (duplicate update). Commit the returned cursor only
 * after applying the payload. On failure request a fresh snapshot.
 */
export function nextCursor(current, event, id) {
  const match = typeof id === 'string' && format.exec(id)
  if (!match) throw new RangeError('Invalid event ID')
  const stream = match[1]
  const revision = BigInt(match[2])
  if (BigInt(stream) > max || revision > max) throw new RangeError('Event ID exceeds u64')

  if (event === 'snapshot') {
    if (current?.stream === stream && revision < current.revision) {
      throw new RangeError('Snapshot precedes the applied revision')
    }
  } else if (event === 'update') {
    if (current?.stream !== stream || revision === 0n) {
      throw new RangeError('Update needs a matching snapshot')
    }
    if (revision <= current.revision) return null
    if (revision !== current.revision + 1n) throw new RangeError('Missing update')
  } else {
    throw new TypeError('Expected snapshot or update')
  }
  return { id, stream, revision }
}
