import { groupRoute } from '../../../../server/http';
import { entityTag, groupSnapshot } from '../../../../server/snapshot';

// GET /api/groups/:token/snapshot: everything about the group in one answer
// (members, balances, all receipts in full, payments, change log, proposed
// transfers), for devices that show the group when the server is out of reach.
// The answer carries a fingerprint; a device that sends it back with
// If-None-Match gets an empty 304 while nothing has changed. Not in the plan's
// API table; see docs/DECISIONS.md.
export const GET = groupRoute(({ db, group, request }) => {
    const body = JSON.stringify(groupSnapshot(db, group));
    const tag = entityTag(body);
    // The fingerprint is compared on every request; nothing in between may answer for the server.
    const headers = { ETag: tag, 'Cache-Control': 'no-cache' };
    if (request.headers.get('if-none-match') === tag) {
        return new Response(null, { status: 304, headers });
    }
    return new Response(body, {
        headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
    });
});
