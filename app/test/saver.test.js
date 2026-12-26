import test from 'node:test';
import assert from 'node:assert/strict';
import { createSaver } from '../src/saver.js';

test('waiters for skipped snapshots only succeed after the newest snapshot lands', async () => {
  const writes = [],
    resolve = [];
  const save = createSaver(
    (s) =>
      new Promise((done) => {
        writes.push(s);
        resolve.push(done);
      }),
    assert.fail
  );
  const draft = { text: 'first' };
  const first = save(draft);
  draft.text = 'pending';
  const pending = save(draft);
  draft.text = 'last';
  const last = save(draft);
  assert.equal(last, pending);
  assert.deepEqual(writes, [{ text: 'first' }]);
  let written = false;
  pending.then((ok) => {
    written = ok;
  });
  resolve[0]();
  assert.ok(await first);
  assert.equal(written, false);
  assert.deepEqual(writes, [{ text: 'first' }, { text: 'last' }]);
  resolve[1]();
  assert.ok(await last);
  assert.ok(written);
  assert.ok(await save(draft));
  assert.equal(writes.length, 2);
});

test('retry identical data after a disk failure', async () => {
  let attempts = 0;
  const errors = [];
  const save = createSaver(
    async () => {
      if (!attempts++) throw Error('disk full');
    },
    (e) => errors.push(e.message)
  );
  const state = { deliveryPending: true };
  assert.equal(await save(state), false);
  assert.equal(await save(state), true);
  assert.deepEqual(errors, ['disk full']);
  assert.equal(attempts, 2);
});

test('synchronous write failure does not leave the state writer stuck', async () => {
  let message;
  const save = createSaver(
    () => {
      throw Error('unavailable');
    },
    (e) => {
      message = e.message;
    }
  );
  assert.equal(await save({ draft: '一' }), false);
  assert.equal(message, 'unavailable');
});
