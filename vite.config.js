import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // Relative asset paths so the build works on GitHub Pages
  // (served from /Irepo-Estate/) as well as at a domain root.
  base: './',
  plugins: [react()],
  build: {
    rolldownOptions: {
      output: {
        // Keep third-party libraries in their own chunks so browsers can
        // cache them across app releases.
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
            { name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ },
            { name: 'vendor', test: /node_modules[\\/]/ },
          ],
        },
      },
    },
  },
})
