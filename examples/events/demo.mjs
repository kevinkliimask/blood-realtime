// Run from the repository root with make demo. The server is disposable.
import { socketStream } from '../../client/realtime.mjs'
import { host, withEvents } from '../../scripts/events.mjs'

await withEvents(async () => {
  const done = Promise.withResolvers()
  const timer = setTimeout(() => done.reject(Error('No replay within five seconds')), 5000)
  const log = socketStream('ws://' + host + '/live', {
    onSnapshot(lines, cursor) {
      console.log('Snapshot', cursor.id, lines)
      if (cursor.revision !== 0n || !log.send('Build started')) {
        done.reject(Error('Expected a new log and an open socket'))
      }
    },
    onUpdate(line, cursor) {
      console.log('Update  ', cursor.id, line)
      if (cursor.revision === 1n && line === 'Build started') log.reconnect()
      else if (cursor.revision === 2n && line === 'Build finished') done.resolve()
      else done.reject(Error('Unexpected update'))
    },
    async beforeReconnect() {
      console.log('Disconnected. Publishing another line before resuming…')
      const response = await fetch('http://' + host + '/lines', {method: 'POST', body: 'Build finished'})
      if (!response.ok) done.reject(Error('Publish failed'))
    }
  })
  try {
    await done.promise
  } finally {
    clearTimeout(timer)
    log.close()
  }
})
