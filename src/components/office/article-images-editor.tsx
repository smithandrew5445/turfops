'use client'

import { Trash2, Upload } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { useRef, useState, useTransition } from 'react'

import { Button } from '@/components/ui/button'
import { MAX_ARTICLE_IMAGES } from '@/actions/info.schema'

// AUTHORING THE IMAGES ON ONE ARTICLE (TURF-049).
//
// 'use client' JUSTIFIED: this reads a `File` off an `<input type="file">` and posts multipart. There
// is no server equivalent of a file picker, and a plain form POST would lose the page's scroll position
// and the rest of the article editor's unsaved state.
//
// WHY A `fetch` TO A ROUTE HANDLER RATHER THAN A SERVER ACTION, which is ADR-0002's default: a Server
// Action body is capped at 1MB, and raising it means `serverActions.bodySizeLimit` in next.config.ts —
// a GLOBAL setting that would widen the ceiling for all the app's other write actions, none of which
// should accept 12MB. The photo endpoint already made this exact call and documents it at length.
//
// THE FIRST UPLOAD UI IN THIS PROJECT. `/api/photos` shipped in TURF-022 with no client at all, so
// there was no established pattern to follow here. Kept deliberately plain: one file input, one
// required description, one button, and a list with a remove control. No drag-and-drop zone, no
// client-side cropping, no progress bar for a 12MB post on shop wifi that finishes before it renders.

export type ArticleImageSummary = {
  id: string
  src: string
  altText: string
  width: number
  height: number
  sortOrder: number
}

