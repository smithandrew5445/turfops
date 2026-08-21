import { dirname } from 'path'
import { fileURLToPath } from 'url'
import { FlatCompat } from '@eslint/eslintrc'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const compat = new FlatCompat({ baseDirectory: __dirname })

// ADR-0001: layering is one-directional and enforced here, not by package boundaries.
//
//   app/ → actions/ → domain/ → db/
//                        ↓
//                    adapters/
//
// The load-bearing rule is that src/domain/ stays plain TypeScript: no React, no Next.js,
// no database, no vendor SDKs. That is what makes it unit-testable with no render and no
// connection, and what would let it survive a move off Next.js.
const DOMAIN_FORBIDDEN = [
  {
    group: ['next', 'next/*', 'react', 'react-dom', 'react/*', 'server-only', 'client-only'],
    message:
      'src/domain/ is plain TypeScript (ADR-0001). No framework imports — data in, data out.',
  },
  {
    group: ['@/app', '@/app/*', '@/components', '@/components/*'],
    message: 'src/domain/ must not import routes or React components (ADR-0001).',
  },
  {
    group: ['@/db', '@/db/*', '@/actions', '@/actions/*', '@/adapters', '@/adapters/*'],
    message:
      'src/domain/ takes data as arguments; the caller queries and calls vendors (ADR-0001).',
  },
  {
    // Relative escapes out of src/domain/ reach the same forbidden layers by another route.
    group: ['../app/*', '../../app/*', '../components/*', '../../components/*', '../db/*', '../../db/*', '../actions/*', '../../actions/*', '../adapters/*', '../../adapters/*'],
    message: 'Relative import escaping src/domain/ into an outer layer (ADR-0001).',
  },
]

const eslintConfig = [
  ...compat.extends('next/core-web-vitals', 'next/typescript'),
  {
    ignores: [
      'node_modules/**',
      '.next/**',
      'out/**',
      'build/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      'drizzle/**',
      'next-env.d.ts',
    ],
  },
  {
    files: ['src/domain/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: DOMAIN_FORBIDDEN }],
    },
  },
  {
    // src/lib is the only directory domain/ may import, so it must stay just as clean.
    files: ['src/lib/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['next', 'next/*', 'react', 'react-dom'],
              message:
                'src/lib/ is imported by src/domain/, so it must stay framework-free (ADR-0001).',
            },
            {
              group: ['@/app/*', '@/components/*', '@/db/*', '@/actions/*', '@/adapters/*', '@/domain/*'],
              message: 'src/lib/ is a leaf. It imports nothing from other layers (ADR-0001).',
            },
          ],
        },
      ],
    },
  },
  {
    // Components render; they never fetch. Data comes down as props from a Server Component.
    files: ['src/components/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@/db', '@/db/*', '@/adapters', '@/adapters/*'],
              message:
                'No data fetching or vendor calls in components. Pass data down from a Server Component.',
            },
          ],
        },
      ],
    },
  },
]

export default eslintConfig
