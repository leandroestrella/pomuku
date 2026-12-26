import type { UserConfig } from 'vite'
import type { PolicyOptions } from './csp.js'

export function pomukuVite(options?: { root?: string; readParent?: boolean; csp?: PolicyOptions | false }): UserConfig
