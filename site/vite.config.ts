import { pomukuVite } from '@lndrstrll/pomuku-config/vite'
import { defineConfig } from 'vite'

export default defineConfig(pomukuVite({ root: import.meta.dirname, readParent: true }))
