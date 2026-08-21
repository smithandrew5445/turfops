import { err, ok, type Result } from '@/lib/result'
import {
  STORAGE_ERROR_CODES,
  type FileStore,
  type PutObjectInput,
  type SignedUrl,
  type StoredObject,
} from './types'

// In-memory FileStore. Every test and the demo seed use this: uploads in a test suite must
// never reach R2, both because it costs money and because a shared bucket makes tests
// order-dependent (src/adapters/README.md).

export type FakeFileStore = FileStore & {
  readonly keys: readonly string[]
  /** Force the next call to fail, to exercise the retry/queue path. */
  failNextWith(code: string): void
  reset(): void
}

type Entry = { body: Uint8Array; contentType: string }

export function createFakeFileStore(now: () => Date = () => new Date()): FakeFileStore {
  const objects = new Map<string, Entry>()
  let pendingFailure: string | null = null

  function takeFailure(): string | null {
    const code = pendingFailure
    pendingFailure = null
    return code
  }

  function unavailable(code: string) {
    return err({ code, message: 'Storage is unavailable right now. This will retry.' })
  }

  return {
    get keys(): readonly string[] {
      return [...objects.keys()].sort()
    },

    failNextWith(code: string): void {
      pendingFailure = code
    },

    reset(): void {
      objects.clear()
      pendingFailure = null
    },

    async put(input: PutObjectInput): Promise<Result<StoredObject>> {
      const failure = takeFailure()
      if (failure !== null) return unavailable(failure)

      // Mirrors the s3 implementation's guard so a test written against the fake catches the
      // same empty-key bug.
      if (input.key.trim() === '') {
        return err({
          code: STORAGE_ERROR_CODES.invalidObject,
          message: 'That upload is missing a storage key.',
        })
      }
      if (input.body.byteLength === 0) {
        return err({
          code: STORAGE_ERROR_CODES.invalidObject,
          message: 'That file is empty.',
        })
      }

      objects.set(input.key, { body: input.body, contentType: input.contentType })
      return ok({
        key: input.key,
        contentType: input.contentType,
        byteSize: input.body.byteLength,
      })
    },

    async get(key: string): Promise<Result<{ body: Uint8Array; contentType: string }>> {
      const failure = takeFailure()
      if (failure !== null) return unavailable(failure)

      const entry = objects.get(key)
      if (!entry) {
        return err({
          code: STORAGE_ERROR_CODES.notFound,
          message: 'That file could not be found.',
        })
      }
      return ok({ body: entry.body, contentType: entry.contentType })
    },

    async getSignedUrl(key: string, expiresInSeconds: number): Promise<Result<SignedUrl>> {
      const failure = takeFailure()
      if (failure !== null) return unavailable(failure)

      if (!objects.has(key)) {
        return err({
          code: STORAGE_ERROR_CODES.notFound,
          message: 'That file could not be found.',
        })
      }
      // Shaped like a real presigned URL (opaque host, expiry in the query) so a UI rendering
      // it in a test is exercising the same code path as production.
      return ok({
        url: `memory://fake-bucket/${key}?expires=${expiresInSeconds}`,
        expiresAt: new Date(now().getTime() + expiresInSeconds * 1000),
      })
    },

    async delete(key: string): Promise<Result<{ key: string }>> {
      const failure = takeFailure()
      if (failure !== null) return unavailable(failure)

      // Idempotent, matching S3: deleting an absent key is a success, so a retried delete
      // does not surface a spurious error.
      objects.delete(key)
      return ok({ key })
    },

    async exists(key: string): Promise<Result<boolean>> {
      const failure = takeFailure()
      if (failure !== null) return unavailable(failure)
      return ok(objects.has(key))
    },
  }
}
