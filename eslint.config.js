// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');
const jestPlugin = require('eslint-plugin-jest');

const jestRecommended = jestPlugin.configs['flat/recommended'];

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'android/*', 'ios/*', 'lcnwebsite/*', 'node_modules/*'],
  },
  {
    files: ['eslint.config.js'],
    languageOptions: {
      globals: { __dirname: 'readonly' },
    },
  },
  // Type-aware rules: these need the TS program, so they only run on .ts/.tsx.
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: __dirname,
      },
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      // RN handlers (onPress etc.) are allowed to return a promise.
      '@typescript-eslint/no-misused-promises': [
        'error',
        { checksVoidReturn: { attributes: false } },
      ],
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/require-await': 'warn',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'warn',
      // Keep the baseline at zero `any` and explicit type-only imports (erased
      // at build, so no runtime require cycles in Metro).
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
      ],
      'react-hooks/exhaustive-deps': 'error',
      // Tier 1 JSX rules: unstable nested components, leaked renders, and
      // context values rebuilt every render.
      'react/no-unstable-nested-components': 'error',
      'react/jsx-no-leaked-render': 'error',
      'react/jsx-no-constructed-context-values': 'error',
    },
  },
  // Test mocks commonly implement async APIs without awaiting anything.
  // Must come after the type-aware block, which re-enables the rule.
  {
    files: ['**/*.test.{ts,tsx}'],
    ...jestRecommended,
    rules: {
      ...jestRecommended.rules,
      '@typescript-eslint/require-await': 'off',
    },
  },
]);
