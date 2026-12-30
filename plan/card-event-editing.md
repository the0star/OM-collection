# Card and event editing

Done on this branch: steps 1 and 2 (tested with copied data, not with a real save).

1. Fix node ids: match by id, allow renames and removals, one Devil's Flower per card.
2. One pending edit per page, enforced on the server, for cards and events. Refuse saves from out-of-date pages.
3. Easier tree form: one short row per node that opens to edit, `???` nodes and missing costs first, only as many requirement rows as needed.
4. Review page without JSON: a list of changes, removals clearly marked, values can be corrected before approving.
5. Clear status: "My edits" shows what changed, approved or refused, and the reason.

Most common edits: `???` nodes, costs and requirements, events. Leave the event text formats alone.

## How card trees work

Confirmed by the owner on 2026-12-28, counts from the dev database:

- The game never removes or replaces a node after release. A removal only ever fixes a mistake.
- The number of nodes is mostly fixed, with exceptions. Usual reward nodes (without level-ups and flower): Demon N 1, R 3, SR 4 or 5, SSR 7, UR 8, UR+ 8 or 9; Memory N 1, R 3, SR 4, SSR 6, UR 7.
- Level-ups: N 1, R 2, SR 3, SSR 4, UR and UR+ 5. Demon cards have one flower, Memory cards none.
- Costs are believed fixed, but there may be exceptions. Level-ups: 3000/4500/6000 up to SR, 3000/5000/8000/12000/20000 from SSR. Flower: N 10000, R 20000, SR 30000, SSR 50000, UR and UR+ 80000. Rewards climb through 2000/3000/4500/6000/8000/10000/15000/20000, but the usual set differs by card kind.
- Icons: one per character on Memory cards, two (Locked/Unlocked) on Demon cards. Two icons on a card shouldn't share a name. The same item can appear more than once.
- Moving icons: there is no type called that. Newer UR+ cards have `moving_picture` nodes named "(Locked)" and "(Unlocked)", which may be them. To confirm.

## Simplify before continuing

- Removing a node: admins only, no suggested removals. Everyone else edits nodes, or adds one on an unusual card.
- New cards start with the usual number of `???` nodes and the standard costs, all still editable. `getDefaultTree` already does this for level-ups, the flower and icons.
- Unusual trees (extra nodes, other costs, icon count) get a warning, never a refusal: there are real exceptions, and many saved cards are incomplete.
- Keep matching by id. Repeated items are valid, so names can't identify nodes.

When merging this branch, run `npm run build` and put this back in CLAUDE.md before "Views (pug)" (and replace `cardService.isVerifiedTreeData` with `cardService.reconcileTree` in "Past pitfalls"):

### Editing cards and events

- **Tree nodes are identified by `_id`, never by name.** Names repeat within a card, and users' `tree` arrays store node ids. `cardService.reconcileTree` checks a submitted tree against the saved one: it keeps ids, leaves new nodes without one (Mongoose creates it), and rejects a missing node unless its id is in `cardData.removedNodes`. Saving a removal also pulls the ids from users' collections. A card has at most one `flower` node.
- **One pending edit per page.** Every save, direct or suggested, must first pass `suggestionService.assertCanSave`: nobody else has a pending edit on that card/event, and it hasn't changed since the editor opened it. The disabled form in the views is only a courtesy.
- **Versions:** edit pages get `versionOf(doc)` (`services/contentVersion.js`) and send it back as `version`. Compute it from the unmodified lean document. If an editor stays on the page after saving, give it the new version.
