const createError = require("http-errors");
const { body, validationResult } = require("express-validator");
const dayjs = require("dayjs");
const relativeTime = require("dayjs/plugin/relativeTime");

dayjs.extend(relativeTime);

const userService = require("../services/userService");
const cardService = require("../services/cardService");
const rankingService = require("../services/rankingService");
const suggestionService = require("../services/suggestionService");
const revisionService = require("../services/revisionService");
const { hasUnsafeText } = require("../services/inputSafety");

exports.getAccountPage = async function (req, res, next) {
    let user = await userService.getAccountData(req.user.name);
    if (!user) {
        return next(
            createError(404, (properties = { title: "User not found" }))
        );
    }
    return res.render("account", {
        title: req.i18n.t("title.settings"),
        user: { ...req.user, ...user },
    });
};

// Badges an admin can switch on and off from the user list.
const EDITABLE_BADGES = {
    adfree: "Supporter",
    trustedContributor: "Trusted",
    bannedFromMakingSuggestions: "Banned from editing",
};

exports.updateSupport = [
    body("id").isMongoId().withMessage("Invalid user"),
    body("badge")
        .isIn(Object.keys(EDITABLE_BADGES))
        .withMessage("Unknown badge"),
    body("enabled").isBoolean().withMessage("Invalid value"),
    body("level")
        .optional({ checkFalsy: true })
        .isInt({ min: 1, max: 999 })
        .withMessage("Level must be a whole number from 1 to 999")
        .toInt(),
    async function (req, res) {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.json({ err: true, message: errors.array()[0].msg });
        }

        const { id, badge, level } = req.body;
        const enabled = String(req.body.enabled) === "true";
        const found = await userService.setBadge({
            id,
            badge,
            enabled,
            level: badge === "adfree" && level ? level : undefined,
        });
        if (!found) return res.json({ err: true, message: "User not found" });
        return res.json({ err: false, message: "Saved!" });
    },
];

// TODO test
exports.banUser = async function (req, res) {
    return res.json(await userService.banUser(req.body.name));
};

// TODO test
exports.getOwnedUniqueNames = async function (req, res, next) {
    return res.json(await userService.getOwnedUniqueNames(req.user.name));
};

// TODO safeguard from adding fake card names
// TODO test error
exports.submitCollectionChanges = async function (req, res, next) {
    let result = await userService.modifyCollection(
        req.user.name,
        req.body.collection,
        req.body.changedCards
    );

    if (result.err) {
        return next(
            createError(
                result.err.message,
                (properties = {
                    title: "Something went wrong. Try refreshing the page",
                })
            )
        );
    }

    return res.json(result);
};

exports.submitCardStatusChange = async function (req, res, next) {
    let changedCards = {};
    changedCards[req.params.card] = req.body.modify === "add";

    let result = await userService.modifyCollection(
        req.user.name,
        req.body.collection,
        changedCards
    );

    if (result.err) {
        return next(
            createError(
                result.err.message,
                (properties = {
                    title: "Something went wrong. Try refreshing the page",
                })
            )
        );
    }

    result.updatedVal = await getUpdatedCount(
        req.params.card,
        req.body.collection
    );

    return res.json(result);
};

async function getUpdatedCount(card, collection) {
    let updatedVal =
        collection == "owned"
            ? await userService.getOwnedCardCount(card)
            : await userService.getFavedCardCount(card);
    let totalUsers = await userService.getNumberOfValidUsers();
    return ((updatedVal / totalUsers) * 100).toFixed(2);
}

const ACTIVE_PERIODS = [1, 7, 30, 90];

exports.getUserListPage = async function (req, res) {
    const limit = 50;
    const text = (value) => (typeof value === "string" ? value.trim() : "");

    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const activeDays = Number(req.query.active);
    const filters = {
        search: text(req.query.search).slice(0, 100),
        badge: Object.hasOwn(EDITABLE_BADGES, text(req.query.badge))
            ? req.query.badge
            : "",
        active: ACTIVE_PERIODS.includes(activeDays) ? activeDays : "",
        sortby: text(req.query.sortby) || "lastActive",
        order: req.query.order === "1" ? 1 : -1,
    };

    const [{ users, total }, stats] = await Promise.all([
        userService.getUserList({
            search: filters.search,
            badge: filters.badge,
            activeDays: filters.active,
            sortBy: filters.sortby,
            order: filters.order,
            limit,
            skip: (page - 1) * limit,
        }),
        userService.getUserStats(),
    ]);

    // Link to this list with some filters changed. Goes back to page 1 unless
    // a page is given.
    const listURL = (changes) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries({ ...filters, ...changes })) {
            if (value) params.set(key, value);
        }
        return "?" + params;
    };

    return res.render("userList", {
        title: "User List",
        users: users.map((u) => ({
            id: u._id.toString(),
            name: u.info.name,
            email: u.info.email,
            type: u.info.type,
            badges: u.info.supportStatus || [],
            joined: u._id.getTimestamp(),
            lastLogin: u.info.lastLogin,
            lastActive: u.info.lastActive,
        })),
        stats,
        filters,
        badgeLabels: EDITABLE_BADGES,
        fromNow: (date) => dayjs(date).fromNow(),
        listURL,
        page,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        user: req.user,
    });
};

const RANKING_SIZE = 10;

