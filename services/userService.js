const mongoose = require("mongoose");
const Sentry = require("@sentry/node");
const suggestionService = require("../services/suggestionService");
const Users = require("../models/users.js");

/**
 * Case-insensitive exact match for a username. Usernames may contain "." and
 * callers pass raw request input, so it must be escaped: unescaped, ".*"
 * matches every user. Returns null for anything that isn't a string.
 */
function usernameRegExp(username) {
    if (typeof username !== "string" || !username) return null;
    return new RegExp("^" + escapeRegExp(username) + "$", "i");
}

function escapeRegExp(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

exports.getUser = async function (username) {
    const usernameRegexp = usernameRegExp(username);
    if (!usernameRegexp) return null;
    try {
        var user = await Users.findOne({
            "info.name": { $regex: usernameRegexp },
        });
        return user;
    } catch (e) {
        console.error(e.message);
        Sentry.captureException(e);
    }
};

exports.getAccountData = async function (username) {
    let user = (
        await Users.aggregate([
            { $match: { "info.name": username } },
            {
                $project: {
                    name: "$info.name",
                    email: "$info.email",
                    profile: "$profile",
                    _id: false,
                },
            },
        ])
    )[0];
    if (!user) return null;
    user.profile = user.profile || {};
    user.profile.display = user.profile.display || "The_Mammon_Way";
    user.profile.characters = user.profile.characters || [];
    return user;
};

/** Private collections are visible to their owner only. */
exports.canViewCollection = function (owner, viewer) {
    return !owner.profile?.isPrivate || viewer?.name === owner.info.name;
};

const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (days) => new Date(Date.now() - days * DAY_MS);

const USER_LIST_SORTS = {
    joined: "_id", // ObjectIds start with their creation time
    name: "info.name",
    email: "info.email",
    lastLogin: "info.lastLogin",
    lastActive: "info.lastActive",
};

// The later of the two: users who haven't visited since activity tracking was
// added only have a login date. $max ignores missing values.
const LAST_ACTIVE = { $max: ["$info.lastLogin", "$info.lastActive"] };

const ACTIVITY_INTERVAL_MS = 60 * 60 * 1000;

/**
 * Note that a signed-in user is using the site. Called on every authenticated
 * request, so it writes at most once an hour per user. Not awaited: a failure
 * must never affect the request.
 */
exports.recordActivity = function (user) {
    const cutoff = new Date(Date.now() - ACTIVITY_INTERVAL_MS);
    if (user.info.lastActive > cutoff) return;

    // Repeats the check, so simultaneous requests cause a single write.
    Users.updateOne(
        { _id: user._id, "info.lastActive": { $not: { $gt: cutoff } } },
        { $set: { "info.lastActive": new Date() } }
    ).catch((e) => Sentry.captureException(e));
};

/**
 * One page of the admin user list. All filters are optional.
 *
 * Returns plain objects: the schema defaults `lastLogin` to now, so a hydrated
 * user with no recorded login would look like they had just logged in.
 */
exports.getUserList = async function ({
    search,
    badge,
    activeDays,
    sortBy,
    order,
    limit,
    skip,
}) {
    const query = {};
    if (search) {
        const pattern = new RegExp(escapeRegExp(search), "i");
        query.$or = [{ "info.name": pattern }, { "info.email": pattern }];
    }
    if (badge) query["info.supportStatus.name"] = badge;

    const sortField = USER_LIST_SORTS[sortBy] || USER_LIST_SORTS.lastActive;
    const sort = { [sortField]: order };
    if (sortField !== "_id") sort._id = order; // stable paging on ties

    const [result] = await Users.aggregate([
        { $match: query },
        {
            $project: {
                "info.name": 1,
                "info.email": 1,
                "info.type": 1,
                "info.supportStatus": 1,
                "info.lastLogin": 1,
                "info.lastActive": LAST_ACTIVE,
            },
        },
        ...(activeDays
            ? [
                  {
                      $match: {
                          "info.lastActive": { $gte: daysAgo(activeDays) },
                      },
                  },
              ]
            : []),
        {
            $facet: {
                users: [{ $sort: sort }, { $skip: skip }, { $limit: limit }],
                count: [{ $count: "total" }],
            },
        },
    ]);
    return { users: result.users, total: result.count[0]?.total ?? 0 };
};

/** Totals for the admin dashboard. Activity periods are rolling, up to now. */
exports.getUserStats = async function () {
    const activeSince = (days) => ({
        $sum: { $cond: [{ $gte: [LAST_ACTIVE, daysAgo(days)] }, 1, 0] },
    });
    const [stats] = await Users.aggregate([
        {
            $group: {
                _id: null,
                total: { $sum: 1 },
                active1: activeSince(1),
                active7: activeSince(7),
                active30: activeSince(30),
                active90: activeSince(90),
                new30: {
                    $sum: {
                        $cond: [
                            { $gte: [{ $toDate: "$_id" }, daysAgo(30)] },
                            1,
                            0,
                        ],
                    },
                },
                supporters: {
                    $sum: {
                        $cond: [
                            {
                                $in: [
                                    "adfree",
                                    {
                                        $ifNull: [
                                            "$info.supportStatus.name",
                                            [],
                                        ],
                                    },
                                ],
                            },
                            1,
                            0,
                        ],
                    },
                },
            },
        },
    ]);
    return stats;
};

exports.getOwnedCardsPreview = (username) =>
    getCardCollectionPreview(username, "owned");

exports.getFaveCardsPreview = (username) =>
    getCardCollectionPreview(username, "faved");

const getCardCollectionPreview = function (username, collectionType) {
    return Users.aggregate([
        { $match: { "info.name": username } },
        { $unwind: `$cards.${collectionType}` },
        {
            $lookup: {
                from: "cards",
                localField: `cards.${collectionType}`,
                foreignField: "uniqueName",
                as: "cardData",
            },
        },
        { $sort: { "cardData.number": -1 } },
        { $limit: 15 },
        {
            $project: {
                name: "$cardData.name",
                uniqueName: `$cards.${collectionType}`,
                _id: false,
            },
        },
        { $unwind: "$name" },
    ]);
};

exports.getOwnedUniqueNames = async function (username) {
    let uniqueNames = await Users.aggregate([
        { $match: { "info.name": username } },
        { $project: { ownedUniqueNames: "$cards.owned", _id: false } },
    ]);
    return uniqueNames[0]?.ownedUniqueNames ?? [];
};

exports.modifyCollection = async function (
    username,
    collectionType,
    changedCards
) {
    if (!["owned", "faved"].includes(collectionType)) {
        return { err: true, message: "Invalid collection" };
    }

    let addedCards = [];
    let removedCards = [];

    for (let key in changedCards) {
        if (changedCards[key]) {
            addedCards.push(key);
        } else {
            removedCards.push(key);
        }
    }

    let addPipeline = { $addToSet: {} };
    addPipeline.$addToSet[`cards.${collectionType}`] = { $each: addedCards };

    let removePipeline = { $pullAll: {} };
    removePipeline.$pullAll[`cards.${collectionType}`] = removedCards;

    let addPromise = Users.findOneAndUpdate(
        { "info.name": username },
        addPipeline
    );
    let removePromise = Users.findOneAndUpdate(
        { "info.name": username },
        removePipeline
    );

    return Promise.all([addPromise, removePromise])
        .then((value) => {
            return { err: false };
        })
        .catch((e) => {
            return { err: true, message: e.message };
        });
};

exports.updateUserData = async (username, data) =>
    await Users.updateOne({ "info.name": username }, { $set: data });

exports.getOwnedCardsStats = async function (username, cardType) {
    let collectionType = "owned";
    try {
        return (
            await Users.aggregate([
                { $match: { "info.name": username } },
                { $unwind: `$cards.${collectionType}` },
                {
                    $lookup: {
                        from: "cards",
                        localField: `cards.${collectionType}`,
                        foreignField: "uniqueName",
                        as: "cardData",
                    },
                },
                { $unwind: "$cardData" },
                { $replaceWith: "$cardData" },
                { $match: { type: cardType } },
                {
                    $facet: {
                        characters: [
                            { $unwind: "$characters" },
                            {
                                $group: {
                                    _id: "$characters",
                                    count: { $sum: 1 },
                                },
                            },
                            {
                                $project: {
                                    k: "$_id",
                                    v: "$count",
                                    _id: false,
                                },
                            },
                        ],
                        rarity: [
                            { $group: { _id: "$rarity", count: { $sum: 1 } } },
                            {
                                $project: {
                                    k: "$_id",
                                    v: "$count",
                                    _id: false,
                                },
                            },
                        ],
                        attribute: [
                            {
                                $group: {
                                    _id: "$attribute",
                                    count: { $sum: 1 },
                                },
                            },
                            {
                                $project: {
                                    k: "$_id",
                                    v: "$count",
                                    _id: false,
                                },
                            },
                        ],
                        cards: [
                            { $group: { _id: "$type", count: { $sum: 1 } } },
                            {
                                $project: {
                                    k: "$_id",
                                    v: "$count",
                                    _id: false,
                                },
                            },
                        ],
                    },
                },
                {
                    $project: {
                        characters: { $arrayToObject: "$characters" },
                        rarity: { $arrayToObject: "$rarity" },
                        attribute: { $arrayToObject: "$attribute" },
                        cards: { $arrayToObject: "$cards" },
                    },
                },
            ])
        )[0];
    } catch (e) {
        console.error(e.message);
        Sentry.captureException(e);
    }
};

exports.getProfileInfo = async function (username, language) {
    try {
        var user = await exports.getUser(username);
        var info = { ...user.profile };

        if (language === "en") {
            info.joinKarasu = `${new Intl.DateTimeFormat("en", {
                month: "long",
            }).format(user._id.getTimestamp())} ${user._id
                .getTimestamp()
                .getFullYear()}`;
        } else {
            info.joinKarasu = `${user._id.getTimestamp().getFullYear()}年${
                user._id.getTimestamp().getMonth() + 1
            }月`;
        }

        if (info.joined) {
            var date = info.joined.getUTCDate(),
                month = info.joined.getUTCMonth() + 1,
                year = info.joined.getUTCFullYear();
            if (language === "en") {
                info.joined = `${date} ${new Intl.DateTimeFormat("en", {
                    month: "long",
                }).format(info.joined)} ${year}`;
            } else {
                info.joined = `${year}年${month}月${date}日`;
            }
        }

        info.badges = sortObjArrayByKey(user.info.supportStatus, "name");
        info.karasu_name = user.info.name;

        return info;
    } catch (e) {
        console.error(e);
        Sentry.captureException(e);
        return {};
    }
};

exports.getUserTreeStats = async function (username) {
    let user = await Users.findOne({ "info.name": username });
    if (!user.tree || user.tree.length === 0) {
        return [];
    }

    // TODO rework?
    return await Users.aggregate([
        { $match: { "info.name": username } },
        { $project: { tree: 1 } },
        {
            $unwind: {
                path: "$tree",
                preserveNullAndEmptyArrays: false,
            },
        },
        {
            $lookup: {
                from: "cards",
                let: { tree_id: "$tree" },
                pipeline: [
                    { $project: { dt: 1 } },
                    {
                        $unwind: {
                            path: "$dt",
                            preserveNullAndEmptyArrays: false,
                        },
                    },
                    { $replaceRoot: { newRoot: { $mergeObjects: ["$dt"] } } },
                    { $match: { $expr: { $eq: ["$_id", "$$tree_id"] } } },
                ],
                as: "item",
            },
        },
        {
            $unwind: {
                path: "$item",
                preserveNullAndEmptyArrays: false,
            },
        },
        {
            $group: {
                _id: "$item.reward",
                count: { $count: {} },
            },
        },
    ]);
};

function sortObjArrayByKey(array, key) {
    return array.sort(function (a, b) {
        var x = a[key],
            y = b[key];
        return x < y ? -1 : x > y ? 1 : 0;
    });
}

exports.ownsCard = function (user, card) {
    return Users.exists({ "info.name": user, "cards.owned": card });
};

exports.favesCard = function (username, card) {
    return Users.exists({ "info.name": username, "cards.faved": card });
};

exports.getNumberOfUsers = function () {
    return Users.estimatedDocumentCount();
};

exports.getNumberOfValidUsers = function () {
    return Users.countDocuments({
        $or: [
            { "info.email": { $exists: true, $ne: "" } },
            { "cards.owned": { $exists: true, $ne: [] } },
            { "cards.faved": { $exists: true, $ne: [] } },
        ],
    });
};

exports.getOwnedCardCount = (card) => getCardCountInCollections(card, "owned");

exports.getFavedCardCount = (card) => getCardCountInCollections(card, "faved");

const getCardCountInCollections = function (card, collection) {
    let countCondition = {};
    countCondition[`cards.${collection}`] = card;
    return Users.countDocuments(countCondition);
};

/** Forget deleted tree nodes. Ids are stored as strings or ObjectIds. */
exports.removeNodesFromCollections = async function (ids) {
    const stored = ids.flatMap((id) => [id, new mongoose.Types.ObjectId(id)]);
    await Users.updateMany(
        { tree: { $in: stored } },
        { $pull: { tree: { $in: stored } } }
    );
};

exports.renameCardInCollections = function (oldName, newName) {
    if (oldName === newName) {
        return Promise.resolve(true);
    }

    const promiseFaved = Users.updateMany(
        { "cards.faved": oldName },
        {
            $push: { "cards.faved": newName },
        }
    );

    const promiseOwned = Users.updateMany(
        { "cards.owned": oldName },
        {
            $push: { "cards.owned": newName },
        }
    );

    const promisePull = Users.updateMany(
        {},
        { $pull: { "cards.owned": oldName, "cards.faved": oldName } }
    );

    return promiseFaved.then(() => promiseOwned).then(() => promisePull);
};

exports.deleteCardInCollections = function (cardName) {
    var promise = Users.updateMany(
        {},
        { $pull: { "cards.owned": cardName, "cards.faved": cardName } }
    );

    return promise;
};

/**
 * Add, update or remove one badge, leaving the user's other badges alone.
 * `level` is only stored when given.
 */
exports.setBadge = async function ({ id, badge, enabled, level }) {
    const user = { _id: id };

    if (!enabled) {
        const result = await Users.updateOne(user, {
            $pull: { "info.supportStatus": { name: badge } },
        });
        return result.matchedCount > 0;
    }

    const updated = await Users.updateOne(
        { ...user, "info.supportStatus.name": badge },
        level === undefined
            ? { $set: { "info.supportStatus.$.name": badge } }
            : { $set: { "info.supportStatus.$.level": level } }
    );
    if (updated.matchedCount > 0) return true;

    const added = await Users.updateOne(
        { ...user, "info.supportStatus.name": { $ne: badge } },
        { $push: { "info.supportStatus": { name: badge, level } } }
    );
    return added.matchedCount > 0;
};

exports.banUser = async function (name) {
    // findOneAndUpdate returns the matched doc (or null) — not a result
    // object with `.ok`. The old check (`!banResult.ok`) was always
    // truthy and made this function unreachable-on-success.
    let banResult;
    try {
        banResult = await Users.findOneAndUpdate(
            { "info.name": name },
            {
                $push: {
                    "info.supportStatus": {
                        name: "bannedFromMakingSuggestions",
                    },
                },
            }
        );
        if (!banResult) {
            return { err: true, message: "User not found." };
        }
        // refuseAllPendingFrom now returns { refusedCount }; failure
        // throws. We don't need the count for the success message but
        // surface it for observability.
        await suggestionService.refuseAllPendingFrom(name);
    } catch (e) {
        return { err: true, message: e.message || "Something went wrong!" };
    }
    return { err: false, message: "User banned" };
};

exports.updateUserTree = async function (username, node, isUnlocked) {
    if (isUnlocked === true || isUnlocked === "true") {
        return await Users.findOneAndUpdate(
            { "info.name": username },
            { $addToSet: { tree: node } }
        );
    } else {
        return await Users.findOneAndUpdate(
            { "info.name": username },
            { $pull: { tree: node } }
        );
    }
};

// TODO only retrieve name of the correct language
exports.getRankingData = async function () {
    return await Users.aggregate([
        { $unwind: "$cards.faved" },
        { $group: { _id: "$cards.faved", total: { $sum: 1 } } },
        { $sort: { total: -1, _id: 1 } },
        { $limit: 10 },
        {
            $lookup: {
                from: "cards",
                localField: "_id",
                foreignField: "uniqueName",
                as: "cardData",
            },
        },
        { $addFields: { name: { $arrayElemAt: ["$cardData", 0] } } },
        { $set: { name: "$name.name", ja_name: "$name.ja_name" } },
        { $unset: ["cardData"] },
    ]);
};
