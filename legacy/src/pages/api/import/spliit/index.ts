import { getDb } from '../../../../server/db';
import { json, readJson, route } from '../../../../server/http';
import { importSpliitGroup, spliitImportShape } from '../../../../server/import';

// POST /api/import/spliit: creates a new group from an export file of Spliit.
// Like POST /api/groups it answers with the link code and the member id of the
// device that asked.
export const POST = route(async ({ request }) => {
    const input = await readJson(request, spliitImportShape);
    return json(importSpliitGroup(getDb(), input.export, input.me), 201);
});
