const cardService = require("../services/cardService");

const MAJOLISH_TYPES = [
    "bgm",
    "wallpaper",
    "clothing",
    "voice",
    "chat",
    "home_picture",
];
const CHARGE_SPEEDS = ["fast", "slow"];

// Search values come straight from the URL. Each page checks them before the
// database or the page title sees them; anything unknown counts as no search.

/** The item if it is on some devil's tree, otherwise "". */
async function getTreeItem(field, item) {
    const isKnown =
        typeof item === "string" &&
        item !== "" &&
        (await cardService.hasTreeNodes(field, item));
    return isKnown ? item : "";
}

const getOption = (options, value) => (options.includes(value) ? value : "");

exports.getDTRewardsPage = async function (req, res, next) {
    const item = await getTreeItem("dt.reward", req.query.item);
    let cards = [];
    let description =
        "Find out which cards give various rewards in their devil's trees";
    let title = "Devil's Tree Rewards";
    if (item) {
        cards = await cardService.getTreeNodesWithRewardItem(
            item,
            req.user,
            req.query.owned,
            req.query.locked
        );
        description =
            "A page with list of cards that gives " +
            item +
            " in their devil's trees";
        title += ": " + item;
    }

    return res.render("askKarasu", {
        title: title,
        description: description,
        cards: cards,
        path: "dt-rewards",
        search: item,
        query: req.query,
        user: req.user,
    });
};

exports.getUnlockItemsPage = async function (req, res, next) {
    const item = await getTreeItem("dt.requirements.name", req.query.item);
    let cards = [];
    let description = "Find out which items you need to unlock devil's tree";
    let title = "Items to Unlock Devil's Tree";
    if (item) {
        cards = await cardService.getTreeNodesWithUnlockItem(
            item,
            req.user,
            req.query.owned,
            req.query.locked
        );
        description =
            "A list of cards that needs " +
            item +
            " to unlock their devil's tree spaces";
        title += ": " + item;
    }

    return res.render("askKarasu", {
        title: title,
        description: description,
        cards: cards,
        path: "card-unlock-items",
        search: item,
        query: req.query,
        user: req.user,
    });
};

exports.getMajolishCardsPage = async function (req, res, next) {
    const item = getOption(MAJOLISH_TYPES, req.query.item);
    let cards = [];
    let description =
        "Find out which cards give Majolish rewards in their devil's trees";
    let title = "Majolish Rewards";
    if (item) {
        cards = await cardService.getTreeNodesWithMajolishType(
            item,
            req.user,
            req.query.owned,
            req.query.locked
        );
        description =
            "A list of cards with " + item + " as a devil's tree reward";
        title += ": " + item;
    }

    return res.render("askKarasu", {
        title: title,
        description: description,
        cards: cards,
        path: "majolish-cards",
        search: item,
        query: req.query,
        user: req.user,
    });
};

exports.getSkillChargeSpeedPage = async function (req, res, next) {
    const speed = getOption(CHARGE_SPEEDS, req.query.speed);
    let cards = [];
    let description = "Find out card charging speed";
    let title = "Fast/slow Charging Cards";

    if (speed) {
        cards = await cardService.getCardsWithChargeSpeed(
            speed,
            req.user,
            req.query.owned
        );
        description = "A list of " + speed + " charging cards";
        title =
            speed.charAt(0).toUpperCase() + speed.slice(1) + " Charging Cards";
    }

    return res.render("askKarasu", {
        title: title,
        description: description,
        cards: cards,
        path: "skill-charge-time",
        search: speed,
        query: req.query,
        user: req.user,
    });
};

exports.getSkillsPage = async function (req, res, next) {
    const { s } = req.query;
    const keyword = typeof s === "string" ? s.trim().slice(0, 100) : "";
    let cards = [];

    if (keyword) {
        cards = await cardService.findSkills(
            keyword,
            req.user,
            req.query.owned
        );
    }

    return res.render("askKarasu", {
        title: req.i18n.t("title.skills"),
        description: "",
        cards: cards,
        path: "skills",
        search: keyword,
        query: req.query,
        user: req.user,
    });
};
