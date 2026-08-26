import { createS3FileStore, s3ConfigFromEnv } from '@/adapters/storage/s3'

// A ONE-OFF CREDENTIAL SCOPE PROBE, kept because it will be needed again.
//
// "Does this R2 key pair have WRITE access to this bucket" is a question that cost real time to
// answer twice: once when the `.env.admin` token turned out to be read-only (every `r2 object put`
// returned 403 while reads succeeded, so the credential looked fine), and once when a newly minted
// key pair had to be distinguished from the one already in `.env`.
//
// It writes one small object to a `_probe/` key and deletes it again, so it proves BOTH verbs
// against the bucket the app would actually use. Reads alone are not evidence: the failure mode that
// blocks TURF-044 is a credential that can read and cannot write.
//
// Run it with the credentials under test in the environment, e.g.
//   S3_BUCKET=turfops-demo-photos S3_ACCESS_KEY_ID=... S3_SECRET_ACCESS_KEY=... \
//     npx tsx scripts/probe-r2-scope.ts
//
// NOTE ON THE BUCKET LOCK (TURF-043): `turfops-photos` has a 120-day lock rule, so DELETE there
// returns 409 by design. A 409 on delete against that bucket is the lock working, not a scope
// problem — TURF-058 records the same surprise in an integration test.
const PROBE_KEY = '_probe/write-scope-check.txt'

async function main(): Promise<void> {
  const config = s3ConfigFromEnv()
  const store = createS3FileStore(config)
  console.log(`bucket: ${config.bucket}`)

  const put = await store.put({
    key: PROBE_KEY,
    body: new TextEncoder().encode('probe'),
    contentType: 'text/plain',
  })
  console.log(`WRITE:  ${put.ok ? 'OK' : `FAILED ${JSON.stringify(put.error)}`}`)
  if (!put.ok) {
    process.exitCode = 1
    return
  }

  const removed = await store.delete(PROBE_KEY)
  // Reported rather than fatal: a locked bucket refuses deletes by design, and that is still a
  // credential with the write scope this probe exists to confirm.
  console.log(`DELETE: ${removed.ok ? 'OK' : `FAILED ${JSON.stringify(removed.error)}`}`)
}

// `void main()` rather than a top-level await: tsx compiles this to CJS, where top-level await is
// ERR_REQUIRE_ASYNC_MODULE. The other scripts in this directory do the same.
void main()
