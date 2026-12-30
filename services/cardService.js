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

exports.findSwappedNodes = require("../public/javascripts/findSwappedNodes");

// Checked by reconcileTree too, so a bad type is refused before the review.
const NODE_TYPES = Cards.schema.path("dt").schema.path("type").enumValues;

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
 * Match a submitted tree to the card's current one by node id, so names and
 * types can be corrected and two nodes can share a name.
 *
 * Users' collections refer to nodes by id, so a missing node is an error
 * unless its id is listed in `data.removedNodes`.
 *
 * Returns { err, message } or { err: null, dt, removed }.
 */
exports.reconcileTree = function (currentTree, data) {
    const fail = (message) => ({ err: true, message });
    const current = new Map(
        (currentTree || []).map((node) => [String(node._id), node])
    );
    const submitted = data.dt || [];
    if (
        !Array.isArray(submitted) ||
        submitted.some((node) => !node || typeof node !== "object")
    ) {
        return fail("The card tree is invalid.");
    }
    if (submitted.filter((node) => node.type === "flower").length > 1) {
        return fail("A card can only have one Devil's Flower.");
    }

    const used = new Set();
    for (const node of submitted) {
        if (!node.reward || !node.type) {
            return fail("Every tree node needs a name and a type.");
        }
        if (!NODE_TYPES.includes(node.type)) {
            return fail(`"${node.reward}" has an unknown type.`);
        }
        if (!node._id) continue;
        const id = String(node._id);
        if (!current.has(id)) {
            return fail(
                `"${node.reward}" has an id that isn't in this card's tree.`
            );
        }
        if (used.has(id)) {
            return fail(`"${node.reward}" has the same id as another node.`);
        }
        used.add(id);
    }

    const removedIds = new Set([].concat(data.removedNodes || []).map(String));
    const unused = (id) => !used.has(id) && !removedIds.has(id);

    // A node without an id is new, unless it's one we have that was sent
    // without its id (e.g. in older suggestions).
    const dt = submitted.map((node) => {
        if (node._id) return node;
        const newNode = { ...node };
        delete newNode._id;
        const match = [...current].find(
            ([id, old]) =>
                unused(id) &&
                old.type === node.type &&
                (old.type === "flower" || old.reward === node.reward)
        );
        if (!match) return newNode;
        used.add(match[0]);
        return { ...newNode, _id: match[0] };
    });

    const missing = [...current].find(([id]) => unused(id));
    if (missing) {
        return fail(
            `"${missing[1].reward}" is missing from the tree. To delete a node, use its "Remove node" button.`
        );
    }
    return {
        err: null,
        dt,
        removed: [...current.keys()].filter((id) => !used.has(id)),
    };
};

/**
 * The first node whose known reward an edit changes, if any. Users' unlocked
 * nodes are saved by id, so a known reward must stay with its id.
 */
exports.findChangedReward = function (currentTree, newTree) {
    const edited = new Map(newTree.map((node) => [String(node._id), node]));
    return currentTree.find((node) => {
        const to = edited.get(String(node._id));
        if (!to || node.reward.startsWith("?")) return false;
        return (
            node.reward !== to.reward ||
            node.type !== to.type ||
            (node.count && node.count !== Number(to.count))
        );
    });
};

// Everything an edit can change, besides the tree. Other keys are ignored:
// something like `$unset` would be run by MongoDB.
const EDITABLE_FIELDS = [
    "name",
    "uniqueName",
    "ja_name",
    "source",
    "type",
    "rarity",
    "attribute",
    "characters",
    "strength",
    "skills",
    "animation",
    "number",
];

// What identifies a card. Everyone else only fills in or corrects its details.
const ADMIN_ONLY_FIELDS = ["name", "uniqueName", "number", "type", "rarity"];

/**
 * A non-admin's edit without the parts only admins may change. The edit page
 * already hides those, but a request can be sent without it. Dropping
 * `removedNodes` makes reconcileTree refuse an edit that leaves out a node.
 */
exports.withoutAdminChanges = function (current, cardData) {
    const allowed = { ...cardData };
    ADMIN_ONLY_FIELDS.forEach((field) => (allowed[field] = current[field]));
    delete allowed.removedNodes;
    return allowed;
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

        const current = await exports.getCard({
            uniqueName: originalUniqueName,
        });
        if (!current) {
            return { err: true, message: "Card not found." };
        }
        const tree = exports.reconcileTree(current.dt, cardData);
        if (tree.err) return tree;

        const changes = { dt: tree.dt };
        EDITABLE_FIELDS.forEach((field) => {
            if (cardData[field] !== undefined) changes[field] = cardData[field];
        });
        const card = await Cards.findOneAndUpdate(
            { uniqueName: originalUniqueName },
            changes,
            { returnDocument: "after", runValidators: true }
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
        if (tree.removed.length > 0) {
            await userService.removeNodesFromCollections(tree.removed);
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
