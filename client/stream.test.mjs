import assert from 'node:assert/strict'
import test from 'node:test'
import { eventStream, socketStream } from './realtime.mjs'

// Control delivery and retry time independently. No network or real sleeps.
class Events extends EventTarget {
  static OPEN = 1
  static CLOSED = 2
  static latest
  readyState = Events.OPEN
  constructor() {
    super()
    Events.latest = this
  }
  close() { this.readyState = Events.CLOSED }
  emit(type, lastEventId, data) {
    this.dispatchEvent(new MessageEvent(type, { lastEventId, data: JSON.stringify(data) }))
  }
}

class Socket {
  static OPEN = 1
  static latest
  readyState = Socket.OPEN
  bufferedAmount = 0
  sent = []
  constructor() { Socket.latest = this }
  close() { this.readyState = 3 }
  send(value) { this.sent.push(JSON.parse(value)) }
  emit(event, id, data) { this.onmessage({ data: JSON.stringify({ event, id, data }) }) }
}

test('SSE keeps native retries, detects inherited IDs and requires a fresh snapshot', t => {
  globalThis.EventSource = Events
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const applied = []
  const stream = eventStream('/events', {
    onSnapshot: data => applied.push(data),
    onUpdate: data => applied.push(data),
    validateUpdate(number, id, current) {
      if (current.stream + ':' + number !== id) throw new Error('Missing line ID')
    }
  })
  const first = Events.latest
  first.emit('snapshot', '9:0', [])
  first.readyState = 0
  first.onerror()
  t.mock.timers.tick(1000)
  assert.equal(Events.latest, first)
  first.readyState = Events.OPEN
  first.emit('update', '9:1', 1)
  first.emit('update', '9:1', 1)
  first.emit('update', '9:1', 2)
  assert.equal(first.readyState, Events.CLOSED)
  assert.equal(stream.cursor.id, '9:1')
  t.mock.timers.tick(1000)
  const retry = Events.latest
  retry.emit('update', '9:2', 2)
  assert.equal(retry.readyState, Events.CLOSED)
  t.mock.timers.tick(2000)
  Events.latest.emit('snapshot', '10:0', [])
  first.emit('snapshot', '9:2', [1, 2])
  assert.deepEqual(applied, [[], 1, []])
  assert.equal(stream.cursor.id, '10:0')
  Events.latest.emit('update', '10:2', 2)
  const last = Events.latest
  stream.close()
  t.mock.timers.tick(1000)
  assert.equal(Events.latest, last)
})

test('WebSocket resumes applied edits only and resets after a failed application', async t => {
  globalThis.WebSocket = Socket
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const seen = []
  const stream = socketStream('/live', {
    hello: () => ({ room: 'blue' }),
    onSnapshot: data => seen.push(data),
    onUpdate(data) {
      if (data === 'bad') throw new Error('Rejected edit')
      seen.push(data)
    },
    signals: { pointer: data => seen.push(data) }
  })
  const first = Socket.latest
  first.onopen()
  assert.deepEqual(first.sent, [{ room: 'blue', last: '' }])
  first.emit('snapshot', '7:3', 'board')
  first.emit('update', '7:4', 'edit')
  first.emit('pointer', undefined, 'mouse')
  assert.throws(() => stream.send(undefined), TypeError)
  first.bufferedAmount = 5
  assert.equal(stream.send('busy'), false)
  first.onclose()
  t.mock.timers.tick(1000)
  await Promise.resolve()
  const second = Socket.latest
  second.onopen()
  assert.deepEqual(second.sent, [{ room: 'blue', last: '7:4' }])
  first.emit('snapshot', '8:0', 'obsolete')
  second.emit('update', '7:4', 'duplicate')
  second.emit('update', '7:5', 'bad')
  assert.equal(stream.cursor.id, '7:4')
  assert.deepEqual(seen, ['board', 'edit', 'mouse'])
  t.mock.timers.tick(2000)
  await Promise.resolve()
  Socket.latest.onopen()
  assert.equal(Socket.latest.sent[0].last, '')
  stream.close()
})

