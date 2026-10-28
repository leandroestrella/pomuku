/** pomuku's version: the template's packages are all this one. */
export const version: string

/** What a folder's name becomes as the app's name: `Tide Pool` → `tide-pool`. */
export function nameOf(folder: string): string

/** Makes a new app in `target`, which must not exist or be empty; named after the folder unless `name` is given. */
export function createApp(options: { target: string; name?: string }): { target: string; name: string }
