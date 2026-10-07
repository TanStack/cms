import { defineConfig } from 'kiira-core'

export default defineConfig({
  include: ['docs/**/*.md'],
  tsconfig: 'tsconfig.docs.json',
  exclude: ['docs/reference/**', 'docs/superpowers/**'],
  defaultValidate: 'none',
  languages: ['ts', 'tsx', 'js', 'jsx'],
  overrides: [
    {
      include: ['docs/**/*.md'],
      jsx: 'react-jsx',
      jsxImportSource: 'react',
      noImplicitReturns: false,
    },
  ],
})
