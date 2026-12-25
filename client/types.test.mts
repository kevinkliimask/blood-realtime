// Compile against the published .d.mts, independent of the implementation.
import { eventStream, socketStream, type Cursor } from './realtime.mjs'

type Point = { x: number, y: number }
type Signals = { pointer: Point }

const board = socketStream<string[], string, Signals, Point>('/live', {
  hello: () => ({ room: 'blue' }),
  onSnapshot(lines, next) {
    lines.join(' ')
    const revision: bigint = next.revision
    // @ts-expect-error Cursors are immutable.
    next.revision = revision
  },
  onUpdate(line) {
    line.toUpperCase()
    // @ts-expect-error An edit is a single string.
    line.push('extra')
  },
  signals: {
    pointer(point, current) {
      point.x.toFixed()
      // @ts-expect-error A signal may arrive before the first snapshot.
      current.id
    }
  }
})
const sent: boolean = board.send({ x: 1, y: 2 })
// @ts-expect-error The outbound command requires both coordinates.
board.send({ x: 1 })

const log = eventStream('/events', {
  onSnapshot(lines: string[]) {},
  onUpdate(line: string) {},
  validateUpdate(line, id, current) {
    line.toUpperCase()
    const cursor: Cursor = current
  }
})
// @ts-expect-error SSE has no outbound command channel.
log.send('line')
// @ts-expect-error Both ordered handlers are required.
eventStream('/events', { onUpdate() {} })
// @ts-expect-error A greeting must be synchronous.
socketStream('/live', { hello: async () => ({ room: 'blue' }), onSnapshot() {}, onUpdate() {} })
