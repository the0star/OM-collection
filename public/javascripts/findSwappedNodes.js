/**
 * Finds tree nodes that look like they were turned into a different one. Users
 * who unlocked the old node keep its id, so they'd have the new one unlocked.
 *
 * Only admins can change a known reward, so this warns them on the edit page,
 * and on the review page for older suggestions. Filling in "???" and missing
 * costs is never a swap, and neither is correcting only the reward or only the
 * cost. A swap is when:
 *   - a known reward and a known cost both changed, or
 *   - a node got the reward that another node had, and that one lost it.
 *
 * Returns [{ from, to }].
 */
function findSwappedNodes(oldTree, newTree) {
    if (!Array.isArray(oldTree) || !Array.isArray(newTree)) return [];
    const isKnown = (node) => node.reward && !node.reward.startsWith("?");
    const sameReward = (a, b) => a.reward === b.reward && a.type === b.type;
    const sameCount = (a, b) => (a.count || 0) === (b.count || 0);
    const newNodes = new Map(
        newTree.filter(Boolean).map((node) => [String(node._id), node])
    );
    const pairs = oldTree
        .map((from) => ({ from, to: newNodes.get(String(from._id)) }))
        .filter(({ to }) => to);

    const bothChanged = ({ from, to }) =>
        isKnown(from) &&
        from.grimmCost &&
        !sameReward(from, to) &&
        Number(from.grimmCost) !== Number(to.grimmCost);

    const isSame = (a, b) => sameReward(a, b) && sameCount(a, b);
    const tookAnother = ({ from, to }) =>
        isKnown(to) &&
        !isSame(from, to) &&
        pairs.some(
            (other) =>
                other.from !== from &&
                isSame(other.from, to) &&
                !isSame(other.from, other.to)
        );

    return pairs.filter((pair) => bothChanged(pair) || tookAnother(pair));
}

if (typeof module !== "undefined") module.exports = findSwappedNodes;
