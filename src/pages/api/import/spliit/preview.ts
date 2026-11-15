import { json, readJson, route } from '../../../../server/http';
import { previewSpliitImport, spliitPreviewShape } from '../../../../server/import';

// POST /api/import/spliit/preview: reads an export file of Spliit and tells
// what importing it would create: members with their balances, the number of
// receipts and payments, and what gets adapted. Stores nothing.
export const POST = route(async ({ request }) => {
    const input = await readJson(request, spliitPreviewShape);
    return json(previewSpliitImport(input.export));
});
