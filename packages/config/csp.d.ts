import type { Plugin } from 'vite'

/** What a page loads besides itself, its backend and google's sign-in. Each entry is an address, or a scheme such as `https:`. */
export interface PolicyOptions {
  /** Whether the page signs people in with google; true unless told otherwise. */
  signIn?: boolean
  script?: string[]
  style?: string[]
  /** `https:` for an app that shows images from anywhere. */
  img?: string[]
  font?: string[]
  /** Addresses the page's scripts may talk to. The backend's is added by itself, from `VITE_API_URL`. */
  connect?: string[]
  frame?: string[]
  /** Lets the page compile webassembly. */
  wasm?: boolean
}

/** The policy itself, as text: `api` is the backend's address, `inline` what's in each of the page's inline scripts. */
export function policy(options?: PolicyOptions & { api?: string; inline?: string[] }): string

/** Writes the policy into the page `vite build` makes. */
export function contentSecurityPolicy(options?: PolicyOptions): Plugin