test('closing a socket during asynchronous session renewal cancels the retry', async t => {
  globalThis.WebSocket = Socket
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const renewal = Promise.withResolvers()
  let signal
  const stream = socketStream('/live', {
    onSnapshot() {}, onUpdate() {},
    beforeReconnect(attempt) {
      signal = attempt
      return renewal.promise
    }
  })
  const first = Socket.latest
  first.onclose()
  t.mock.timers.tick(1000)
  stream.close()
  assert.ok(signal.aborted)
  renewal.resolve()
  await renewal.promise
  assert.equal(Socket.latest, first)
})

test('closing from a failed handler cannot reopen the stream', t => {
  globalThis.EventSource = Events
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const stream = eventStream('/events', {
    onSnapshot() {
      stream.close()
      throw new Error('View removed')
    },
    onUpdate() {}
  })
  const first = Events.latest
  first.emit('snapshot', '9:0', [])
  t.mock.timers.tick(1000)
  assert.equal(Events.latest, first)
})

test('a promised greeting cannot silently join a different room', t => {
  globalThis.WebSocket = Socket
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let failure
  const stream = socketStream('/live', {
    hello: async () => ({ room: 'blue' }),
    onSnapshot() {}, onUpdate() {},
    onRetry(error) { failure = error }
  })
  const socket = Socket.latest
  socket.onopen()
  assert.deepEqual(socket.sent, [])
  assert.ok(failure instanceof TypeError)
  stream.close()
})

test('a rejected async update leaves the last applied cursor intact', t => {
  globalThis.EventSource = Events
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let failure
  const stream = eventStream('/events', {
    onSnapshot() {},
    async onUpdate() { throw new Error('Rejected edit') },
    onRetry(error) { failure = error }
  })
  const first = Events.latest
  first.emit('snapshot', '7:0', [])
  first.emit('update', '7:1', 'A')
  assert.ok(failure instanceof TypeError)
  assert.equal(stream.cursor.id, '7:0')
  assert.equal(first.readyState, Events.CLOSED)
  stream.close()
})

test('WebSocket retries grow with jitter until an ordered event is applied', async t => {
  globalThis.WebSocket = Socket
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const random = t.mock.method(Math, 'random', () => 0.5)
  const stream = socketStream('/live', {
    onSnapshot() {}, onUpdate() {}, signals: { status() {} }
  })
  async function retryAfter(ms) {
    const current = Socket.latest
    current.onclose()
    t.mock.timers.tick(ms - 1)
    await Promise.resolve()
    assert.equal(Socket.latest, current)
    t.mock.timers.tick(1)
    await Promise.resolve()
    assert.notEqual(Socket.latest, current)
    Socket.latest.onopen()
  }
  await retryAfter(750)
  Socket.latest.emit('status', undefined, 'ready')
  for (const delay of [1500, 3000, 6000, 12000, 22500, 22500]) await retryAfter(delay)
  Socket.latest.emit('snapshot', '2:0', [])
  random.mock.mockImplementation(() => 0)
  await retryAfter(500)
  stream.close()
})

test('SSE application failures back off across new sources and reset after recovery', t => {
  globalThis.EventSource = Events
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(Math, 'random', () => 0)
  const stream = eventStream('/events', { retryMs: 100, onSnapshot() {}, onUpdate() {} })
  function failAfter(ms) {
    const current = Events.latest
    current.emit('snapshot', 'invalid', [])
    t.mock.timers.tick(ms - 1)
    assert.equal(Events.latest, current)
    t.mock.timers.tick(1)
    assert.notEqual(Events.latest, current)
  }
  failAfter(50)
  failAfter(100)
  Events.latest.emit('snapshot', '2:1', [])
  failAfter(50)
  stream.close()
})

