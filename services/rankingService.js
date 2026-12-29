const cardService = require("./cardService");
const userService = require("./userService");

/**
 * Cards by number of users who favourited them, most first, with their `rank`.
 * Cards with the same number share a rank: 1, 2, 2, 3.
 * Cards nobody favourited are left out. `filters` are optional and must
 * already be validated: { character, type, rarity }.
 */
exports.getRanking = async function ({ character, type, rarity } = {}) {
    const query = {};
    if (character) query.characters = character;
    if (type) query.type = type;
    if (rarity) query.rarity = rarity;

    const [cards, counts] = await Promise.all([
        cardService.getCards(query, {
            name: 1,
            ja_name: 1,
            uniqueName: 1,
            _id: 0,
        }),
        userService.getFavouriteCounts(),
    ]);

    const ranking = cards
        .filter((card) => counts.has(card.uniqueName))
        .map(({ name, ja_name: jaName, uniqueName }) => ({
            name,
            jaName,
            uniqueName,
            total: counts.get(uniqueName),
        }))
        .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));

    let rank = 0;
    ranking.forEach((card, index) => {
        if (card.total !== ranking[index - 1]?.total) rank++;
        card.rank = rank;
    });
    return ranking;
};
