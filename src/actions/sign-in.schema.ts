import { z } from 'zod'

// The sign-in Action's input contract. A Server Action is a public endpoint (ADR-0002), and
// this one is reachable BEFORE authentication — it is the most exposed surface in the app. So
// it parses, and the parsed type is the only thing that reaches Better Auth.
//
// WHY A SCHEMA AT ALL, when src/app/api/auth/[...all]/route.ts deliberately has none: that
// handler declares no contract, it forwards the request unread to the library, which validates
// its own endpoints. This Action DOES declare a contract — two named form fields — so it owns
// validating them (src/auth/README.md § step 3, point 3).

/**
 * Deliberately permissive on shape, strict on presence.
 *
 * `z.email()` (Zod 4's top-level form; `z.string().email()` is deprecated) is the ONLY format
 * check, and it exists to catch a typo before a network round trip — not to decide whether the
 * address is real. An address that parses but does not exist must reach the API and come back
 * with the same generic failure as a wrong password, or the form itself becomes an account
 * oracle: "that's not a valid email" versus "invalid email or password" is the exact
 * distinction docs/security-baseline.md forbids.
 *
 * NO length ceiling, NO character class, NO complexity rule on the password. Those belong on
 * password CREATION, never on entry: rejecting a correct password for its shape locks a user
 * out of their own account, and a rule stricter than the stored password's is unrecoverable.
 * The lower bound is 1 — "you left it blank" is not an account oracle, it is a fact about the
 * form the user can see for themselves.
 */
export const signInSchema = z.object({
  email: z
    .string()
    .trim()
    // Case-insensitive by storage convention: a gloved thumb on a tablet autocapitalises the
    // first letter, and the seeded addresses are lowercase.
    .toLowerCase()
    .min(1, 'Enter your email address.')
    .pipe(z.email('That does not look like an email address.')),
  password: z.string().min(1, 'Enter your password.'),
})

export type SignInInput = z.infer<typeof signInSchema>

// ADR-0003 § 1: an expected failure is a RETURN VALUE, not a throw. A wrong password is the most
// expected failure in the app, so it comes back as `Result`'s error branch and the form is forced
// by the type to handle it.
//
// Two distinguishable codes, and only two. The split is by WHAT THE USER SHOULD DO — retype, or
// wait — never by which half of the credential was wrong.
//
// DECLARED HERE RATHER THAN IN ./sign-in.ts because that file is `'use server'`, and such a
// module may export ONLY async functions. A const object there is a request-time crash: `A "use
// server" file can only export async functions, found object`. This file is the natural home
// anyway — it is the module the form may import freely without pulling a server Action's graph.
export const SIGN_IN_ERROR_CODES = {
  failed: 'SIGN_IN_FAILED',
  rateLimited: 'SIGN_IN_RATE_LIMITED',
} as const