test('invalid retry ceilings fail before connecting', () => {
  for (const retryMs of [0, -1, 0.5, 30001, Infinity, NaN]) {
    const options = { retryMs, onSnapshot() {}, onUpdate() {} }
    assert.throws(() => eventStream('/events', options), RangeError)
    assert.throws(() => socketStream('/live', options), RangeError)
  }
})

test('EventSource lifecycle distinguishes a native retry, terminal failure and explicit reset', () => {
  globalThis.EventSource = Events
  const calls = []
  const stream = eventStream('/events', {
    onSnapshot() {}, onUpdate() {},
    onOpen: () => calls.push('open'),
    onRetry: () => calls.push('retry'),
    onClose: () => calls.push('closed')
  })
  const first = Events.latest
  first.onopen()
  first.readyState = 0
  first.onerror()
  first.readyState = Events.CLOSED
  first.onerror()
  assert.deepEqual(calls, ['open', 'retry', 'closed'])
  stream.reset()
  assert.notEqual(Events.latest, first)
  first.onerror()
  assert.equal(calls.length, 3)
  stream.close()
})

test('WebSocket resumes after renewal fails and requests fresh state on reset', async t => {
  globalThis.WebSocket = Socket
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const errors = []
  let attempts = 0
  const stream = socketStream('/live', {
    onSnapshot() {}, onUpdate() {},
    onRetry(error) { if (error) errors.push(error.message) },
    async beforeReconnect() {
      if (++attempts === 1) throw new Error('Try again')
    }
  })
  const first = Socket.latest
  first.emit('snapshot', '2:5', [])
  stream.reconnect()
  t.mock.timers.tick(1000)
  await Promise.resolve()
  assert.deepEqual(errors, ['Try again'])
  assert.equal(Socket.latest, first)
  t.mock.timers.tick(2000)
  await Promise.resolve()
  const second = Socket.latest
  assert.notEqual(second, first)
  second.onopen()
  assert.deepEqual(second.sent, [{last: '2:5'}])
  stream.reset()
  t.mock.timers.tick(4000)
  await Promise.resolve()
  assert.notEqual(Socket.latest, second)
  Socket.latest.onopen()
  assert.deepEqual(Socket.latest.sent, [{last: ''}])
  stream.close()
})

test('signals see the immutable applied cursor and sends preserve the command', () => {
  globalThis.WebSocket = Socket
  const observed = []
  const stream = socketStream('/live', {
    onSnapshot() {}, onUpdate() {},
    signals: { status: (_, cursor) => observed.push(cursor) }
  })
  Socket.latest.emit('status', undefined, 'waiting')
  Socket.latest.emit('snapshot', '3:1', [])
  Socket.latest.emit('status', undefined, 'ready')
  assert.ok(Object.isFrozen(stream.cursor))
  assert.deepEqual(observed, [null, stream.cursor])
  assert.equal(stream.send({text: 'new'}), true)
  assert.deepEqual(Socket.latest.sent, [{text: 'new'}])
  stream.close()
})

test('latest can skip revisions but still requires an applied snapshot in the same stream', t => {
  globalThis.EventSource = Events
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const applied = []
  const options = {
    onSnapshot() {},
    onUpdate(value) { applied.push(value) }
  }
  assert.throws(() => eventStream('/events', { ...options, signals: { latest() {} } }), TypeError)
  const stream = eventStream('/events', options)
  const source = Events.latest
  source.emit('snapshot', '7:0', 'start')
  source.emit('latest', '7:2', 'B')
  source.emit('latest', '7:2', 'duplicate')
  source.emit('latest', '7:1', 'stale')
  assert.deepEqual(applied, ['B'])
  assert.equal(stream.cursor.id, '7:2')
  source.emit('latest', '8:3', 'wrong stream')
  assert.equal(source.readyState, Events.CLOSED)
  assert.equal(stream.cursor.id, '7:2')
  stream.close()
})