export function ArticleImagesEditor({
  articleId,
  images,
}: {
  articleId: string
  images: readonly ArticleImageSummary[]
}) {
  const router = useRouter()
  const fileRef = useRef<HTMLInputElement>(null)
  const [altText, setAltText] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, startTransition] = useTransition()
  const [uploading, setUploading] = useState(false)

  const atCapacity = images.length >= MAX_ARTICLE_IMAGES

  async function upload() {
    setError(null)
    const file = fileRef.current?.files?.[0]
    if (file === undefined) {
      setError('Choose an image first.')
      return
    }
    // CHECKED HERE *AND* ON THE SERVER, and the server's is the one that matters — this is a courtesy
    // so an author is told before a 12MB upload rather than after it. `uploadInfoArticleImage` rejects
    // a blank description regardless, matching the not-blank check constraint.
    if (altText.trim() === '') {
      setError('Describe the image. A crew with no signal reads this instead of seeing it.')
      return
    }

    const body = new FormData()
    body.set('articleId', articleId)
    body.set('altText', altText)
    body.set('file', file)

    setUploading(true)
    try {
      const response = await fetch('/api/info-images', { method: 'POST', body })
      const payload = (await response.json()) as
        | { ok: true }
        | { ok: false; error: { message: string } }

      if (!payload.ok) {
        setError(payload.error.message)
        return
      }

      // Cleared only on success, so a failed upload keeps the description the author typed — retyping
      // it after a network blip is the kind of small insult that makes someone stop adding images.
      setAltText('')
      if (fileRef.current !== null) fileRef.current.value = ''
      startTransition(() => router.refresh())
    } catch {
      setError('That upload did not go through. Check the connection and try again.')
    } finally {
      setUploading(false)
    }
  }

  async function remove(id: string) {
    setError(null)
    try {
      const response = await fetch('/api/info-images', {
        method: 'DELETE',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id }),
      })
      const payload = (await response.json()) as
        | { ok: true }
        | { ok: false; error: { message: string } }
      if (!payload.ok) {
        setError(payload.error.message)
        return
      }
      startTransition(() => router.refresh())
    } catch {
      setError('That image could not be removed. Check the connection and try again.')
    }
  }

  return (
    <section aria-labelledby="article-images-heading" className="mt-8 max-w-2xl">
      <h2 id="article-images-heading" className="font-display text-lg font-bold text-ink">
        Images
      </h2>
      <p className="mt-1 text-sm text-ink-muted">
        Reference an image from the article body as{' '}
        <code className="rounded-sm bg-surface-sunken px-1 py-0.5 text-xs">[image:1]</code> on its own
        line. {MAX_ARTICLE_IMAGES} images maximum.{' '}
        {/* THE ONE PIECE OF AUTHORING ADVICE WORTH THE WORDS. `green-thumb` flagged that an owner will
            photograph a spec table and expect a crew to read it — and a photo of a printed table is
            unreadable at any width a tablet actually gets. Saying so once, here, is cheaper than the
            crew discovering it at a machine. */}
        <strong className="font-semibold text-ink">
          If a number matters, type it into the steps — a photo of a spec table cannot be read on a
          tablet.
        </strong>
      </p>

      {error === null ? null : (
        <div
          role="alert"
          aria-live="assertive"
          className="mt-3 rounded-md border border-danger/50 bg-danger-soft px-4 py-3 text-sm font-medium text-danger-ink"
        >
          {error}
        </div>
      )}

      {images.length === 0 ? (
        <p className="mt-4 rounded-md border border-dashed border-hairline-strong px-4 py-6 text-center text-sm text-ink-muted">
          No images yet.
        </p>
      ) : (
        <ol className="mt-4 space-y-3">
          {images.map((image) => (
            <li
              key={image.id}
              className="flex items-start gap-3 rounded-md border border-hairline bg-surface p-3"
            >
              {/* A PLAIN `<img>` HERE, not `next/image`, and only here. This is an author checking
                  which picture is which at thumbnail size; the reader uses `ArticleImage`, which is
                  where the aspect-ratio reservation and lazy loading matter. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={image.src}
                alt={image.altText}
                width={72}
                height={72}
                className="size-18 shrink-0 rounded-sm border border-hairline object-cover"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">
                  <code className="rounded-sm bg-surface-sunken px-1 py-0.5 text-xs">
                    [image:{image.sortOrder}]
                  </code>
                </p>
                <p className="mt-1 text-sm text-ink-muted">{image.altText}</p>
                <p className="mt-0.5 text-xs text-ink-subtle">
                  {image.width}×{image.height}
                </p>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => void remove(image.id)}
                disabled={busy}
              >
                <Trash2 aria-hidden="true" className="size-4" />
                <span className="sr-only">Remove {image.altText}</span>
              </Button>
            </li>
          ))}
        </ol>
      )}

      {atCapacity ? (
        <p className="mt-4 text-sm text-ink-muted">
          This article has all {MAX_ARTICLE_IMAGES} of its images. Remove one to add another.
        </p>
      ) : (
        <div className="mt-4 space-y-3 rounded-md border border-hairline bg-surface-sunken p-4">
          <div>
            <label
              htmlFor="article-image-file"
              className="block text-sm font-semibold text-ink"
            >
              Add an image
            </label>
            <input
              ref={fileRef}
              id="article-image-file"
              type="file"
              // NOT A SECURITY CONTROL, and worth saying so: `accept` is a file-picker filter the
              // browser applies as a convenience. The server sniffs magic bytes and never reads a
              // declared content type, which is the actual check.
              accept="image/jpeg,image/png,image/webp,image/heic"
              className="mt-1.5 block w-full text-sm text-ink file:mr-3 file:rounded-md file:border-0 file:bg-accent file:px-3 file:py-2 file:text-sm file:font-semibold file:text-accent-ink"
            />
          </div>

          <div>
            <label
              htmlFor="article-image-alt"
              className="block text-sm font-semibold text-ink"
            >
              What does it show? <span className="text-danger-ink">Required</span>
            </label>
            <input
              id="article-image-alt"
              type="text"
              value={altText}
              onChange={(event) => setAltText(event.target.value)}
              maxLength={300}
              placeholder="Grease point, left spindle, behind the pulley"
              className="mt-1.5 block w-full rounded-md border border-hairline bg-surface px-3 py-2 text-sm text-ink"
            />
            <p className="mt-1 text-xs text-ink-subtle">
              A crew with no signal reads this instead of seeing the picture.
            </p>
          </div>

          <Button type="button" variant="primary" onClick={() => void upload()} disabled={uploading || busy}>
            <Upload aria-hidden="true" className="size-4" />
            {uploading ? 'Uploading…' : 'Upload image'}
          </Button>
        </div>
      )}
    </section>
  )
}
