const Cards = require("../models/cards");
const Revisions = require("../models/revisions");

const Sentry = require("@sentry/node");
const createError = require("http-errors");

const userService = require("../services/userService");
const {
    hasUnsafeText,
    UNSAFE_TEXT_MESSAGE,
    escapeRegExp,
} = require("./inputSafety");

const skillCharge = require("../staticData/skills.json");

exports.getCards = async function (query = {}, returnVal = {}) {
    return await Cards.find(query, returnVal).sort({ number: -1 });
};

exports.aggregateCards = async function (pipeline) {
    return await Cards.aggregate(pipeline);
};

exports.getCard = async function (query = {}) {
    return await Cards.findOne(query).lean();
};

exports.getGlobalStats = async function (cardType) {
    try {
        return (
            await Cards.aggregate([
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

async function getLatestCardNum(rarity) {
    try {
        var query = {};
        if (rarity !== "UR" && rarity !== "UR+") {
            query = { rarity: rarity };
        }

        var last = await Cards.find(query).sort({ number: -1 }).limit(1);
        return last[0].number + 1;
    } catch (e) {
        return 99999; // reserved error number
    }
}

exports.getCardStats = async function (user, cardName) {
    let stats = {};
    if (user) {
        stats.ownsCard = await userService.ownsCard(user.name, cardName);
        stats.favesCard = await userService.favesCard(user.name, cardName);
    }

    let totalusers = await userService.getNumberOfValidUsers();
    let counts = await getCardCounts(cardName);
    stats.ownedTotal = ((counts.owned / totalusers) * 100).toFixed(2);
    stats.favedTotal = ((counts.faved / totalusers) * 100).toFixed(2);

    return stats;
};

// TODO rewrite using unwind
/**
 *
 * @param {string} card card unique name
 * @returns
 */
function getCardCounts(card) {
    var pipeline = [
        {
            $lookup: {
                from: "users",
                let: { uniqueName: "$uniqueName" },
                pipeline: [
                    {
                        $project: {
                            uniqueName: "$$uniqueName",
                            owned: {
                                $cond: [
                                    { $in: ["$$uniqueName", "$cards.owned"] },
                                    1,
                                    0,
                                ],
                            },
                            faved: {
                                $cond: [
                                    { $in: ["$$uniqueName", "$cards.faved"] },
                                    1,
                                    0,
                                ],
                            },
                        },
                    },
                    {
                        $group: {
                            _id: "$uniqueName",
                            owned: { $sum: "$owned" },
                            faved: { $sum: "$faved" },
                        },
                    },
                ],
                as: "count",
            },
        },
        {
            $project: {
                _id: 0,
                uniqueName: 1,
                owned: { $arrayElemAt: ["$count.owned", 0] },
                faved: { $arrayElemAt: ["$count.faved", 0] },
            },
        },
    ];

    if (card) {
        var match = { $match: { uniqueName: card } };
        pipeline.splice(0, 0, match);
    }

    var promise = Cards.aggregate(pipeline).then((result) => result[0]);

    return promise;
}

// TODO rework?
exports.getTotalTreeStats = async function () {
    return await Cards.aggregate([
        { $project: { dt: 1 } },
        {
            $unwind: {
                path: "$dt",
                preserveNullAndEmptyArrays: false,
            },
        },
        {
            $replaceRoot: {
                newRoot: { $mergeObjects: ["$dt"] },
            },
        },
        {
            $match: {
                type: "item",
                reward: { $not: { $regex: /\)$/g } },
            },
        },
        {
            $group: {
                _id: "$reward",
                count: { $count: {} },
            },
        },
        { $sort: { _id: 1 } },
    ]);
};

// TODO: reduce aggregation size.
const getOwnedFilter = function (user) {
    return [
        {
            $lookup: {
                from: "users",
                let: { cardUniqueName: "$uniqueName" },
                pipeline: [
                    {
                        $match: {
                            $expr: {
                                $and: [
                                    { $eq: ["$info.name", user.name] },
                                    {
                                        $in: [
                                            "$$cardUniqueName",
                                            "$cards.owned",
                                        ],
                                    },
                                ],
                            },
                        },
                    },
                ],
                as: "owned",
            },
        },
        {
            $unwind: {
                path: "$owned",
                preserveNullAndEmptyArrays: false,
            },
        },
        { $project: { owned: 0 } },
    ];
};

/**
 * Undo an $unwind: one result per card, in the same order, with the values of
 * the unwound `field` in an array.
 */
function groupByCard(results, field) {
    const cards = new Map();
    for (const result of results) {
        if (!cards.has(result.uniqueName)) {
            cards.set(result.uniqueName, { ...result, [field]: [] });
        }
        cards.get(result.uniqueName)[field].push(result[field]);
    }
    return [...cards.values()];
}

const findTreeNodes = async function (
    matchField,
    matchValue,
    user,
    owned,
    locked
) {
    let match = {};
    match[matchField] = matchValue;

    let pipeline = [
        {
            $unwind: {
                path: "$dt",
                preserveNullAndEmptyArrays: false,
            },
        },
        { $match: match },
        { $sort: { number: -1 } },
    ];

    let doc = await Cards.aggregate(pipeline);

    if (user && owned) {
        let cards = (await userService.getUser(user.name)).cards.owned;
        doc = doc.filter((x) => cards.includes(x.uniqueName));
    }

    if (user && locked) {
        let nodes = (await userService.getUser(user.name)).tree;
        doc = doc.filter((x) => !nodes.includes(x.dt._id));
    }

    return groupByCard(doc, "dt");
};

/** Whether any devil's tree has a node with this value, e.g. "dt.reward". */
exports.hasTreeNodes = (field, value) => Cards.exists({ [field]: value });

exports.getTreeNodesWithRewardItem = async function (
    item,
    user,
    owned,
    locked
) {
    return await findTreeNodes("dt.reward", item, user, owned, locked);
};

exports.getTreeNodesWithUnlockItem = async function (
    item,
    user,
    owned,
    locked
) {
    return await findTreeNodes(
        "dt.requirements.name",
        item,
        user,
        owned,
        locked
    );
};

exports.getTreeNodesWithMajolishType = async function (
    type,
    user,
    owned,
    locked
) {
    return await findTreeNodes("dt.type", type, user, owned, locked);
};

exports.getCardsWithChargeSpeed = async function (speed, user, owned) {
    let skillDescriptions = skillCharge[speed];
    if (!skillDescriptions) return [];

    let pipeline = [
        {
            $match: {
                "skills.description": { $in: skillDescriptions },
                rarity: { $in: ["SSR", "UR", "UR+"] }, // SR and below have duplicate skills with different charging time..
            },
        },
    ];

    if (user && owned) {
        let ownedFilter = getOwnedFilter(user);
        pipeline = pipeline.concat(ownedFilter);
    }

    pipeline.push(
        { $sort: { number: -1 } },
        {
            $project: {
                name: 1,
                uniqueName: 1,
                ja_name: 1,
            },
        }
    );

    return await Cards.aggregate(pipeline);
};

exports.findSkills = async function (keyword, user, owned) {
    const pattern = new RegExp(escapeRegExp(keyword), "i");
    let pipeline = [
        {
            $sort: {
                number: -1,
            },
        },
        {
            $project: {
                name: 1,
                uniqueName: 1,
                ja_name: 1,
                skills: 1,
            },
        },
        {
            $unwind: {
                path: "$skills",
                preserveNullAndEmptyArrays: false,
            },
        },
        {
            $match: {
                $or: [
                    { "skills.title": pattern },
                    { "skills.description": pattern },
                ],
            },
        },
    ];

    if (user && owned) {
        let ownedFilter = getOwnedFilter(user);
        pipeline = pipeline.concat(ownedFilter);
    }

    return groupByCard(await Cards.aggregate(pipeline), "skills");
};

/**
 * Verify that a candidate card payload preserves the existing reward-tree
 * ("dt") structure: every node from the saved card must reappear in the
 * incoming data with a matching _id (the suggester is allowed to leave
 * _id blank, in which case we copy it forward).
 *
 * Returns { err: null } on success or { err: true, message } on a
 * structural mismatch. Mutates `data.dt` in place to fill in missing _ids.
 *
 * Lives here (not in cardsController) so that any layer can call it
 * without controllers depending on other controllers.
 */
exports.isVerifiedTreeData = async function (name, data) {
    try {
        let card = await exports.getCard({ uniqueName: name });

        if (!card || !card.dt || card.dt.length === 0) {
            return { err: null };
        }

        for (const node of card.dt) {
            if (node.reward === "???") {
                continue;
            }

            // newNode = same node reward in new data
            let newNode = data.dt.find(
                (element) =>
                    element.reward === node.reward && element.type === node.type
            );

            if (!newNode) {
                return { err: true, message: node.reward + " is removed." };
            }

            if (!newNode._id) {
                newNode._id = node._id;
            } else if (newNode._id && newNode._id != node._id) {
                return {
                    err: true,
                    message: node.reward + " has mismatched id.",
                };
            }
        }

        return { err: null };
    } catch (e) {
        Sentry.captureException(e);
        return { err: true, message: e.message };
    }
};

exports.updateCard = async function ({ user, originalUniqueName, cardData }) {
    try {
        const newUniqueName = cardData.uniqueName;
        if (typeof newUniqueName !== "string" || !newUniqueName) {
            return { err: true, message: "Card unique name is missing." };
        }
        if (hasUnsafeText(cardData)) {
            return { err: true, message: UNSAFE_TEXT_MESSAGE };
        }

        const card = await Cards.findOneAndUpdate(
            { uniqueName: originalUniqueName },
            cardData,
            { returnDocument: "after" }
        );
        if (!card) {
            return { err: true, message: "Card not found." };
        }

        // Only after the card itself is saved: a rejected rename (e.g. the
        // name is already taken) must not touch users' collections.
        if (newUniqueName !== originalUniqueName) {
            await userService.renameCardInCollections(
                originalUniqueName,
                newUniqueName
            );
        }

        await Revisions.create({
            title: card.name,
            type: "card",
            user,
            timestamp: new Date(),
            data: card,
        });

        return { err: false, message: "Card successfully updated!" };
    } catch (e) {
        Sentry.captureException(e);
        return { err: true, message: e.message };
    }
};

function getDefaultTree(data) {
    let tree = [];
    const rar = {
        N: 1,
        R: 2,
        SR: 3,
        SSR: 4,
        UR: 5,
        "UR+": 5,
    };
    const levelCost = [3000, 5000, 8000, 12000, 20000];
    const levelCostSR = [3000, 4500, 6000];
    const flowerCost = {
        N: 10000,
        R: 20000,
        SR: 30000,
        SSR: 50000,
        UR: 80000,
        "UR+": 80000,
    };

    for (let i = 0; i < rar[data.rarity]; i++) {
        tree.push({
            reward: `Lv.${i + 1}0 Rank Up`,
            type: "level_up",
            requirements: [],
            grimmCost: rar[data.rarity] > 3 ? levelCost[i] : levelCostSR[i],
        });
    }

    if (data.type == "Demon") {
        tree.push(
            {
                reward: "Devil's Flower",
                type: "flower",
                requirements: [],
                grimmCost: flowerCost[data.rarity],
            },
            {
                reward: data.name + " (Locked)",
                type: "icon",
                requirements: [],
                grimmCost: "",
            },
            {
                reward: data.name + " (Unlocked)",
                type: "icon",
                requirements: [],
                grimmCost: "",
            }
        );
    } else {
        data.characters.forEach((i) => {
            tree.push({
                reward: `${data.name} (${i})`,
                type: "icon",
                requirements: [],
                grimmCost: "",
            });
        });
    }

    return tree;
}

exports.addNewCard = async function (cardData, creator) {
    try {
        if (hasUnsafeText(cardData)) {
            return { err: true, message: UNSAFE_TEXT_MESSAGE };
        }
        if (cardData.number === "") {
            cardData.number = await getLatestCardNum(cardData.rarity);
        }
        cardData.dt = getDefaultTree(cardData);
        await Cards.create(cardData);
        await Revisions.create({
            title: cardData.name,
            type: "card",
            user: creator,
            timestamp: new Date(),
            data: cardData,
        });
        return { err: null, message: "Card added!" };
    } catch (err) {
        Sentry.captureException(err);
        return { err: true, message: err.message };
    }
};

exports.deleteCard = async function (cardName) {
    const card = await Cards.findOneAndRemove({ uniqueName: cardName });
    if (!card) {
        return createError(404, (properties = { title: "Card not found" }));
    }
    return removeCardDependencies(cardName);
};

async function removeCardDependencies(cardName) {
    var promiseCollections = userService.deleteCardInCollections(cardName);
    return Promise.all([promiseCollections])
        .catch((reason) => {
            return { success: false, error: reason };
        })
        .then(() => {
            return { success: true };
        });
}
