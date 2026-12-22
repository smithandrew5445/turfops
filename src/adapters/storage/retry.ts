import type { Result } from '@/lib/result'

import { STORAGE_ERROR_CODES, type FileStore, type ObjectLister } from './types'

// RETRY A STORAGE CALL THAT FAILED AS UNAVAILABLE.
//
// WHY. On 2026-12-21 R2 answered one HEAD with HTTP 500 during the nightly demo reset, and that one
// vendor blip failed the whole night's run. `unavailable` is the adapter's code for a network failure,
// a 5xx or a timeout, and the code itself says it is retryable. Any other failure (a bad key, a
// missing object) is returned straight away, because asking again gives the same answer.
//
// SAFE BECAUSE EVERY OPERATION IS IDEMPOTENT. Reads, lists and HEADs change nothing. A put writes
// the same bytes to the same key. A delete of a deleted object succeeds.
//
// Used by the demo reset's batch work. Not by the request path: a crew upload already has its own
// retry in the offline queue, and a page render should not wait on a backoff.

export type RetryOptions = {
  /** Total attempts, including the first. */
  attempts?: number
  delayMs?: number
  sleep?: (ms: number) => Promise<void>
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function retryUnavailable<T>(
  operation: () => Promise<Result<T>>,
  options: RetryOptions = {},
): Promise<Result<T>> {
  const attempts = options.attempts ?? 3
  const delayMs = options.delayMs ?? 500
  const sleep = options.sleep ?? defaultSleep

  let result = await operation()
  for (let attempt = 2; attempt <= attempts; attempt += 1) {
    if (result.ok || result.error.code !== STORAGE_ERROR_CODES.unavailable) return result
    // Doubling: 500ms, then 1s. Enough to ride out a blip, short enough for a cron run.
    await sleep(delayMs * 2 ** (attempt - 2))
    result = await operation()
  }
  return result
}

/** The same store, with every operation retried on `unavailable`. */
export function withStorageRetry<S extends FileStore & ObjectLister>(store: S, options: RetryOptions = {}): FileStore & ObjectLister {
  return {
    put: (input) => retryUnavailable(() => store.put(input), options),
    get: (key) => retryUnavailable(() => store.get(key), options),
    getSignedUrl: (key, expiresInSeconds) => retryUnavailable(() => store.getSignedUrl(key, expiresInSeconds), options),
    delete: (key) => retryUnavailable(() => store.delete(key), options),
    exists: (key) => retryUnavailable(() => store.exists(key), options),
    list: (prefix) => retryUnavailable(() => store.list(prefix), options),
  }
}
