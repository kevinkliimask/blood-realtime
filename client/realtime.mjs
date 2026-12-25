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

function apply(handler, ...args) {
  const result = handler(...args)
  if (typeof result?.then === 'function') {
    // Report the contract violation now, even if the promise later rejects.
    Promise.resolve(result).catch(() => {})
    throw new TypeError('Apply events synchronously')
  }
}

// A failed application keeps the previous cursor for display and stale snapshot
// checks. Only a snapshot can make that view resumable again.
function ordered({ onSnapshot, onUpdate, validateUpdate, signals = {} }, previous = null) {
  if (typeof onSnapshot !== 'function' || typeof onUpdate !== 'function') {
    throw new TypeError('Expected onSnapshot and onUpdate handlers')
  }
  for (const [name, handler] of Object.entries(signals)) {
    if (['snapshot', 'update', 'open', 'error'].includes(name) || typeof handler !== 'function') {
      throw new TypeError('Invalid signal handler: ' + name)
    }
  }
  let cursor = null
  return {
    get cursor() { return cursor ?? previous },
    get last() { return cursor?.id ?? '' },
    receive(event, id, data) {
      if (event !== 'snapshot' && event !== 'update') {
        if (typeof event !== 'string' || !Object.hasOwn(signals, event)) {
          throw new TypeError('Unknown signal')
        }
        apply(signals[event], data, cursor)
        return
      }
      const base = event === 'snapshot' ? cursor ?? previous : cursor
      const next = nextCursor(base, event, id)
      // An SSE frame with no id inherits the previous ID, even on a new update.
      if (event === 'update' && validateUpdate) apply(validateUpdate, data, id, cursor)
      if (!next) return
      apply(event === 'snapshot' ? onSnapshot : onUpdate, data, Object.freeze(next))
      cursor = next
    }
  }
}

/** Subscribe to named JSON events. Native EventSource owns normal retries. */
export function eventStream(url, options) {
  let feed = ordered(options)
  const names = ['snapshot', 'update', ...Object.keys(options.signals ?? {})]
  let source, timer
  let closed = false

  function disconnect() {
    clearTimeout(timer)
    source?.close()
    source = null
  }

  function connect() {
    const current = source = new EventSource(url)
    current.onopen = () => {
      if (source === current) options.onOpen?.()
    }
    current.onerror = () => {
      if (source !== current) return
      if (current.readyState === EventSource.CLOSED) {
        disconnect()
        options.onClose?.()
      } else {
        options.onRetry?.()
      }
    }
    function receive({ type, lastEventId, data }) {
      if (source !== current || current.readyState !== EventSource.OPEN) return
      try {
        feed.receive(type, lastEventId, JSON.parse(data))
      } catch (error) {
        if (source !== current) return
        disconnect()
        feed = ordered(options, feed.cursor)
        timer = setTimeout(connect, options.retryMs ?? 1000)
        options.onRetry?.(error)
      }
    }
    for (const name of names) current.addEventListener(name, receive)
  }

  connect()
  return {
    get cursor() { return feed.cursor },
    close() {
      closed = true
      disconnect()
    },
    reset() {
      if (closed) return
      disconnect()
      feed = ordered(options, feed.cursor)
      connect()
    }
  }
}

/** Follow JSON {event, id, data} frames and resume with the last applied ID. */
export function socketStream(url, options) {
  let feed = ordered(options)
  let socket, timer, refresh
  let closed = false

  function disconnect() {
    clearTimeout(timer)
    refresh?.abort()
    const previous = socket
    socket = null
    previous?.close()
  }

  function retry(error) {
    if (closed) return
    disconnect()
    timer = setTimeout(async () => {
      const attempt = refresh = new AbortController()
      try {
        await options.beforeReconnect?.(attempt.signal)
        if (!attempt.signal.aborted) connect()
      } catch (cause) {
        if (!attempt.signal.aborted) retry(cause)
      }
    }, options.retryMs ?? 1000)
    options.onRetry?.(error)
  }

  function connect() {
    const current = socket = new WebSocket(url)
    current.onopen = () => {
      if (socket !== current) return
      try {
        current.send(JSON.stringify({ ...options.hello?.(), last: feed.last }))
      } catch (error) {
        retry(error)
      }
    }
    current.onclose = () => {
      if (socket === current) retry()
    }
    current.onmessage = message => {
      if (socket !== current) return
      try {
        const { event, id, data } = JSON.parse(message.data)
        feed.receive(event, id, data)
      } catch (error) {
        if (socket !== current) return
        feed = ordered(options, feed.cursor)
        retry(error)
      }
    }
  }

  connect()
  return {
    get cursor() { return feed.cursor },
    close() {
      closed = true
      disconnect()
    },
    reconnect() { retry() },
    reset() {
      feed = ordered(options, feed.cursor)
      retry()
    },
    send(value) {
      if (socket?.readyState !== WebSocket.OPEN || socket.bufferedAmount) return false
      socket.send(JSON.stringify(value))
      return true
    }
  }
}
