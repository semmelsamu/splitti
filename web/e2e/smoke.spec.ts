import { expect, test } from '@playwright/test';

test('health endpoint answers', async ({ request }) => {
    // In 0.3 the sign of life is GET /up of the framework; it answers 200 without JSON.
    const response = await request.get('/up');
    expect(response.status()).toBe(200);
});

test('unknown API paths answer with a JSON 404, not with the app shell', async ({ request }) => {
    const response = await request.get('/api/does-not-exist');
    expect(response.status()).toBe(404);
    expect(response.headers()['content-type']).toContain('application/json');
});

test('the app shell loads', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Splitti' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});
