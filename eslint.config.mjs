import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/dist/**', '**/coverage/**', '**/artifacts/**'] },
  {
    files: ['**/*.{ts,tsx}'],
    extends: tseslint.configs.recommended
  }
);
