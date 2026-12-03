import { defineConfig } from 'tsdown'

export default defineConfig({
  entry: ['src/index.tsx', 'src/chat.tsx'],
  format: 'esm',
  platform: 'neutral',
  unbundle: true,
  dts: true,
  sourcemap: true,
  clean: true,
  // Ship the stylesheet the `./styles.css` export points at (publishConfig →
  // ./dist/onboarding.css), matching @tanstack/cms-ui-react.
  copy: [{ from: 'src/onboarding.css', to: 'dist' }],
})
