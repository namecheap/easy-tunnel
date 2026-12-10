'use strict';

const js = require('@eslint/js');
const globals = require('globals');
const prettier = require('eslint-config-prettier');

module.exports = [
  { ignores: ['coverage/', 'fixtures/', 'node_modules/'] },
  js.configs.recommended,
  {
    files: ['**/*.js'],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
    rules: {
      'no-unused-vars': 'error',
      'no-shadow': 'error',
      'consistent-return': 'error',
      eqeqeq: 'error',
      'no-var': 'error',
      'prefer-const': 'error',
      'no-throw-literal': 'error',
      'no-useless-catch': 'error',
    },
  },
  {
    files: ['test/**/*.js', 'easyTunnel.spec.js'],
    languageOptions: { globals: { ...globals.mocha } },
  },
  // Last, so that it turns off the rules that clash with Prettier.
  prettier,
];
