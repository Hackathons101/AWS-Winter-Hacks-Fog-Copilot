module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  plugins: ['@typescript-eslint'],
  ignorePatterns: ['dist', 'node_modules'],
  overrides: [
    {
      files: ['packages/contracts/**/*.ts'],
      rules: { 'no-restricted-imports': ['error', { patterns: ['@fog/*', '../../*', 'react*'] }] },
    },
    {
      files: ['packages/core/**/*.ts'],
      rules: { 'no-restricted-imports': ['error', { patterns: ['@fog/app', '../../app/*', 'react*', 'onnxruntime*'] }] },
    },
  ],
};