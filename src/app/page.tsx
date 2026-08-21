import { brand } from '@/config/brand'

export default function Home() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 p-8 font-sans">
      <h1 className="text-3xl font-semibold tracking-tight">{brand.name}</h1>
      <p className="text-sm text-neutral-600 dark:text-neutral-400">
        Field-service management. Scaffold only — no features yet.
      </p>
    </main>
  )
}
