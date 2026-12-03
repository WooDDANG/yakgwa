import prettier from "eslint-config-prettier";
import tseslint from "typescript-eslint";

export default [
  { ignores: ["dist/**", "src/generated/**"] },
  ...tseslint.configs.recommended,
  prettier,
];
