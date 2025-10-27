import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Vite configuration for the Dr. Atlas Practice Qs app.  This sets up the
// React plugin so that JSX files compile correctly.  We don't specify
// additional options here because the defaults work well for this project.
export default defineConfig({
  plugins: [react()],
});