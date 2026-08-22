import { err, ok, type Result } from '@/lib/result'
import {
  OUTPUT_CONTENT_TYPE,
  TRANSCODE_ERROR_CODES,
  type ImageTranscoder,
  type TranscodeInput,
  type TranscodedImage,
} from './transcoder'

// In-memory ImageTranscoder, so an action test never loads a native binary
// (src/adapters/README.md: "every adapter ships with a fake").
//
// This fake does NOT decode anything. It simulates the two things a caller's control flow
// actually depends on — that the output is smaller than the input and carries a different
// content type, and that the two failure modes are distinguishable. The claims that require a
// real decoder (a 4MB input lands near 300KB, the output has no GPS block) are asserted against
// the REAL transcoder in sharp-transcoder.test.ts. A fake asserting its own compression ratio
// would be a test of arithmetic written in the test.

export type FakeImageTranscoder = ImageTranscoder & {
  readonly calls: readonly TranscodeInput[]
  /** Make the next transcode fail, to exercise the fail-closed path. */
  failNextWith(code: string): void
  /** Bytes the next transcode emits. Defaults to a small fixed buffer. */
  emitNext(bytes: Uint8Array): void
  /** Simulate a deployment with no working image library at all. */
  setUnavailable(unavailable: boolean): void
  reset(): void
}

const DEFAULT_OUTPUT = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])

export function createFakeTranscoder(): FakeImageTranscoder {
  const calls: TranscodeInput[] = []
  let pendingFailure: string | null = null
  let nextBytes: Uint8Array | null = null
  let isUnavailable = false

  function pipelineDown() {
    return err({
      code: TRANSCODE_ERROR_CODES.unavailable,
      message: 'Photo processing is unavailable right now. The photo was not saved.',
    })
  }

  return {
    get calls(): readonly TranscodeInput[] {
      return calls
    },

    failNextWith(code: string): void {
      pendingFailure = code
    },

    emitNext(bytes: Uint8Array): void {
      nextBytes = bytes
    },

    setUnavailable(unavailable: boolean): void {
      isUnavailable = unavailable
    },

    reset(): void {
      calls.length = 0
      pendingFailure = null
      nextBytes = null
      isUnavailable = false
    },

    async probe(): Promise<Result<{ library: string; version: string }>> {
      if (isUnavailable) return pipelineDown()
      return ok({ library: 'fake', version: '0.0.0' })
    },

    async transcode(input: TranscodeInput): Promise<Result<TranscodedImage>> {
      calls.push(input)
      if (isUnavailable) return pipelineDown()

      const failure = pendingFailure
      pendingFailure = null
      if (failure !== null) {
        return err({
          code: failure,
          message:
            failure === TRANSCODE_ERROR_CODES.undecodable
              ? 'That image could not be read. Please retake the photo.'
              : 'Photo processing is unavailable right now. The photo was not saved.',
        })
      }

      const source = nextBytes ?? DEFAULT_OUTPUT
      nextBytes = null
      const bytes = new Uint8Array(source) as Uint8Array<ArrayBuffer>
      return ok({ bytes, contentType: OUTPUT_CONTENT_TYPE, width: 1024, height: 768 })
    },
  }
}
