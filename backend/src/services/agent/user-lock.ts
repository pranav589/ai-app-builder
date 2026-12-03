// Runs `fn` for a user one at a time. Starting a run reads the user's balance and in-flight runs and then inserts the
// run; two starts in different projects that overlap both read the state before either inserts, so both pass the
// credit check. The balance is only charged when a run finishes, so nothing else would stop them. Held in this
// process's memory, like the rest of the run registry (a second server instance would need a database lock).
const tails = new Map<string, Promise<unknown>>()

export async function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const run = (tails.get(userId) ?? Promise.resolve()).then(fn, fn)
  const tail = run.catch(() => {})
  tails.set(userId, tail)
  try {
    return await run
  } finally {
    if (tails.get(userId) === tail) tails.delete(userId)
  }
}
