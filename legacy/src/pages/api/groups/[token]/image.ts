import { groupView, removeGroupImage, setGroupImage } from '../../../../server/groups';
import { groupRoute, json, notFound } from '../../../../server/http';
import { groupImageVersion, readStoredImage, readUploadedImage } from '../../../../server/images';

// GET /api/groups/:token/image: the picture of the group, a square JPEG.
// The client asks with ?v=<handle from GET /api/groups/:token>; a new picture
// has a new handle, so each address can be kept by the browser for good.
export const GET = groupRoute(({ group, url }) => {
    if (!group.imagePath) throw notFound('Diese Gruppe hat kein Bild.');
    const body = readStoredImage(group.imagePath);
    const current = url.searchParams.get('v') === groupImageVersion(group.imagePath);
    return new Response(new Uint8Array(body), {
        headers: {
            'Content-Type': 'image/jpeg',
            // An address without the current handle may show another picture tomorrow.
            'Cache-Control': current ? 'private, max-age=31536000, immutable' : 'no-cache',
        },
    });
});

// PUT /api/groups/:token/image: set or replace the picture (the image itself is the request body).
export const PUT = groupRoute(async ({ db, group, actorId, request }) => {
    const image = await readUploadedImage(request);
    return json({ group: groupView(await setGroupImage(db, group, image, actorId)) });
});

// DELETE /api/groups/:token/image: back to no picture.
export const DELETE = groupRoute(({ db, group, actorId }) => {
    return json({ group: groupView(removeGroupImage(db, group, actorId)) });
});
