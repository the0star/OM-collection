# Card and event editing

Done in this stash: steps 1 and 2 (tested with copied data, not with a real save).

1. Fix node ids: match by id, allow renames and removals, one Devil's Flower per card.
2. One pending edit per page, enforced on the server, for cards and events. Refuse saves from out-of-date pages.
3. Easier tree form: one short row per node that opens to edit, `???` nodes and missing costs first, only as many requirement rows as needed.
4. Review page without JSON: a list of changes, removals clearly marked, values can be corrected before approving.
5. Clear status: "My edits" shows what changed, approved or refused, and the reason.

Decisions: anyone can suggest renames and removals; trusted users and admins do them directly. Most common edits: `???` nodes, costs and requirements, events. Leave the event text formats alone.

When applying this stash, run `npm run build` and put this back in CLAUDE.md before "Views (pug)" (and replace `cardService.isVerifiedTreeData` with `cardService.reconcileTree` in "Past pitfalls"):

### Editing cards and events

- **Tree nodes are identified by `_id`, never by name.** Names repeat within a card, and users' `tree` arrays store node ids. `cardService.reconcileTree` checks a submitted tree against the saved one: it keeps ids, leaves new nodes without one (Mongoose creates it), and rejects a missing node unless its id is in `cardData.removedNodes`. Saving a removal also pulls the ids from users' collections. A card has at most one `flower` node.
- **One pending edit per page.** Every save, direct or suggested, must first pass `suggestionService.assertCanSave`: nobody else has a pending edit on that card/event, and it hasn't changed since the editor opened it. The disabled form in the views is only a courtesy.
- **Versions:** edit pages get `versionOf(doc)` (`services/contentVersion.js`) and send it back as `version`. Compute it from the unmodified lean document. If an editor stays on the page after saving, give it the new version.
