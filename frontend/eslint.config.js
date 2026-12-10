/**
 * Reporting, not blocking, for now.
 *
 * The reason this exists is narrow and worth stating: the refactor ahead moves
 * effects across file boundaries by the dozen, and react-hooks/exhaustive-deps
 * is the only thing in this project that will notice a dependency array left
 * behind by a move. Nothing else here reads a hook's closure for a living.
 *
 * So the rules are the two hook rules and very little else. Style is not
 * enforced: this codebase has a voice, and a linter arguing with it every save
 * would be a worse trade than the inconsistencies it would catch. Existing
 * violations are left visible rather than suppressed, and get fixed as their
 * file is refactored, which is why CI runs this without --max-warnings.
 */
import js from '@eslint/js'
import globals from 'globals'
import react from 'eslint-plugin-react'
import reactHooks from 'eslint-plugin-react-hooks'

export default [
  // The two .ts files are left to tsc rather than parsed here: adding a
  // TypeScript parser to lint two files it would only report style on is more
  // machinery than the files are worth, and `npm run typecheck` reads them
  // properly, which espree could not do anyway.
  { ignores: ['dist/**', 'node_modules/**', 'public/**', '**/*.ts'] },

  js.configs.recommended,

  {
    files: ['**/*.{js,jsx,mjs}'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'module',
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: { react, 'react-hooks': reactHooks },
    settings: { react: { version: 'detect' } },
    rules: {
      // Without this, every component imported for use in JSX reads as unused,
      // the rule that marks a JSX tag as a reference to its identifier is not on
      // by default outside the plugin's own preset.
      'react/jsx-uses-vars': 'error',

      // The two that matter.
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',

      // The window methods a missing import quietly turns into.
      //
      // `moveBy` is why this exists. lib/drawings exports one; useChartPointer
      // called it without importing it, and the name resolved to
      // window.moveBy, which tries to move the browser window, returns
      // undefined, and so handed the drawing store an undefined drawing on
      // every mousemove of a drag. A ReferenceError would have said so on the
      // first drag; a global that happens to exist said nothing, and neither
      // did the linter, because window is in scope here.
      //
      // These four and no more: they are names this project is far likelier to
      // mean as its own function than as the browser's, and none of them is
      // something a chart in a tab has any business calling.
      'no-restricted-globals': ['error',
        ...['moveBy', 'moveTo', 'resizeBy', 'resizeTo'].map((name) => ({
          name,
          message: `${name} here is window.${name}. Import the one you meant.`,
        })),
      ],

      // Caught by the compiler in Go and by nothing at all here.
      'no-unused-vars': ['warn', {
        argsIgnorePattern: '^_',
        varsIgnorePattern: '^_',
        // A caught error nobody reads is a deliberate shape in this codebase,
        // `catch {}` around a fetch that is allowed to fail.
        caughtErrors: 'none',
      }],

      // Off deliberately. The first is what JSX is; the second and third are
      // style opinions this project has already settled its own way.
      'react/prop-types': 'off',
      'react/react-in-jsx-scope': 'off',
      'react/no-unescaped-entities': 'off',
    },
  },

  {
    files: ['test/**/*.{js,mjs,jsx}'],
    languageOptions: { globals: { ...globals.node } },
  },
]
