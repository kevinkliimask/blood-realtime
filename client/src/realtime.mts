export type Json = string | number | boolean | null | readonly Json[] | { [key: string]: Json }

export interface Cursor {
  readonly id: string
  readonly stream: string
  readonly revision: bigint
}

export interface Subscription {
  readonly cursor: Cursor | null
  /** Discard the resume position and request a new snapshot. */
  reset(): void
  /** Stop delivery and cancel pending retries. */
  close(): void
}

export interface SocketSubscription<Command> extends Subscription {
  reconnect(): void
  /** False when disconnected or a previous write is still buffered. */
  send(value: Command): boolean
}

const dataEvents = ['snapshot', 'update', 'latest'] as const
type DataEvent = typeof dataEvents[number]

type SignalHandlers<Signals> = {
  [K in keyof Signals]?: (data: Signals[K], cursor: Cursor | null) => void
} & Partial<Record<DataEvent | 'open' | 'error', never>>

interface StreamOptions<Snapshot, Update, Signals> {
  /** Apply synchronously. Throw to keep the last cursor and request a snapshot. */
  onSnapshot: (data: Snapshot, next: Cursor) => void
  onUpdate: (data: Update, next: Cursor) => void
  /** Runs before duplicate suppression, including inherited SSE IDs. */
  validateUpdate?: (data: Update, id: string, current: Cursor) => void
  signals?: SignalHandlers<Signals>
  onRetry?: (error?: unknown) => void
  /** Initial retry ceiling in milliseconds (1–30000, default 1000). */
  retryMs?: number
}

export interface EventStreamOptions<Snapshot, Update, Signals = Record<string, unknown>>
  extends StreamOptions<Snapshot, Update, Signals> {
  onOpen?: () => void
  onClose?: () => void
}

export interface SocketStreamOptions<Snapshot, Update, Signals = Record<string, unknown>>
  extends StreamOptions<Snapshot, Update, Signals> {
  /** Synchronous fields for the opening message. The client supplies last. */
  hello?: () => Record<string, unknown>
  beforeReconnect?: (signal: AbortSignal) => void | Promise<void>
}

// Source: client/src/realtime.mts. Regenerate with make client-build.
const max = 18446744073709551615n
const format = /^([1-9][0-9]{0,19}):(0|[1-9][0-9]{0,19})$/

/**
 * Check one stream event against the last applied cursor, initially null.
 * Skip a null result (duplicate update). Commit the returned cursor only
 * after applying the payload. On failure request a fresh snapshot.
 */
export function nextCursor(current: Cursor | null, event: DataEvent, id: string): Cursor | null {
  const match = typeof id === 'string' && format.exec(id)
  if (!match) throw new RangeError('Invalid event ID')
  const stream = match[1]
  const revision = BigInt(match[2])
  if (BigInt(stream) > max || revision > max) throw new RangeError('Event ID exceeds u64')

  if (event === 'snapshot') {
    if (current?.stream === stream && revision < current.revision) {
      throw new RangeError('Snapshot precedes the applied revision')
    }
  } else if (event === 'update' || event === 'latest') {
    if (current?.stream !== stream || revision === 0n) {
      throw new RangeError('Update needs a matching snapshot')
    }
    if (revision <= current.revision) return null
    if (event === 'update' && revision !== current.revision + 1n) throw new RangeError('Missing update')
  } else {
    throw new TypeError('Expected snapshot, update or latest')
  }
  return { id, stream, revision }
}

function synchronous<T>(result: T): T {
  if (result && typeof result === 'object' && 'then' in result && typeof result.then === 'function') {
    // Report the contract violation now, even if the promise later rejects.
    Promise.resolve(result).catch(() => {})
    throw new TypeError('Expected a synchronous handler')
  }
  return result
}

// Each subscription owns its retry window. A successful handshake alone does
// not prove the server can deliver a usable snapshot or update.
function backoff(initial = 1000) {
  const limit = 30_000
  if (!Number.isInteger(initial) || initial < 1 || initial > limit) {
    throw new RangeError('retryMs must be an integer from 1 to 30000')
  }
  let ceiling = initial
  return {
    next() {
      const delay = Math.ceil(ceiling * (1 + Math.random()) / 2)
      ceiling = Math.min(limit, ceiling * 2)
      return delay
    },
    reset() { ceiling = initial }
  }
}

