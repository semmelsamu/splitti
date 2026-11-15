import { groupView, renameGroup, renameGroupShape } from '../../../../server/groups';
import { groupRoute, json, readJson } from '../../../../server/http';
import { groupState } from '../../../../server/snapshot';

// GET /api/groups/:token: the group, its members and their balances.
export const GET = groupRoute(({ db, group }) => {
    return json(groupState(db, group));
});

// PATCH /api/groups/:token: rename the group.
export const PATCH = groupRoute(async ({ db, group, actorId, request }) => {
    const input = await readJson(request, renameGroupShape);
    renameGroup(db, group, input.name, actorId);
    return json({ group: groupView({ ...group, name: input.name }) });
});
