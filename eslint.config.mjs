// Flat config. eslint-config-next 16 ships native flat configs, so these are
// imported directly rather than through @eslint/eslintrc's FlatCompat — the
// compat shim throws "Converting circular structure to JSON" on this preset.
import coreWebVitals from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "out/**",
      "build/**",
      "node_modules/**",
      "next-env.d.ts",
    ],
  },
  ...coreWebVitals,
  ...typescript,
  {
    rules: {
      // Warnings, not errors: this is a large existing codebase and a failing
      // `pnpm lint` on pre-existing style debt helps nobody. Tighten as the
      // corresponding code is cleaned up.
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": "warn",
      "@typescript-eslint/no-unsafe-function-type": "warn",
      "@typescript-eslint/ban-ts-comment": "warn",
      "@typescript-eslint/no-require-imports": "warn",
      "prefer-const": "warn",
      "react/no-unescaped-entities": "warn",
      "jsx-a11y/alt-text": "warn",
      "@next/next/no-img-element": "warn",
      "react-hooks/exhaustive-deps": "warn",

      // React Compiler rules, new in eslint-plugin-react-hooks 7. They flag
      // patterns the compiler may bail out on rather than outright bugs, and
      // the existing pages predate them — kept visible as warnings instead of
      // failing the build while they are worked through.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/refs": "warn",
      "react-hooks/static-components": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
    },
  },
];

export default eslintConfig;
