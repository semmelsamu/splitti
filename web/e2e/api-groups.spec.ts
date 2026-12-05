import { expect, test } from '@playwright/test';
import sharp from 'sharp';

import { as, createGroup } from './helpers/api';

/** A photo in landscape format, as a phone would send it. */
function photo(background = '#2e7d32'): Promise<Buffer> {
    return sharp({ create: { width: 800, height: 600, channels: 3, background } })
        .jpeg()
        .toBuffer();
}

test.describe('groups API', () => {
    test('creates a group and returns it under its token', async ({ request }) => {
        const { token, memberId } = await createGroup(request, 'Flat', ['Samu', 'Karl', 'Rosi']);
        expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);

        const response = await request.get(`/api/v1/groups/${token}`);
        expect(response.status()).toBe(200);
        const body = await response.json();
        expect(body.group.name).toBe('Flat');
        expect(body.members.map((m: { name: string }) => m.name)).toEqual(['Samu', 'Karl', 'Rosi']);
        expect(body.members[0].id).toBe(memberId);
        expect(body.members.every((m: { active: boolean }) => m.active)).toBe(true);
        // Nothing has been paid yet: everybody is even.
        expect(body.balances.map((b: { cents: number }) => b.cents)).toEqual([0, 0, 0]);
    });

    test('gives every group its own long random token', async ({ request }) => {
        const first = await createGroup(request);
        const second = await createGroup(request);
        expect(first.token).not.toBe(second.token);
    });

    test('rejects a group without a name or without the own name, with a message', async ({
        request,
    }) => {
        const noName = await request.post('/api/v1/groups', {
            data: { name: ' ', ownName: 'Samu' },
        });
        expect(noName.status()).toBe(400);
        expect((await noName.json()).message).toBe('The group name is missing.');

        const noOwnName = await request.post('/api/v1/groups', { data: { name: 'Flat' } });
        expect(noOwnName.status()).toBe(400);
        expect((await noOwnName.json()).message).toBe('Your name is missing.');
    });

    test('rejects the same name twice in a new group', async ({ request }) => {
        const response = await request.post('/api/v1/groups', {
            data: { name: 'Flat', ownName: 'Samu', members: ['Karl', 'karl'] },
        });
        expect(response.status()).toBe(400);
        expect((await response.json()).message).toContain('appears twice');
    });

    test('answers an unknown token with 404', async ({ request }) => {
        const response = await request.get('/api/v1/groups/does-not-exist');
        expect(response.status()).toBe(404);
        expect((await response.json()).error).toBe('not_found');
    });

    test('renames a group', async ({ request }) => {
        const { token, memberId } = await createGroup(request);
        const response = await request.patch(`/api/v1/groups/${token}`, {
            data: { name: 'Villa Kunterbunt' },
            headers: as(memberId),
        });
        expect(response.status()).toBe(200);
        expect((await (await request.get(`/api/v1/groups/${token}`)).json()).group.name).toBe(
            'Villa Kunterbunt',
        );
    });

    test('adds a member', async ({ request }) => {
        const { token, memberId } = await createGroup(request, 'Flat', ['Samu']);
        const response = await request.post(`/api/v1/groups/${token}/members`, {
            data: { name: 'Karl' },
            headers: as(memberId),
        });
        expect(response.status()).toBe(201);
        const { member } = await response.json();
        expect(member).toMatchObject({ name: 'Karl', active: true });
        expect(member.color).toMatch(/^#[0-9a-f]{6}$/);
    });

    test('rejects a member whose name is already taken', async ({ request }) => {
        const { token } = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        const response = await request.post(`/api/v1/groups/${token}/members`, {
            data: { name: 'karl' },
        });
        expect(response.status()).toBe(400);
        expect((await response.json()).message).toBe('“karl” is already in the group.');
    });

    test('renames a member', async ({ request }) => {
        const { token, ids } = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        const response = await request.patch(`/api/v1/groups/${token}/members/${ids.Karl}`, {
            data: { name: 'Karl-Heinz' },
        });
        expect(response.status()).toBe(200);
        expect((await response.json()).member.name).toBe('Karl-Heinz');
    });

    test('changes the color of a member to one of the palette and logs it', async ({ request }) => {
        const { token, memberId, ids } = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        const response = await request.patch(`/api/v1/groups/${token}/members/${ids.Karl}`, {
            data: { color: '#b91c1c' },
            headers: as(memberId),
        });
        expect(response.status()).toBe(200);
        expect((await response.json()).member.color).toBe('#b91c1c');

        const group = await (await request.get(`/api/v1/groups/${token}`)).json();
        const karl = group.members.find((m: { name: string }) => m.name === 'Karl');
        expect(karl.color).toBe('#b91c1c');

        const log = await (await request.get(`/api/v1/groups/${token}/changes`)).json();
        const entry = log.changes.find((change: { summary: string }) =>
            change.summary.includes('color'),
        );
        expect(entry).toMatchObject({
            memberId,
            summary: 'changed the color of “Karl” to Red',
        });
    });

    test('rejects a color that is not in the palette', async ({ request }) => {
        const { token, ids } = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        for (const color of ['#123456', 'red', 'url(https://example.org/x)', '', 7]) {
            const response = await request.patch(`/api/v1/groups/${token}/members/${ids.Karl}`, {
                data: { color },
            });
            expect(response.status(), String(color)).toBe(400);
            expect((await response.json()).message).toBe('This color is not available.');
        }
        const group = await (await request.get(`/api/v1/groups/${token}`)).json();
        const karl = group.members.find((m: { name: string }) => m.name === 'Karl');
        expect(karl.color).toBe('#b45309');
    });

    test('gives a new member a color nobody in the group has yet', async ({ request }) => {
        const { token, ids } = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        // Samu takes the color that would be next in turn.
        await request.patch(`/api/v1/groups/${token}/members/${ids.Samu}`, {
            data: { color: '#047857' },
        });
        const added = await request.post(`/api/v1/groups/${token}/members`, {
            data: { name: 'Rosi' },
        });
        expect((await added.json()).member.color).toBe('#1d4ed8');
    });

    test('removing a member without entries deletes it', async ({ request }) => {
        const { token, memberId, ids } = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        const response = await request.patch(`/api/v1/groups/${token}/members/${ids.Karl}`, {
            data: { active: false },
            headers: as(memberId),
        });
        expect(response.status()).toBe(200);
        expect((await response.json()).member).toBeNull();
        const group = await (await request.get(`/api/v1/groups/${token}`)).json();
        expect(group.members.map((m: { name: string }) => m.name)).toEqual(['Samu']);
    });

    test('removing a member with entries only deactivates it, and it can come back', async ({
        request,
    }) => {
        // The creator has an entry in the change log ("created the group").
        const { token, memberId, ids } = await createGroup(request, 'Flat', ['Samu', 'Karl']);
        const removed = await request.patch(`/api/v1/groups/${token}/members/${memberId}`, {
            data: { active: false },
            headers: as(ids.Karl as number),
        });
        expect((await removed.json()).member).toMatchObject({ name: 'Samu', active: false });

        // Adding the same name again takes the old member back instead of creating a twin.
        const back = await request.post(`/api/v1/groups/${token}/members`, {
            data: { name: 'Samu' },
        });
        expect(back.status()).toBe(201);
        expect((await back.json()).member).toMatchObject({ id: memberId, active: true });
    });

    test('does not let one group touch the members of another', async ({ request }) => {
        const mine = await createGroup(request, 'Meine', ['Samu', 'Karl']);
        const other = await createGroup(request, 'Andere', ['Eve']);

        const rename = await request.patch(
            `/api/v1/groups/${other.token}/members/${mine.ids.Karl}`,
            {
                data: { name: 'Hijacked' },
            },
        );
        expect(rename.status()).toBe(404);

        const remove = await request.patch(
            `/api/v1/groups/${other.token}/members/${mine.ids.Karl}`,
            {
                data: { active: false },
            },
        );
        expect(remove.status()).toBe(404);

        const recolor = await request.patch(
            `/api/v1/groups/${other.token}/members/${mine.ids.Karl}`,
            {
                data: { color: '#b91c1c' },
            },
        );
        expect(recolor.status()).toBe(404);

        const group = await (await request.get(`/api/v1/groups/${mine.token}`)).json();
        expect(group.members.map((m: { name: string }) => m.name)).toEqual(['Samu', 'Karl']);
    });

    test('ignores an actor header that names a member of another group', async ({ request }) => {
        const mine = await createGroup(request, 'Meine', ['Samu']);
        const other = await createGroup(request, 'Andere', ['Eve']);
        const response = await request.patch(`/api/v1/groups/${mine.token}`, {
            data: { name: 'Renamed' },
            headers: as(other.memberId),
        });
        // The rename itself is allowed (the token is the credential) …
        expect(response.status()).toBe(200);
    });

    test('a new group has no picture', async ({ request }) => {
        const { token } = await createGroup(request);
        expect(
            (await (await request.get(`/api/v1/groups/${token}`)).json()).group.image,
        ).toBeNull();
        const response = await request.get(`/api/v1/groups/${token}/image`);
        expect(response.status()).toBe(404);
        expect((await response.json()).message).toBe('This group has no picture.');
    });

    test('sets a group picture, serves it as a square, and logs it', async ({ request }) => {
        const { token, memberId } = await createGroup(request);
        const response = await request.put(`/api/v1/groups/${token}/image`, {
            data: await photo(),
            headers: { ...as(memberId), 'Content-Type': 'image/jpeg' },
        });
        expect(response.status(), await response.text()).toBe(200);
        const { image } = (await response.json()).group;
        expect(image).toMatch(/^[0-9a-f-]{36}$/);
        expect((await (await request.get(`/api/v1/groups/${token}`)).json()).group.image).toBe(
            image,
        );

        // With its handle in the address the picture may be kept for good.
        const picture = await request.get(`/api/v1/groups/${token}/image?v=${image}`);
        expect(picture.status()).toBe(200);
        expect(picture.headers()['content-type']).toBe('image/jpeg');
        expect(picture.headers()['cache-control']).toContain('immutable');
        const meta = await sharp(await picture.body()).metadata();
        expect([meta.width, meta.height]).toEqual([512, 512]);
        // Without the handle the address is not a fixed picture.
        const loose = await request.get(`/api/v1/groups/${token}/image`);
        expect(loose.status()).toBe(200);
        expect(loose.headers()['cache-control']).toBe('no-cache');

        const { changes } = await (await request.get(`/api/v1/groups/${token}/changes`)).json();
        expect(changes[0]).toMatchObject({
            memberId,
            entity: 'group',
            action: 'image_set',
            summary: 'changed the group picture',
        });
    });

    test('a new picture replaces the old one under a new handle', async ({ request }) => {
        const { token, memberId } = await createGroup(request);
        const put = async (background: string) =>
            (
                await (
                    await request.put(`/api/v1/groups/${token}/image`, {
                        data: await photo(background),
                        headers: { ...as(memberId), 'Content-Type': 'image/jpeg' },
                    })
                ).json()
            ).group.image as string;
        const first = await put('#c62828');
        const second = await put('#1565c0');
        expect(second).not.toBe(first);

        // The address with the old handle no longer shows a fixed picture. It shows the new one.
        const stale = await request.get(`/api/v1/groups/${token}/image?v=${first}`);
        expect(stale.headers()['cache-control']).toBe('no-cache');
        const { data } = await sharp(await stale.body())
            .raw()
            .toBuffer({ resolveWithObject: true });
        expect(data[2]).toBeGreaterThan(data[0] as number); // blue, not red
    });

    test('removes the group picture and logs it', async ({ request }) => {
        const { token, memberId } = await createGroup(request);
        await request.put(`/api/v1/groups/${token}/image`, {
            data: await photo(),
            headers: { ...as(memberId), 'Content-Type': 'image/jpeg' },
        });
        const response = await request.delete(`/api/v1/groups/${token}/image`, {
            headers: as(memberId),
        });
        expect(response.status()).toBe(200);
        expect((await response.json()).group.image).toBeNull();
        expect((await request.get(`/api/v1/groups/${token}/image`)).status()).toBe(404);

        const { changes } = await (await request.get(`/api/v1/groups/${token}/changes`)).json();
        expect(changes[0]).toMatchObject({ summary: 'removed the group picture' });
        // Removing what is not there changes nothing and logs nothing.
        await request.delete(`/api/v1/groups/${token}/image`, { headers: as(memberId) });
        const again = await (await request.get(`/api/v1/groups/${token}/changes`)).json();
        expect(again.changes).toHaveLength(changes.length);
    });

    test('rejects a group picture that is no picture or empty, with a message', async ({
        request,
    }) => {
        const { token } = await createGroup(request);
        const text = await request.put(`/api/v1/groups/${token}/image`, {
            data: Buffer.from('not a picture'),
            headers: { 'Content-Type': 'image/jpeg' },
        });
        expect(text.status()).toBe(400);
        expect((await text.json()).message).toBe(
            'Splitti cannot read this picture. Please choose a JPEG or PNG picture.',
        );
        const empty = await request.put(`/api/v1/groups/${token}/image`, {
            data: Buffer.alloc(0),
            headers: { 'Content-Type': 'image/jpeg' },
        });
        expect(empty.status()).toBe(400);
        expect((await empty.json()).message).toBe('The request contains no picture.');
        expect(
            (await (await request.get(`/api/v1/groups/${token}`)).json()).group.image,
        ).toBeNull();
    });

    test('the picture of one group is not reachable through another', async ({ request }) => {
        const mine = await createGroup(request);
        const other = await createGroup(request);
        await request.put(`/api/v1/groups/${mine.token}/image`, {
            data: await photo(),
            headers: { 'Content-Type': 'image/jpeg' },
        });
        expect((await request.get(`/api/v1/groups/${other.token}/image`)).status()).toBe(404);
        expect(
            (
                await request.put('/api/v1/groups/does-not-exist/image', { data: await photo() })
            ).status(),
        ).toBe(404);
    });

    test('answers malformed JSON with 400', async ({ request }) => {
        const response = await request.post('/api/v1/groups', {
            data: '{kaputt',
            headers: { 'Content-Type': 'application/json' },
        });
        expect(response.status()).toBe(400);
    });
});
