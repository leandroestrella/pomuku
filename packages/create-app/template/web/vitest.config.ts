import { pomukuVitest } from '@lndrstrll/pomuku-config/vitest'
import { defineConfig } from 'vitest/config'

export default defineConfig(pomukuVitest({ root: import.meta.dirname }))
