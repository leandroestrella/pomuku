/**
 * Entry point. On cpanel, passenger loads the bundled copy of this file and
 * intercepts `listen()`, so the port only matters when running locally.
 */
import { serve } from '@hono/node-server'
import { app, markReady } from './app.js'

const port = Number(process.env.PORT) || 3000

serve({ fetch: app.fetch, port }, (info) => {
  markReady()
  console.log(`host check listening on ${info.port}, pid ${process.pid}, node ${process.version}`)
})
