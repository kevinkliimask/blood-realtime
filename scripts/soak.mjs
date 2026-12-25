// Exercise the release server on loopback. Node 22+, no npm dependencies.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync, readdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'node:net'

const full = process.argv[2] === '--full'
const host = '127.0.0.1:8787'
const port = createServer().listen(8787, '127.0.0.1')
await once(port, 'listening')
await new Promise(resolve => port.close(resolve))
const server = spawn('.local/events', { stdio: 'inherit' })
const stopped = once(server, 'exit')
const now = () => performance.now()
const line = n => String(n).padStart(1022, 'x')
let head = 0
let generation

async function until(test, label) {
  const end = now() + 5000
  while (!test()) {
    assert.equal(server.exitCode, null, 'server exited')
    assert(now() < end, label + ' timed out at ' + head)
    await sleep(5)
  }
}

function reader(last) {
  const socket = new WebSocket('ws://' + host + '/live')
  const view = { socket, revision: last, applied: 0 }
  socket.onopen = () => socket.send(JSON.stringify({last: last ? generation + ':' + last : ''}))
  socket.onmessage = ({ data }) => {
    const row = JSON.parse(data)
    if (view.revision === null) {
      assert.equal(row.event, 'snapshot')
      generation ??= row.id.split(':')[0]
      assert.match(generation, /^[1-9][0-9]*$/)
      assert.deepEqual(row.data, Array.from({length: Math.min(8, head)}, (_, i) => line(Math.max(0, head - 8) + i + 1)))
      view.revision = head
    } else {
      assert.equal(row.event, 'update')
      assert.equal(row.data, line(++view.revision))
      view.applied++
    }
    assert.equal(row.id, generation + ':' + view.revision)
  }
  socket.onerror = () => assert.fail('WebSocket failure at ' + head)
  return view
}

async function publish() {
  const response = await fetch('http://' + host + '/lines', {
    method: 'POST', body: line(++head), headers: {Connection: 'close'}, signal: AbortSignal.timeout(3000)
  })
  assert.equal(response.status, 204)
}

// Read the server process only. RSS includes allocator high-water marks.
function sample(label) {
  if (process.platform !== 'linux') return
  const path = '/proc/' + server.pid
  const status = readFileSync(path + '/status', 'utf8')
  const rssKiB = Number(status.match(/VmRSS:\s+(\d+)/)[1])
  const threads = Number(status.match(/Threads:\s+(\d+)/)[1])
  const fds = readdirSync(path + '/fd').length
  console.log({label, head, rssKiB, threads, fds})
  return {threads, fds}
}

async function cycle(count, warmup) {
  const last = head
  if (last) await publish()
  // Four returning readers must replay the missed edit. Fresh readers need a snapshot.
  const readers = Array.from({length: 8}, (_, i) => reader(last && i < 4 ? last : null))
  await until(() => readers.every(r => r.revision === head), 'join')
  const start = now()
  let maxLag = 0
  for (let i = 0; i < count + warmup; i++) {
    const target = start + i * 20
    while (now() < target) await sleep(Math.ceil(target - now()))
    maxLag = Math.max(maxLag, now() - target)
    assert(maxLag < 1000, 'publisher saturated')
    await publish()
    if ((i + 1) % 3000 === 0) sample('running')
  }
  await until(() => readers.every(r => r.revision === head), 'delivery')
  await Promise.all(readers.map(async ({socket, applied}, i) => {
    assert.equal(applied, count + warmup + Number(last > 0 && i < 4))
    assert.equal(socket.readyState, WebSocket.OPEN)
    const closed = once(socket, 'close')
    socket.close(1000)
    await closed
  }))
  console.log({publishes: count, warmup, deliveries: count * readers.length, maxLag})
}

try {
  const end = now() + 5000
  for (;;) {
    try {
      const probe = await fetch('http://' + host + '/live', {headers: {Connection: 'close'}, signal: AbortSignal.timeout(1000)})
      assert.equal(probe.status, 400)
      await probe.text()
      break
    } catch (error) {
      if (error.cause?.code !== 'ECONNREFUSED' || now() >= end) throw error
      await sleep(25)
    }
  }
  await sleep(100)
  const baseline = sample('initial')
  const short = full ? 500 : 50
  for (const [count, warmup] of [[short, 0], full ? [90000, 500] : [150, 50], [short, 0], [short, 0]]) {
    await cycle(count, warmup)
    await sleep(250)
    assert.deepEqual(sample('drained'), baseline)
  }
  console.log('Verified four cycles through revision', head)
} finally {
  server.kill()
  await stopped
}