// A failed application keeps the previous cursor for display and stale snapshot
// checks. Only a snapshot can make that view resumable again.
function ordered<S, U, Signals>(options: StreamOptions<S, U, Signals>, previous: Cursor | null = null) {
  const { onSnapshot, onUpdate, validateUpdate, signals } = options
  if (typeof onSnapshot !== 'function' || typeof onUpdate !== 'function') {
    throw new TypeError('Expected onSnapshot and onUpdate handlers')
  }
  const handlers = new Map<string, (data: unknown, cursor: Cursor | null) => void>()
  for (const [name, handler] of Object.entries(signals ?? {})) {
    if ([...dataEvents, 'open', 'error'].includes(name) || typeof handler !== 'function') {
      throw new TypeError('Invalid signal handler: ' + name)
    }
    handlers.set(name, handler)
  }
  let cursor: Cursor | null = null
  return {
    get cursor() { return cursor ?? previous },
    get last() { return cursor?.id ?? '' },
    receive(event: string, id: string, data: unknown) {
      if (event !== 'snapshot' && event !== 'update' && event !== 'latest') {
        const handler = handlers.get(event)
        if (!handler) throw new TypeError('Unknown signal')
        synchronous(handler(data, cursor))
        return false
      }
      const base = event === 'snapshot' ? cursor ?? previous : cursor
      const next = nextCursor(base, event, id)
      // An SSE frame with no id inherits the previous ID, even on a new update.
      if (event !== 'snapshot' && cursor) synchronous(validateUpdate?.(data as U, id, cursor))
      if (!next) return false
      Object.freeze(next)
      if (event === 'snapshot') synchronous(onSnapshot(data as S, next))
      else synchronous(onUpdate(data as U, next))
      cursor = next
      return true
    }
  }
}

/** Subscribe to named JSON events. Native EventSource owns normal retries. */
export function eventStream<Snapshot = unknown, Update = unknown, Signals = Record<string, unknown>>(
  url: string | URL, options: EventStreamOptions<Snapshot, Update, Signals>
): Subscription {
  let feed = ordered(options)
  const retries = backoff(options.retryMs)
  const names = [...dataEvents, ...Object.keys(options.signals ?? {})]
  let source: EventSource | null
  let timer: ReturnType<typeof setTimeout> | undefined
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
    function receive(event: Event) {
      if (source !== current || current.readyState !== EventSource.OPEN) return
      try {
        if (!(event instanceof MessageEvent)) throw new TypeError('Expected an SSE message')
        if (feed.receive(event.type, event.lastEventId, JSON.parse(event.data))) retries.reset()
      } catch (error) {
        if (source !== current) return
        disconnect()
        feed = ordered(options, feed.cursor)
        timer = setTimeout(connect, retries.next())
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
export function socketStream<Snapshot = unknown, Update = unknown, Signals = Record<string, unknown>, Command = Json>(
  url: string | URL, options: SocketStreamOptions<Snapshot, Update, Signals>
): SocketSubscription<Command> {
  let feed = ordered(options)
  const retries = backoff(options.retryMs)
  let socket: WebSocket | null
  let timer: ReturnType<typeof setTimeout> | undefined
  let refresh: AbortController | undefined
  let closed = false

  function disconnect() {
    clearTimeout(timer)
    refresh?.abort()
    const previous = socket
    socket = null
    previous?.close()
  }

  function retry(error?: unknown) {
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
    }, retries.next())
    options.onRetry?.(error)
  }

  function connect() {
    const current = socket = new WebSocket(url)
    current.onopen = () => {
      if (socket !== current) return
      try {
        const fields = options.hello ? synchronous(options.hello()) : {}
        if (!fields || typeof fields !== 'object' || Array.isArray(fields)) throw new TypeError('Invalid greeting')
        current.send(JSON.stringify({ ...fields, last: feed.last }))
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
        if (feed.receive(event, id, data)) retries.reset()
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
      const json = JSON.stringify(value)
      if (json === undefined) throw new TypeError('Expected a JSON message')
      socket.send(json)
      return true
    }
  }
}
