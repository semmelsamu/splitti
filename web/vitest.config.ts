import { defineConfig } from 'vitest/config';

// Unit tests of the app's own logic (draft, colours). The browser tests under
// e2e/ belong to Playwright.
export default defineConfig({
    test: {
        include: ['tests/unit/**/*.test.ts'],
    },
});
