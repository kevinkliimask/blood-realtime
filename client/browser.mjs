// Serve the compiled module beside the live example on its own origin.
// Real EventSource and WebSocket connections share one Blood event log.
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { host, withEvents } from '../scripts/events.mjs'

await withEvents(async () => {
  const browser = await chromium.launch({channel: 'chrome'})
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    await page.route('**/realtime.mjs', route => route.fulfill({contentType: 'text/javascript', path: 'client/realtime.mjs'}))
    const response = await page.goto('http://' + host + '/')
    assert.equal(response.status(), 200)
    await page.evaluate(async () => {
      const {eventStream, socketStream} = await import('/realtime.mjs')
      window.events = []
      window.messages = []
      const record = rows => ({
        onSnapshot(data, cursor) { rows.push(['snapshot', cursor.id, data]) },
        onUpdate(data, cursor) { rows.push(['update', cursor.id, data]) }
      })
      window.sse = eventStream('/events', record(events))
      window.socket = socketStream('/live', {
        ...record(messages),
        retryMs: 0,
        beforeReconnect() { return window.resume.promise }
      })
    })
    const caughtUp = revision => page.waitForFunction(n =>
      sse.cursor?.revision === BigInt(n) && socket.cursor?.id === sse.cursor.id, revision)
    await caughtUp(0)
    assert(await page.evaluate(() => socket.send('first')))
    await caughtUp(1)

    // Hold the reconnect until SSE has seen every edit made during the outage.
    async function disconnect(lines, head) {
      await page.evaluate(() => {
        window.resume = Promise.withResolvers()
        socket.reconnect()
      })
      for (const data of lines) {
        const response = await page.request.post('http://' + host + '/lines', {data})
        assert.equal(response.status(), 204)
      }
      await page.waitForFunction(n => sse.cursor.revision === BigInt(n), head)
      await page.evaluate(() => window.resume.resolve())
      await caughtUp(head)
    }
    await disconnect(['second', 'third'], 3)
    const {events, frames} = await page.evaluate(() => ({events, frames: messages}))
    assert.deepEqual(frames, events)
    assert.deepEqual(events.map(([type,, data]) => [type, data]), [
      ['snapshot', []], ['update', 'first'], ['update', 'second'], ['update', 'third']
    ])
    const burst = Array.from({length: 9}, (_, i) => 'edit ' + i)
    await disconnect(burst, 12)
    const rows = await page.evaluate(() => {
      sse.close()
      socket.close()
      return messages.slice(4)
    })
    const stream = events[0][1].split(':')[0]
    assert.deepEqual(rows, [['snapshot', stream + ':12', burst.slice(1)]])
    assert.deepEqual(errors, [])
    console.log('Chrome verified SSE, WebSocket, two replayed edits and recovery past the retention limit.')
  } finally {
    await browser.close()
  }
})
