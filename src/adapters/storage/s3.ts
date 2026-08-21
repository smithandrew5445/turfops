import 'server-only'

import { createHash, createHmac } from 'node:crypto'

import { err, ok, type Result } from '@/lib/result'
import {
  STORAGE_ERROR_CODES,
  type FileStore,
  type PutObjectInput,
  type SignedUrl,
  type StoredObject,
} from './types'

// S3-COMPATIBLE OBJECT STORAGE — the only vendor file for storage.
//
// WHY SIGV4 BY HAND RATHER THAN @aws-sdk/client-s3
// The SDK is ~15MB installed and pulls dozens of transitive packages into a standalone Docker
// image for four operations (put, get, delete, presign) against a documented, stable
// signing algorithm. Signature V4 is frozen — it has not changed since 2012 — and the whole
// implementation is the ~60 lines below. This also keeps the portability promise literal:
// there is no vendor SDK to swap, only an endpoint and a credential pair.
//
// If this ever needs multipart upload, resumable transfer, or bucket administration, take the
// SDK — those are where hand-rolling stops being cheap. Photo uploads are ~300KB after
// compression, far below the 5MB multipart threshold.
//
// CREDENTIALS COME FROM THE ENVIRONMENT ONLY. Nothing in this file, this repo, or any test
// fixture contains a real key. `.env` is gitignored; see .env.example for the variable names.

const SERVICE = 's3'
const UNSIGNED_PAYLOAD = 'UNSIGNED-PAYLOAD'

export type S3Config = {
  /** Full endpoint origin, e.g. https://<account>.r2.cloudflarestorage.com — or a MinIO
   *  origin in phase 2. Path-style addressing is used throughout, because a self-hosted
   *  MinIO has no wildcard DNS for virtual-host style. */
  endpoint: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
  /** R2 requires the literal 'auto'. MinIO ignores it. */
  region: string
}

/**
 * Read configuration from the environment, failing loudly at first use rather than returning
 * a store whose every call 403s with an opaque message.
 */
export function s3ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): S3Config {
  const endpoint = env.S3_ENDPOINT
  const bucket = env.S3_BUCKET
  const accessKeyId = env.S3_ACCESS_KEY_ID
  const secretAccessKey = env.S3_SECRET_ACCESS_KEY

  const missing = [
    endpoint ? null : 'S3_ENDPOINT',
    bucket ? null : 'S3_BUCKET',
    accessKeyId ? null : 'S3_ACCESS_KEY_ID',
    secretAccessKey ? null : 'S3_SECRET_ACCESS_KEY',
  ].filter((name): name is string => name !== null)

  if (missing.length > 0 || !endpoint || !bucket || !accessKeyId || !secretAccessKey) {
    // Names only. The VALUES are never interpolated into an error, a log line, or a stack.
    throw new Error(
      `Object storage is not configured. Missing: ${missing.join(', ')}. ` +
        'Copy .env.example to .env and fill it in.',
    )
  }

  return {
    endpoint: endpoint.replace(/\/+$/, ''),
    bucket,
    accessKeyId,
    secretAccessKey,
    region: env.S3_REGION ?? 'auto',
  }
}

// ---------------------------------------------------------------------------
// Signature V4
// ---------------------------------------------------------------------------

function hmac(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data, 'utf8').digest()
}

function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

