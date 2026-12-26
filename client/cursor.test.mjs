import assert from 'node:assert/strict'
import { nextCursor } from './realtime.mjs'

// Keep both fields exact, including revisions beyond Number.MAX_SAFE_INTEGER.
const stream = '18446744073709551615'
const start = nextCursor(null, 'snapshot', stream + ':9007199254740992')
const next = nextCursor(start, 'update', stream + ':9007199254740993')
assert.deepEqual(next, { id: stream + ':9007199254740993', stream, revision: 9007199254740993n })
assert.equal(nextCursor(next, 'update', next.id), null)
assert.equal(nextCursor(next, 'update', start.id), null)
assert.throws(() => nextCursor(next, 'update', stream + ':9007199254740995'), RangeError)
assert.throws(() => nextCursor(next, 'snapshot', start.id), RangeError)
assert.deepEqual(nextCursor(next, 'snapshot', next.id), next)
assert.equal(nextCursor(next, 'snapshot', stream + ':' + stream).revision, 18446744073709551615n)

// Only a snapshot can start or replace a stream.
assert.throws(() => nextCursor(null, 'update', '7:1'), RangeError)
assert.throws(() => nextCursor(null, 'latest', '7:1'), RangeError)
assert.throws(() => nextCursor(next, 'update', '7:1'), RangeError)
const fresh = nextCursor(next, 'snapshot', '7:0')
assert.equal(nextCursor(fresh, 'update', '7:1').id, '7:1')
assert.throws(() => nextCursor(fresh, 'update', '7:0'), RangeError)
assert.throws(() => nextCursor(fresh, 'presence', '7:1'), TypeError)
assert.equal(fresh.id, '7:0')

for (const id of [null, 7, ['7:1'], '', '7', '0:1', '07:1', '7:01', '7:1:0', '7:-1',
  '7:+1', '7:0x10', '7:1\n', ' 7:1', '7:18446744073709551616', '18446744073709551616:0',
  '7:' + '9'.repeat(10000)]) {
  assert.throws(() => nextCursor(null, 'snapshot', id), RangeError)
}

console.log('Passed ordered cursor checks for replay, snapshots, duplicates, gaps and u64 limits.')
