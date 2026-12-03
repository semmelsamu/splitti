import { expect, test } from '@playwright/test';

test('the server answers the liveness probe', async ({ request }) => {
    const response = await request.get('/up');
    expect(response.status()).toBe(200);
});

test('unknown API paths answer with JSON, not with the app', async ({ request }) => {
    for (const path of ['/api/v1/gibt-es-nicht', '/api/gibt-es-nicht']) {
        const response = await request.get(path);
        expect(response.status()).toBe(404);
        expect(await response.json()).toEqual({
            error: 'not_found',
            message: 'Diesen Endpunkt gibt es nicht.',
        });
    }
});

test('every app path gets the app, without cookies', async ({ request }) => {
    const response = await request.get('/g/abc/scan');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/html');
    expect(response.headers()['set-cookie']).toBeUndefined();
});
