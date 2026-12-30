export * as Wildcard from "./wildcard.js"

/**
 * Whether `input` matches a permission pattern, as core matches the rules of a permission check. This is a private
 * copy of `match` in `packages/core/src/util/wildcard.ts`: this package cannot import core, and the rule it picks for
 * a browser call must be the rule core would pick. Port a change to that file here; `test/wildcard.test.ts` pins
 * the cases.
 *
 * Core ignores case on Windows by reading the platform itself. Here the caller says so: pass `ignoreCase` as true
 * when the server runs on Windows.
 */
export function match(input: string, pattern: string, ignoreCase: boolean) {
  if (pattern === "*") return true
  const text = input.includes("\\") ? input.replaceAll("\\", "/") : input
  const pat = pattern.includes("\\") ? pattern.replaceAll("\\", "/") : pattern
  // A trailing " *" also matches the bare prefix without trailing arguments, matching `( .*)?`.
  if (pat.endsWith(" *")) return matchGlob(text, pat.slice(0, -2), ignoreCase) || matchGlob(text, pat, ignoreCase)
  return matchGlob(text, pat, ignoreCase)
}

// ECMA-262 non-unicode RegExp `/i` Canonicalize: fold each UTF-16 code unit independently so context-sensitive
// lowercasing (e.g. Greek final sigma `Σ`) and length-changing folds (e.g. `İ`) cannot drift from `/si`.
function fold(code: number) {
  if (code < 128) return code >= 97 && code <= 122 ? code - 32 : code
  const upper = String.fromCharCode(code).toUpperCase()
  if (upper.length !== 1) return code
  const next = upper.charCodeAt(0)
  return next < 128 ? code : next
}

// Two-pointer wildcard match over UTF-16 code units (`*` = any run including newlines, `?` = any single unit).
// Runs in O(N * M) worst case with no regex compilation or exponential backtracking.
function matchGlob(text: string, pattern: string, ignoreCase: boolean) {
  let ti = 0
  let pi = 0
  let star = -1
  let retry = 0
  while (ti < text.length) {
    if (pi < pattern.length) {
      const pc = pattern.charCodeAt(pi)
      if (pc === 42) {
        star = pi++
        retry = ti
        continue
      }
      const tc = text.charCodeAt(ti)
      if (pc === 63 || pc === tc || (ignoreCase && fold(pc) === fold(tc))) {
        pi++
        ti++
        continue
      }
    }
    if (star === -1) return false
    pi = star + 1
    ti = ++retry
  }
  while (pi < pattern.length && pattern.charCodeAt(pi) === 42) pi++
  return pi === pattern.length
}