exports.getRankingsPage = async function (req, res) {
    const filters = {};
    for (const [key, options] of Object.entries(RANKING_FILTERS)) {
        filters[key] = options.includes(req.query[key]) ? req.query[key] : "";
    }

    // Link to this page with some filters changed.
    const rankingsPath = (changes = {}) => {
        const params = new URLSearchParams();
        for (const [key, value] of Object.entries({ ...filters, ...changes })) {
            if (value) params.set(key, value);
        }
        const query = params.toString();
        return "/rankings" + (query && "?" + query);
    };

    const [ranking, viewer] = await Promise.all([
        rankingService.getRanking(filters),
        req.user && userService.getUser(req.user.name),
    ]);
    const favourites = new Set(viewer?.cards.faved);

    const heading = filters.character
        ? req.i18n.t("rankings.top_character", {
              character: req.i18n.t(filters.character),
          })
        : req.i18n.t("rankings.top_all");

    return res.render("rankings", {
        title: heading,
        description: req.i18n.t("rankings.description"),
        previewCard: ranking[0]?.uniqueName,
        pageURL: res.locals.siteURL(rankingsPath()),
        ranking: ranking.slice(0, RANKING_SIZE),
        myRanking: ranking
            .filter((card) => favourites.has(card.uniqueName))
            .slice(0, 5),
        favourites,
        filters,
        options: RANKING_FILTERS,
        rankingsPath,
        user: req.user,
    });
};

exports.getTopCardsPage = async function (req, res) {
    const { cards, profile } = await userService.getUser(req.user.name);
    const favourites = await cardService.getCards(
        { uniqueName: { $in: cards.faved } },
        { name: 1, ja_name: 1, uniqueName: 1 }
    );
    return res.render("user/topCards", {
        title: req.i18n.t("topCards.title"),
        favourites,
        character: profile?.characters?.[0],
        isPrivate: profile?.isPrivate,
        profileURL: res.locals.siteURL(
            `/${encodeURIComponent(req.user.name)}/profile`
        ),
        user: req.user,
    });
};

exports.getTreeProgressPage = async function (req, res, next) {
    let totalTreeStats = await cardService.getTotalTreeStats();
    let userTreeStats = await userService.getUserTreeStats(req.user.name);

    return res.render("user/treeProgress", {
        title: "My tree progress",
        description: "My tree progress on Karasu-OS.com",
        stats: { total: totalTreeStats, user: userTreeStats },
        user: req.user,
    });
};

exports.getUserSuggestionPage = async function (req, res, next) {
    let suggestions = await suggestionService.getSuggestionList({
        user: req.user.name,
    });
    let revisions = await revisionService.getRevisions({ user: req.user.name });
    return res.render("user/suggestions", {
        title: "My edits",
        description: "My edits on karasu-os.com",
        suggestions: suggestions,
        count: suggestions.length + revisions.length,
        user: req.user,
    });
};

const CHARACTERS = [
    "Lucifer",
    "Mammon",
    "Leviathan",
    "Satan",
    "Asmodeus",
    "Beelzebub",
    "Belphegor",
    "Diavolo",
    "Barbatos",
    "Simeon",
    "Luke",
    "Solomon",
    "Thirteen",
    "Mephistopheles",
    "Raphael",
];

// Allowed values of each filter on the rankings page.
const RANKING_FILTERS = {
    character: [...CHARACTERS, "LittleD"],
    type: ["Demon", "Memory"],
    rarity: ["UR+", "UR", "SSR", "SR", "R", "N"],
};

const isShortText = (value, maxLength) =>
    typeof value === "string" &&
    value.length <= maxLength &&
    !hasUnsafeText(value);

// The editable profile fields and what each accepts. Anything not listed here
// is ignored. Length limits match the inputs in views/account.pug.
const PROFILE_RULES = {
    name: (v) => isShortText(v, 10),
    id: (v) => isShortText(v, 20),
    // "" clears the date.
    joined: (v) =>
        v === "" ||
        (typeof v === "string" &&
            /^\d{4}-\d{2}-\d{2}$/.test(v) &&
            !Number.isNaN(Date.parse(v))),
    characters: (v) =>
        Array.isArray(v) &&
        v.length <= CHARACTERS.length &&
        v.every((c) => CHARACTERS.includes(c)),
    language: (v) => ["en", "jp", "zh"].includes(v),
    // A card's uniqueName, optionally with "_b"; same forbidden characters as
    // cardEdit.js. The client sends null when no card is selected.
    display: (v) =>
        v === null ||
        (typeof v === "string" && /^[^\\/:*?"<>|]{1,200}$/.test(v)),
    isPrivate: (v) => [true, false, "true", "false"].includes(v),
};

exports.updateUserProfile = [
    ...Object.entries(PROFILE_RULES).map(([field, isValid]) =>
        body(`updatedInfo.${field}`)
            .optional()
            .custom(isValid)
            .withMessage(`Invalid profile field: ${field}`)
    ),
    async function (req, res) {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.json({ err: true, message: errors.array()[0].msg });
        }

        const updatedInfo = req.body.updatedInfo || {};
        const update = {};
        for (const field of Object.keys(PROFILE_RULES)) {
            if (Object.hasOwn(updatedInfo, field)) {
                update[`profile.${field}`] = updatedInfo[field];
            }
        }

        await userService.updateUserData(req.user.name, update);

        return res.json({ err: false });
    },
];

exports.updateUserTree = async function (req, res) {
    const result = await userService.updateUserTree(
        req.user.name,
        req.body.node,
        req.body.isUnlocked
    );
    if (result == null) {
        return res.json({
            err: { message: "Something went wrong." },
        });
    }
    return res.json({ err: null });
};
