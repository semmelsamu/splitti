import { groupRoute, invalid, json } from '../../../../../server/http';
import { readDraftImage } from '../../../../../server/images';
import { saveScannedReceipt } from '../../../../../server/scan';

// GET /api/groups/:token/scan/:imageId: the image of a scan that is not saved
// yet, so the split screen can show it. Not in the plan's API table; see
// docs/DECISIONS.md.
export const GET = groupRoute(({ group, params }) => {
    const image = readDraftImage(group.id, params.imageId ?? '');
    return new Response(new Uint8Array(image), {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600' },
    });
});

const DAY = /^\d{4}-\d{2}-\d{2}$/;

// PUT /api/groups/:token/scan/:imageId?date=YYYY-MM-DD: a photo that waited on
// a device for the server (the image itself is the request body). It is
// recognised and saved at once as a receipt whose positions are all open; the
// member in X-Splitti-Member is its payer. The device chooses the handle, a
// UUID: sending the same photo again answers with the receipt that is already
// there. Not in the plan's API table; see docs/DECISIONS.md.
export const PUT = groupRoute(async ({ db, group, actorId, params, request, url }) => {
    if (actorId === null) {
        throw invalid('Es fehlt, wer das Foto aufgenommen hat.');
    }
    const date = url.searchParams.get('date') ?? '';
    const takenOn =
        DAY.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`))
            ? date
            : new Date().toISOString().slice(0, 10);
    const saved = await saveScannedReceipt(
        db,
        group,
        params.imageId ?? '',
        request,
        actorId,
        takenOn,
    );
    return json(saved, saved.created ? 201 : 200);
});