// RFC 3986, which is stricter than encodeURIComponent: S3 rejects a signature computed with
// unencoded !'()* in a key.
function uriEncode(value: string, encodeSlash: boolean): string {
  const encoded = value.replace(
    /[^A-Za-z0-9\-._~/]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  )
  return encodeSlash ? encoded.replace(/\//g, '%2F') : encoded
}

function amzDate(now: Date): { full: string; day: string } {
  const full = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  return { full, day: full.slice(0, 8) }
}

function signingKey(config: S3Config, day: string): Buffer {
  const dateKey = hmac(`AWS4${config.secretAccessKey}`, day)
  const regionKey = hmac(dateKey, config.region)
  const serviceKey = hmac(regionKey, SERVICE)
  return hmac(serviceKey, 'aws4_request')
}

type SignedRequest = { url: string; headers: Record<string, string> }

/** Sign a request with the Authorization header form (used for put/get/delete/head). */
function signRequest(
  config: S3Config,
  input: {
    method: string
    key: string
    now: Date
    payloadHash: string
    extraHeaders?: Record<string, string>
  },
): SignedRequest {
  const { full, day } = amzDate(input.now)
  const origin = new URL(config.endpoint)
  const canonicalUri = `/${uriEncode(config.bucket, false)}/${uriEncode(input.key, false)}`

  const headers: Record<string, string> = {
    host: origin.host,
    'x-amz-content-sha256': input.payloadHash,
    'x-amz-date': full,
    ...input.extraHeaders,
  }

  // Canonical headers must be lowercase, sorted, and trimmed — a stray uppercase key or
  // double space produces a valid-looking signature that S3 rejects.
  const sortedNames = Object.keys(headers)
    .map((name) => name.toLowerCase())
    .sort()
  const canonicalHeaders = sortedNames
    .map((name) => `${name}:${String(headers[name] ?? '').trim()}\n`)
    .join('')
  const signedHeaders = sortedNames.join(';')

  const canonicalRequest = [
    input.method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    input.payloadHash,
  ].join('\n')

  const scope = `${day}/${config.region}/${SERVICE}/aws4_request`
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    full,
    scope,
    sha256Hex(canonicalRequest),
  ].join('\n')

  const signature = hmac(signingKey(config, day), stringToSign).toString('hex')

  return {
    url: `${config.endpoint}${canonicalUri}`,
    headers: {
      ...headers,
      authorization:
        `AWS4-HMAC-SHA256 Credential=${config.accessKeyId}/${scope}, ` +
        `SignedHeaders=${signedHeaders}, Signature=${signature}`,
    },
  }
}

