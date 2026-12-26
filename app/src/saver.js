// Serialize disk writes. Typing while a write is in flight can skip intermediate
// snapshots, but a waiter may only succeed once its data (or a newer revision)
// has actually been written. A failed snapshot can always be retried.
export function createSaver(write, onError) {
  let pending,
    latest,
    writing = false;
  async function flush() {
    writing = true;
    while (pending) {
      const batch = pending;
      pending = null;
      let ok = false;
      try {
        await write(JSON.parse(batch.data));
        ok = true;
      } catch (error) {
        if (latest?.data === batch.data) latest = null;
        onError(error);
      }
      batch.resolve(ok);
    }
    writing = false;
  }
  return (state) => {
    const data = JSON.stringify(state);
    if (latest?.data === data) return latest.promise;
    if (!pending) {
      let resolve;
      const promise = new Promise((done) => {
        resolve = done;
      });
      pending = { promise, resolve };
    }
    pending.data = data;
    latest = pending;
    const result = pending.promise;
    if (!writing) flush();
    return result;
  };
}
