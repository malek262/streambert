import js from "@eslint/js";
import globals from "globals";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";

export default [
  {
    ignores: [
      "dist/**",
      "build/**",
      "node_modules/**",
      "release/**",
      "screenshots/**",
      "public/**",
      "src/ipc/arabicParsers.js",
      // Vendored, minified third-party code.
      "tv/vendor/**",
    ],
  },
  js.configs.recommended,
  {
    files: ["**/*.{js,jsx,mjs,cjs}"],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
      globals: { ...globals.browser, ...globals.node },
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    settings: { react: { version: "18.3" } },
    plugins: { react, "react-hooks": reactHooks },
    rules: {
      ...react.configs.flat.recommended.rules,
      ...reactHooks.configs.recommended.rules,
      // The codebase predates the lint gate: these are warnings, not failures.
      "no-unused-vars": ["warn", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
      "no-empty": ["warn", { allowEmptyCatch: true }],
      "react/prop-types": "off",
      // Electron's <webview> attributes are not HTML attributes.
      "react/no-unknown-property": [
        "error",
        {
          ignore: [
            "useragent",
            "partition",
            "allowpopups",
            "allowfullscreen",
            "webpreferences",
            "disablewebsecurity",
            "nodeintegration",
            "preload",
            "httpreferrer",
            "disableblinkfeatures",
            "enableblinkfeatures",
          ],
        },
      ],
      "react/react-in-jsx-scope": "off",
      "no-undef": "error",
      "no-dupe-keys": "error",
      "no-unreachable": "error",
      "no-const-assign": "error",
      "no-redeclare": "error",
    },
  },
  {
    files: ["src/ipc/**/*.js", "index.js", "preload.js", "popout-preload.js"],
    languageOptions: { sourceType: "commonjs" },
  },
  {
    files: ["test/**/*.mjs"],
    languageOptions: { sourceType: "module" },
  },
];
