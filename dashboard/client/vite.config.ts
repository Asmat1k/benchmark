import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    rolldownOptions: {
      // Ignore redundant React client boundaries in this browser-only bundle.
      onwarn(warning, warn) {
        if (
          warning.code === 'MODULE_LEVEL_DIRECTIVE' &&
          warning.id?.includes('/node_modules/') &&
          warning.message.includes('"use client"')
        ) {
          return
        }
        warn(warning)
      },
    },
  },
})
