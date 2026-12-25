// The demo and network checks need a fresh log with no traffic from another process.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'

const port = 8787
export const host = '127.0.0.1:' + port

export async function withEvents(check) {
  const probeSocket = createServer().listen(port, '127.0.0.1')
  await once(probeSocket, 'listening')
  await new Promise(resolve => probeSocket.close(resolve))
  const server = spawn('.local/events', { stdio: 'inherit' })
  const stopped = once(server, 'exit')
  try {
    const end = performance.now() + 5000
    for (;;) {
      try {
        const probe = await fetch('http://' + host + '/', {headers: {Connection: 'close'}, signal: AbortSignal.timeout(1000)})
        assert.equal(probe.status, 200)
        assert.match(await probe.text(), /^Blood Realtime/)
        break
      } catch (error) {
        if (error.cause?.code !== 'ECONNREFUSED' || performance.now() >= end) throw error
        await sleep(25)
      }
    }
    await check(server)
  } finally {
    server.kill()
    await stopped
  }
}