/** Sign a GET as query parameters, producing a shareable presigned URL. */
function presignGet(
  config: S3Config,
  input: { key: string; now: Date; expiresInSeconds: number },
): string {
  const { full, day } = amzDate(input.now)
  const origin = new URL(config.endpoint)
  const canonicalUri = `/${uriEncode(config.bucket, false)}/${uriEncode(input.key, false)}`
  const scope = `${day}/${config.region}/${SERVICE}/aws4_request`

  // Order matters: the canonical query string is sorted by key, and these are already in
  // sorted order. Values are encoded with slashes escaped, hence uriEncode(..., true).
  const query: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${config.accessKeyId}/${scope}`],
    ['X-Amz-Date', full],
    ['X-Amz-Expires', String(input.expiresInSeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ]
  const canonicalQuery = query
    .map(([name, value]) => `${uriEncode(name, true)}=${uriEncode(value, true)}`)
    .join('&')

  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQuery,
    `host:${origin.host}\n`,
    'host',
    UNSIGNED_PAYLOAD,
  ].join('\n')

  const stringToSign = ['AWS4-HMAC-SHA256', full, scope, sha256Hex(canonicalRequest)].join('\n')
  const signature = hmac(signingKey(config, day), stringToSign).toString('hex')

  return `${config.endpoint}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`
}

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

const REQUEST_TIMEOUT_MS = 30_000

function unavailable(operation: string, detail: unknown) {
  // Full detail server-side; a code and a safe message to the caller (ADR-0003 §2).
  console.error(`[storage:s3] ${operation} failed`, detail)
  return err({
    code: STORAGE_ERROR_CODES.unavailable,
    message: 'Storage is unavailable right now. This will retry.',
  })
}

export function createS3FileStore(
  config: S3Config,
  options: { fetchImpl?: typeof fetch; now?: () => Date } = {},
): FileStore {
  const fetchImpl = options.fetchImpl ?? fetch
  const now = options.now ?? (() => new Date())

  return {
    async put(input: PutObjectInput): Promise<Result<StoredObject>> {
      if (input.key.trim() === '') {
        return err({
          code: STORAGE_ERROR_CODES.invalidObject,
          message: 'That upload is missing a storage key.',
        })
      }
      if (input.body.byteLength === 0) {
        return err({ code: STORAGE_ERROR_CODES.invalidObject, message: 'That file is empty.' })
      }

      const signed = signRequest(config, {
        method: 'PUT',
        key: input.key,
        now: now(),
        // A real payload hash, not UNSIGNED-PAYLOAD: the signature then covers the bytes, so
        // a corrupted upload is rejected by the service rather than stored as valid evidence.
        payloadHash: sha256Hex(input.body),
        extraHeaders: {
          'content-type': input.contentType,
          'content-length': String(input.body.byteLength),
          ...(input.cacheControl ? { 'cache-control': input.cacheControl } : {}),
        },
      })

      try {
        const response = await fetchImpl(signed.url, {
          method: 'PUT',
          headers: signed.headers,
          // A Uint8Array is a valid fetch body at runtime, but @types/node's BodyInit does not
          // accept it and `.buffer` widens to ArrayBufferLike (which may be a SharedArrayBuffer).
          // A Blob is assignable, wraps the same bytes, and needs no type assertion — the
          // content-length header above is already set from byteLength, so nothing is inferred
          // from the Blob itself.
          body: new Blob([input.body], { type: input.contentType }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (!response.ok) return unavailable('put', { status: response.status })
      } catch (cause) {
        return unavailable('put', cause)
      }

      return ok({
        key: input.key,
        contentType: input.contentType,
        byteSize: input.body.byteLength,
      })
    },

    async get(key: string): Promise<Result<{ body: Uint8Array; contentType: string }>> {
      const signed = signRequest(config, {
        method: 'GET',
        key,
        now: now(),
        payloadHash: sha256Hex(''),
      })

      try {
        const response = await fetchImpl(signed.url, {
          method: 'GET',
          headers: signed.headers,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (response.status === 404) {
          return err({
            code: STORAGE_ERROR_CODES.notFound,
            message: 'That file could not be found.',
          })
        }
        if (!response.ok) return unavailable('get', { status: response.status })

        const buffer = await response.arrayBuffer()
        return ok({
          body: new Uint8Array(buffer),
          contentType: response.headers.get('content-type') ?? 'application/octet-stream',
        })
      } catch (cause) {
        return unavailable('get', cause)
      }
    },

    async getSignedUrl(key: string, expiresInSeconds: number): Promise<Result<SignedUrl>> {
      // S3 caps presigned expiry at 7 days. A longer request is a caller bug, not a vendor
      // failure, so it is rejected rather than silently clamped.
      if (expiresInSeconds <= 0 || expiresInSeconds > 604_800) {
        return err({
          code: STORAGE_ERROR_CODES.invalidObject,
          message: 'That link expiry is out of range.',
        })
      }

      const issuedAt = now()
      // No network call: presigning is pure computation, which is why it stays fast enough to
      // run per-thumbnail on a route sheet.
      return ok({
        url: presignGet(config, { key, now: issuedAt, expiresInSeconds }),
        expiresAt: new Date(issuedAt.getTime() + expiresInSeconds * 1000),
      })
    },

    async delete(key: string): Promise<Result<{ key: string }>> {
      const signed = signRequest(config, {
        method: 'DELETE',
        key,
        now: now(),
        payloadHash: sha256Hex(''),
      })

      try {
        const response = await fetchImpl(signed.url, {
          method: 'DELETE',
          headers: signed.headers,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        // S3 returns 204 for a deleted object and 204 for one that was never there. Both are
        // success, which is what makes a retried delete safe.
        if (!response.ok && response.status !== 404) {
          return unavailable('delete', { status: response.status })
        }
      } catch (cause) {
        return unavailable('delete', cause)
      }

      return ok({ key })
    },

    async exists(key: string): Promise<Result<boolean>> {
      const signed = signRequest(config, {
        method: 'HEAD',
        key,
        now: now(),
        payloadHash: sha256Hex(''),
      })

      try {
        const response = await fetchImpl(signed.url, {
          method: 'HEAD',
          headers: signed.headers,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        })
        if (response.status === 404) return ok(false)
        if (!response.ok) return unavailable('exists', { status: response.status })
        return ok(true)
      } catch (cause) {
        return unavailable('exists', cause)
      }
    },
  }
}
