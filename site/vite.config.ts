import { pomukuVite } from '@lndrstrll/pomuku-config/vite'
import { defineConfig } from 'vite'

// the only things the page loads from elsewhere: its analytics, and the author's icon in the footer
// (www redirects to the bare domain, and both have to be allowed)
const analytics = 'https://relay.leandroestrella.com'

export default defineConfig(
  pomukuVite({
    root: import.meta.dirname,
    csp: { signIn: false, script: [analytics], connect: [analytics], img: ['https://www.leandroestrella.com', 'https://leandroestrella.com'] },
  }),
)
