/* global PAGE, findSwappedNodes */

/**
 * Card edit page. PAGE is printed by cardEdit.pug.
 *
 * `base` is the card as saved, `current` is the card with the user's changes,
 * and `sent` is what is already saved or waiting for review. Nothing is sent
 * until the user checks the list of changes.
 */
$(document).ready(function () {
    const { card, isAdmin, savesDirectly, names, typeNames, text: T } = PAGE;

    const SINS = [
        "Pride",
        "Greed",
        "Envy",
        "Wrath",
        "Lust",
        "Gluttony",
        "Sloth",
    ];
    const STATS = { min: "Min", max: "Max", fdt: "FDT" };
    const REWARD_TYPES = [
        "item",
        "icon",
        "bgm",
        "wallpaper",
        "clothing",
        "voice",
        "chat",
        "skill_animation",
        "moving_picture",
        "home_picture",
        // Every card starts with these, so only admins change them
        ...(isAdmin ? ["level_up", "flower"] : []),
    ];
    // The skills each card type usually has, main one first. A few cards in the
    // game have another type's skill, so every card can have any of them.
    const COMMON_SKILLS = {
        Demon: ["Special Skill", "Ability"],
        Memory: ["Auto Skill"],
    };
    const OTHER_TYPE = card.type === "Demon" ? "Memory" : "Demon";
    const SKILL_TYPES = [
        ...COMMON_SKILLS[card.type],
        ...COMMON_SKILLS[OTHER_TYPE],
    ];
    const FLOWER_COST = {
        N: 10000,
        R: 20000,
        SR: 30000,
        SSR: 50000,
        UR: 80000,
        "UR+": 80000,
    };
    const RANK_UP_COSTS = {
        N: [3000],
        R: [3000, 4500],
        SR: [3000, 4500, 6000],
        SSR: [3000, 5000, 8000, 12000],
        UR: [3000, 5000, 8000, 12000, 20000],
        "UR+": [3000, 5000, 8000, 12000, 20000],
    };
    const REWARD_COSTS = [2000, 3000, 4500, 6000, 8000, 10000, 15000, 20000];
    const REWARD_COUNTS = [1, 3, 5, 10, 30, 100];
    const ITEM_AMOUNTS = [3, 5, 10, 15, 20, 25];
    const FIELDS = [
        "name",
        "uniqueName",
        "number",
        "type",
        "rarity",
        "ja_name",
        "source",
        "attribute",
        "characters",
        "animation",
    ];
    // The parts of a tree node, in the order they are asked for. The numbers
    // are positions in the list of required items.
    const PARTS = ["reward", "0", "1", "2", "cost"];

    const getTabs = () =>
        ["tree", "strength", "skills", "info"].concat(
            current.rarity === "UR+" ? ["animation"] : []
        );

    const DRAFT_KEY = `cardEdit:${PAGE.userName}:${card.uniqueName}`;
    const PAGE_PATH = location.pathname.replace(/\/edit\/?$/, "");

    /* Helpers */

    const clone = (value) => JSON.parse(JSON.stringify(value));
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const escapeHTML = (str) =>
        String(str ?? "").replace(
            /[&<>"']/g,
            (char) => `&#${char.charCodeAt(0)};`
        );
    const fill = (str, values) =>
        str.replace(/\{(\w+)\}/g, (_, key) => values[key]);
    const digits = (str) =>
        Number(str.normalize("NFKC").replace(/\D/g, "")) || null;
    const format = (number) =>
        number ? Number(number).toLocaleString("en") : "???";
    const times = (number) => `x${number}`;
    const image = (src, alt = "") =>
        `<img src="${escapeHTML(src)}" alt="${escapeHTML(alt)}">`;
    const rewardImage = (item) =>
        image(`/images/items/${encodeURIComponent(item)}.png`);
    const treeItemImage = (item) =>
        image(`/images/items/tree/${encodeURIComponent(item)}.png`, item);
    const typeImage = (type) => image(`/images/nodes/${type}.png`);
    const sinImage = (sin) =>
        image(`/images/attributes/${sin.toLowerCase()}.png`);
    const grimmImage = () => image("/images/grimm.png", "Grimm");

    /* Tree nodes */

    const isSaved = (node) => /^[0-9a-f]{24}$/.test(node._id);
    const isFixed = (node) =>
        node.type === "level_up" || node.type === "flower";
    const isUnknown = (node) => !node.reward || node.reward.startsWith("?");
    const isEmpty = function (node, part) {
        if (part === "reward") return isUnknown(node);
        if (part === "cost") return !node.grimmCost;
        const item = node.requirements[part];
        return !item || !item.name || !item.amount;
    };
    const hasGaps = (node) => PARTS.some((part) => isEmpty(node, part));
    const hasInput = (node) =>
        !isUnknown(node) ||
        Boolean(node.grimmCost) ||
        node.requirements.some((item) => item.name);
    const findNode = (from, id) => from.dt.find((node) => node._id === id);
    const newNodeId = () => `new-${Date.now()}-${Math.random()}`;

    /** Required items in a comparable form: empty ones are stored in two ways. */
    const itemList = (node) =>
        [0, 1, 2].map((i) => {
            const item = node.requirements[i] || {};
            return [item.name || "", item.amount || 0];
        });

    /** A copy of a card with everything the page can edit filled in. */
    function prepare(data) {
        const copy = clone(data);
        if (copy.source.length === 0) copy.source = ["???"];

        const saved = copy.skills;
        copy.skills = SKILL_TYPES.map((skillType) => ({
            skillType,
            title: "",
            description: "",
            ...saved.find((skill) => skill.skillType === skillType),
        }));

        SINS.forEach((sin) => {
            const values = copy.strength[sin.toLowerCase()];
            Object.keys(STATS).forEach((stat) => {
                values[stat] = values[stat] || 0;
            });
        });

        copy.animation = copy.animation || "";
        // New nodes in a pending edit have no id yet
        copy.dt.forEach((node) => {
            node._id = node._id || newNodeId();
        });
        return copy;
    }

    /* State */

    const base = prepare(card);
    let sent = PAGE.ownPending ? prepare(PAGE.ownPending) : clone(base);
    let hasPending = Boolean(PAGE.ownPending);
    let current = loadDraft() || clone(sent);
    let tab = "tree";
    let open = null; // the tree node being edited: { id, part, choosing, sin, search }
    let finished = false;

    function loadDraft() {
        try {
            const draft = JSON.parse(localStorage.getItem(DRAFT_KEY));
            return draft && draft.version === PAGE.version ? draft.data : null;
        } catch {
            return null;
        }
    }

    function saveDraft(isChanged) {
        try {
            if (isChanged) {
                const draft = { version: PAGE.version, data: current };
                localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
            } else {
                localStorage.removeItem(DRAFT_KEY);
            }
        } catch {
            // Storage is full or turned off: the page still works without it
        }
    }

    /* What changed */

    const sources = (data) =>
        data.source.map((source) => source.trim()).filter(Boolean);
    const fieldValue = function (data, field) {
        if (field === "source") return sources(data);
        if (field === "characters") return [...data.characters].sort();
        return data[field] ?? "";
    };
    const nodeName = (node) =>
        escapeHTML(isUnknown(node) ? "???" : node.reward) +
        (node.type === "item" && node.count ? ` x${format(node.count)}` : "");
    const nodeCost = (node) =>
        `<span class="grimm">${grimmImage()}${format(node.grimmCost)}</span>`;
    const nodeItems = (node) =>
        `<span class="item-list">${itemList(node)
            .map(
                ([name, amount]) =>
                    `<span title="${escapeHTML(name || "???")}">${
                        name
                            ? treeItemImage(name)
                            : image("/images/reward_placeholder.png", "???")
                    }${amount ? "x" + amount : "???"}</span>`
            )
            .join("")}</span>`;

    function showField(data, field) {
        const value = fieldValue(data, field);
        if (field === "animation") return T.animations[value || "none"];
        if (field === "type") return T.card_types[value];
        if (field === "source") {
            return value.map(escapeHTML).join("<br>") || T.empty;
        }
        if (field === "characters") {
            return (
                data.characters
                    .map((x) => escapeHTML(names[x] || x))
                    .join(", ") || T.empty
            );
        }
        if (field === "attribute") return names[value] || T.empty;
        return escapeHTML(value) || T.empty;
    }

    /**
     * Differences between two versions of the card, as
     * [{ key, label, removed, rows: [[name, old, new]] }]. Values are HTML.
     */
    function getChanges(from, to) {
        const changes = [];
        const add = (key, label, rows) => {
            if (rows.length > 0) changes.push({ key, label, rows });
        };

        to.dt.forEach((node) => {
            const old = findNode(from, node._id);
            if (!old) {
                if (!hasInput(node)) return;
                add(
                    `node:${node._id}`,
                    fill(T.new_node, { name: nodeName(node) }),
                    [
                        [T.reward, "", nodeName(node)],
                        [T.cost, "", nodeCost(node)],
                        [T.items, "", nodeItems(node)],
                    ]
                );
                return;
            }
            const rows = [];
            if (nodeName(old) !== nodeName(node)) {
                rows.push([T.reward, nodeName(old), nodeName(node)]);
            }
            if (old.type !== node.type) {
                rows.push([T.type, typeNames[old.type], typeNames[node.type]]);
            }
            if ((old.grimmCost || 0) !== (node.grimmCost || 0)) {
                rows.push([T.cost, nodeCost(old), nodeCost(node)]);
            }
            if (!same(itemList(old), itemList(node))) {
                rows.push([T.items, nodeItems(old), nodeItems(node)]);
            }
            add(
                `node:${node._id}`,
                nodeName(isUnknown(old) ? node : old),
                rows
            );
        });
        from.dt.forEach((node) => {
            if (findNode(to, node._id) || !(isSaved(node) || hasInput(node))) {
                return;
            }
            changes.push({
                key: `node:${node._id}`,
                label: fill(T.removed_node, { name: nodeName(node) }),
                removed: true,
                rows: [["", nodeName(node), T.removed_hint]],
            });
        });

        const strength = [];
        SINS.forEach((sin) => {
            const key = sin.toLowerCase();
            Object.keys(STATS).forEach((stat) => {
                const old = from.strength[key][stat];
                const value = to.strength[key][stat];
                if (old === value) return;
                strength.push([
                    `${names[sin]} ${STATS[stat]}`,
                    format(old),
                    format(value),
                ]);
            });
        });
        add("strength", T.tabs.strength, strength);

        to.skills.forEach((skill, i) => {
            const rows = ["title", "description"]
                .filter(
                    (key) => from.skills[i][key].trim() !== skill[key].trim()
                )
                .map((key) => [
                    T.skill[key],
                    escapeHTML(from.skills[i][key]),
                    escapeHTML(skill[key]) || T.empty,
                ]);
            add(`skill:${i}`, escapeHTML(skill.skillType), rows);
        });

        FIELDS.forEach((field) => {
            if (same(fieldValue(from, field), fieldValue(to, field))) return;
            add(`field:${field}`, T.fields[field], [
                ["", showField(from, field), showField(to, field)],
            ]);
        });
        return changes;
    }

    /** The parts of a change's key: "node:<id>", "skill:<position>", "field:<name>" or "strength". */
    function parseKey(key) {
        const [kind, ...rest] = key.split(":");
        return { kind, id: rest.join(":") };
    }

    /** Put one change back to what is saved. */
    function undoChange(key) {
        const { kind, id } = parseKey(key);
        if (kind === "strength") current.strength = clone(base.strength);
        if (kind === "skill") current.skills[id] = clone(base.skills[id]);
        if (kind === "field") current[id] = clone(base[id] ?? "");
        if (kind === "node") {
            const old = findNode(base, id);
            current.dt = current.dt.filter((node) => node._id !== id);
            if (old) current.dt.push(clone(old));
        }
    }

    /** Things to fix before sending, and things that just look forgotten. */
    function getProblems(changes) {
        const changed = new Set(changes.map((change) => change.key));
        const errors = [];
        const warnings = [];
        if (!current.name || !current.uniqueName) errors.push(T.problems.name);
        if (
            changed.has("field:uniqueName") &&
            /[\\/:*?"<>| ]/.test(current.uniqueName)
        ) {
            errors.push(T.problems.unique_name);
        }
        if (changed.has("field:number") && !current.number) {
            errors.push(T.problems.number);
        }
        if (changed.has("field:ja_name") && !current.ja_name.trim()) {
            errors.push(T.problems.ja_name);
        }
        current.skills.forEach((skill, i) => {
            if (!changed.has(`skill:${i}`)) return;
            if (!skill.title.trim() !== !skill.description.trim()) {
                errors.push(
                    fill(T.problems.skill, {
                        name: escapeHTML(skill.skillType),
                    })
                );
            }
        });
        current.dt.forEach((node) => {
            if (!changed.has(`node:${node._id}`)) return;
            node.requirements.forEach((item) => {
                if (!item.name || item.amount) return;
                warnings.push(
                    `${nodeName(node)}: ${fill(T.how_many, {
                        name: escapeHTML(item.name),
                    })}`
                );
            });
        });
        findSwappedNodes(base.dt, current.dt).forEach(({ from, to }) => {
            const name = `${nodeName(from)} → ${nodeName(to)}`;
            warnings.push(fill(T.problems.swap, { name }));
        });
        return { errors, warnings };
    }

    /** The card to send. What the user didn't change goes back as it was. */
    function getCardData() {
        const changed = new Set(
            getChanges(base, current).map((change) => change.key)
        );
        const isChanged = (kind) =>
            [...changed].some((key) => key.startsWith(kind));

        const data = {
            strength: isChanged("strength") ? current.strength : card.strength,
            skills: card.skills,
        };
        FIELDS.forEach((field) => {
            data[field] = changed.has(`field:${field}`)
                ? current[field]
                : card[field];
        });
        if (changed.has("field:source")) data.source = sources(current);
        if (isChanged("skill")) {
            data.skills = current.skills
                .map((skill) => ({
                    skillType: skill.skillType,
                    title: skill.title.trim(),
                    description: skill.description.trim(),
                }))
                .filter((skill) => skill.title || skill.description);
        }

        data.dt = current.dt
            .filter((node) => isSaved(node) || hasInput(node))
            .map((node) =>
                isSaved(node) && !changed.has(`node:${node._id}`)
                    ? card.dt.find((old) => old._id === node._id)
                    : getNodeData(node)
            );
        const removed = base.dt.filter(
            (node) => isSaved(node) && !findNode(current, node._id)
        );
        if (removed.length > 0) {
            data.removedNodes = removed.map((node) => node._id);
        }
        return data;
    }

    function getNodeData(node) {
        const items = itemList(node);
        const data = {
            reward: isUnknown(node) ? "???" : node.reward.trim(),
            type: node.type,
            count: node.count || undefined,
            grimmCost: node.grimmCost || null,
            requirements: items.some(([name]) => name)
                ? items.map(([name, amount]) => ({
                      name,
                      amount: amount || null,
                  }))
                : [],
        };
        return isSaved(node) ? { _id: node._id, ...data } : data;
    }

    /* Drawing: devil's tree */

    /**
     * Unlocked nodes are saved by id, so a known reward has to stay with its
     * id. Only admins change one; others can still fill in how many it gives.
     */
    function hasFixedName(node) {
        const old = findNode(base, node._id);
        return Boolean(!isAdmin && old && !isUnknown(old));
    }

    function isRewardLocked(node) {
        if (!hasFixedName(node)) return false;
        const old = findNode(base, node._id);
        return old.type !== "item" || Boolean(old.count);
    }

    const byCost = (a, b) =>
        (a.grimmCost || Infinity) - (b.grimmCost || Infinity) || 0;

    /** Rows stay where they are while they are being filled in. */
    function bySavedCost(a, b) {
        const oldA = findNode(base, a._id);
        const oldB = findNode(base, b._id);
        if (oldA && oldB) return byCost(oldA, oldB);
        return Boolean(oldB) - Boolean(oldA); // new nodes last
    }

    function getSection(node) {
        const old = findNode(base, node._id);
        if (old && hasGaps(old)) return "missing";
        return old && isFixed(old) ? "level_up" : "rewards";
    }

    function drawTree() {
        return ["missing", "rewards", "level_up"]
            .map((section) => {
                const inSection = (node) => getSection(node) === section;
                const nodes = current.dt.filter(inSection).sort(bySavedCost);
                const removed = base.dt.filter(
                    (node) => inSection(node) && !findNode(current, node._id)
                );
                const canAdd = section === "rewards";
                if (!nodes.length && !removed.length && !canAdd) return "";
                return `
                    <div class="ribbon ${section}"><b>${T.sections[section]}</b><i></i></div>
                    ${nodes.map(drawNode).join("")}
                    ${removed.map(drawRemovedNode).join("")}
                    ${canAdd ? `<button type="button" class="add-node" data-do="addNode">＋ ${T.add_node}</button>` : ""}`;
            })
            .join("");
    }

    function drawNode(node) {
        const isOpen = open && open.id === node._id;
        return `
            <div class="node ${isOpen ? "open" : ""}" data-node="${escapeHTML(node._id)}">
                <div class="node-row" data-do="toggleNode" data-k="${escapeHTML(node._id)}">${drawNodeRow(node)}</div>
                ${isOpen ? drawQuestion(node) : ""}
            </div>`;
    }

    const drawRemovedNode = (node) => `
        <div class="node removed">
            <span>${fill(T.will_be_removed, { name: `<s>${nodeName(node)}</s>` })}</span>
            <button type="button" class="link" data-do="undoNode" data-k="${escapeHTML(node._id)}">${T.undo}</button>
        </div>`;

    /** One clickable part of a node's row. `value` gets what to compare for the "changed" colour. */
    function drawCell(node, { part, className = part, content, label, value }) {
        const old = findNode(base, node._id);
        const isActive = Boolean(
            open && open.id === node._id && open.part === part
        );
        const isChanged =
            !isEmpty(node, part) && (!old || !same(value(old), value(node)));
        return `<button type="button" class="part ${className} ${isChanged ? "changed" : ""} ${isActive ? "active" : ""}"
            data-do="openPart" data-k="${escapeHTML(node._id)}" data-part="${part}"
            aria-expanded="${isActive}" aria-label="${escapeHTML(label)}">${content}</button>`;
    }

    function drawReward(node) {
        const icon =
            node.type === "item"
                ? rewardImage(node.reward)
                : typeImage(node.type);
        const known = `${icon}<span><b>${nodeName(node)}</b><small>${typeNames[node.type]}</small></span>`;
        if (isRewardLocked(node)) {
            return `<div class="part reward">${known}</div>`;
        }
        return drawCell(node, {
            part: "reward",
            content: isUnknown(node)
                ? `<span class="blank">＋</span><span class="todo">${T.add_reward}</span>`
                : known,
            label: isUnknown(node)
                ? T.add_reward
                : `${T.reward}: ${node.reward}`,
            value: (x) => [x.type, x.reward, x.count || 0],
        });
    }

    const drawItem = (node, [name, amount], i) =>
        drawCell(node, {
            part: String(i),
            className: "item",
            content: name
                ? `${treeItemImage(name)}${amount ? times(amount) : `<span class="todo">x?</span>`}`
                : `<span class="blank">＋</span><span class="todo">${T.item}</span>`,
            label: name ? `${name} x${amount || "?"}` : T.which_item,
            value: (x) => itemList(x)[i],
        });

    const drawCost = (node) =>
        drawCell(node, {
            part: "cost",
            content: node.grimmCost
                ? grimmImage() + format(node.grimmCost)
                : `<span class="todo">＋ ${T.add_cost}</span>`,
            label: T.how_much,
            value: (x) => x.grimmCost || 0,
        });

    function drawNodeRow(node) {
        const id = escapeHTML(node._id);
        const old = findNode(base, node._id);
        const isOpen = open && open.id === node._id;
        const isChanged =
            old &&
            getChanges({ ...base, dt: [old] }, { ...base, dt: [node] }).length >
                0;
        const items = itemList(node).map((item, i) => drawItem(node, item, i));
        return `${drawReward(node)}<div class="items">${items.join("")}</div>${drawCost(node)}
            <div class="actions">
                ${isChanged ? `<button type="button" class="link" data-do="undoNode" data-k="${id}">${T.undo}</button>` : ""}
                <button type="button" class="pencil" data-do="toggleNode" data-k="${id}" aria-label="${isOpen ? T.close : T.edit}">${isOpen ? "✕" : "✎"}</button>
            </div>`;
    }

    /* Drawing: the question under an open tree node */

    function drawChips(numbers, value, label) {
        return `<div class="chips">
            ${numbers.map((x) => `<button type="button" class="chip ${x === value ? "active" : ""}" data-do="pickNumber" data-k="${x}">${label(x)}</button>`).join("")}
            <input class="field small" data-number inputmode="numeric" placeholder="${T.other}" aria-label="${T.other}" value="${value && !numbers.includes(value) ? value : ""}">
        </div>`;
    }

    const drawSteps = (list, active, action, icon, label) =>
        list
            .map(
                (x) =>
                    `<button type="button" class="${x === active ? "active" : ""}" data-do="${action}" data-k="${x}" aria-pressed="${x === active}">${icon(x)}${label(x)}</button>`
            )
            .join("");

    const drawHowMany = (icon, name, changeText) =>
        `<h6>${icon}<span>${fill(T.how_many, { name: escapeHTML(name) })}</span>
            ${changeText ? `<button type="button" class="link" data-do="choose">${changeText}</button>` : ""}</h6>`;

    function drawRewardQuestion(node) {
        const isItem = node.type === "item";
        if (isItem && !isUnknown(node) && !open.choosing) {
            return (
                drawHowMany(
                    rewardImage(node.reward),
                    node.reward,
                    hasFixedName(node) ? "" : T.change_reward
                ) + drawChips(REWARD_COUNTS, node.count, times)
            );
        }
        const types = drawSteps(
            REWARD_TYPES,
            node.type,
            "pickType",
            typeImage,
            (x) => typeNames[x]
        );
        const search = `<input class="field" id="itemSearch" placeholder="${T.search_items}" aria-label="${T.search_items}" value="${escapeHTML(open.search)}">
            <div class="tiles scroll" id="rewardTiles">${drawRewardTiles(node)}</div>`;
        const name = `<input class="field" data-reward-name placeholder="${T.reward_name}" aria-label="${T.reward_name}" value="${isUnknown(node) ? "" : escapeHTML(node.reward)}">`;
        return `<h6>${T.which_reward}</h6>
            <div class="steps types">${types}</div>${isItem ? search : name}`;
    }

    function drawItemQuestion(node) {
        const item = node.requirements[open.part];
        if (item.name && !open.choosing) {
            return (
                drawHowMany(
                    treeItemImage(item.name),
                    item.name,
                    T.change_item
                ) + drawChips(ITEM_AMOUNTS, item.amount, times)
            );
        }
        const sins = drawSteps(
            SINS,
            open.sin,
            "pickSin",
            sinImage,
            (x) => names[x]
        );
        const tiles = PAGE.treeItems
            .filter((x) => x.endsWith(`(${open.sin})`))
            .map((x) => {
                const label = x.replace(/ \([^)]*\)$/, "");
                const isActive = x === item.name;
                return drawTile(
                    x,
                    "pickItem",
                    treeItemImage(x),
                    label,
                    isActive
                );
            })
            .join("");
        return `<h6>${T.which_item}</h6>
            <div class="steps">${sins}</div>
            <div class="tiles">${tiles}</div>`;
    }

    const drawCostQuestion = (node) =>
        `<h6>${T.how_much}</h6>${drawChips(getUsualCosts(node), node.grimmCost, format)}`;

    function drawQuestion(node) {
        const drawPart = { reward: drawRewardQuestion, cost: drawCostQuestion };
        const question = (drawPart[open.part] || drawItemQuestion)(node);

        const isNew = !findNode(base, node._id);
        const canRemove = isNew || isAdmin;
        return `<div class="question">${question}
            <div class="question-footer">
                ${canRemove ? `<button type="button" class="link" data-do="removeNode" data-k="${escapeHTML(node._id)}">${T.remove_node}</button>` : ""}
                <span id="next">${drawNext(node)}</span>
            </div>
        </div>`;
    }

    const drawTile = (value, action, icon, label, isActive) =>
        `<button type="button" class="tile ${isActive ? "active" : ""}" data-do="${action}" data-k="${escapeHTML(value)}">${icon}${escapeHTML(label)}</button>`;

    function drawRewardTiles(node) {
        const search = open.search.trim();
        const list = search
            ? [...PAGE.rewardItems, ...PAGE.treeItems].filter((x) =>
                  x.toLowerCase().includes(search.toLowerCase())
              )
            : PAGE.rewardItems;
        const tiles = list
            .slice(0, 60)
            .map((x) =>
                drawTile(x, "pickReward", rewardImage(x), x, x === node.reward)
            )
            .join("");
        return (
            tiles ||
            `<p class="not-listed">${T.not_listed}
                <button type="button" class="chip" data-do="pickReward" data-k="${escapeHTML(search)}">${fill(T.use_name, { name: escapeHTML(search) })}</button></p>`
        );
    }

    function getUsualCosts(node) {
        if (node.type === "flower") return [FLOWER_COST[current.rarity]];
        if (node.type === "level_up") return RANK_UP_COSTS[current.rarity];
        return REWARD_COSTS;
    }

    const getNextPart = (node) =>
        PARTS.slice(PARTS.indexOf(open.part) + 1).find((part) =>
            isEmpty(node, part)
        );

    function drawNext(node) {
        const hasNext = getNextPart(node) !== undefined;
        return isEmpty(node, open.part)
            ? `<button type="button" class="link" data-do="next">${hasNext ? T.skip : T.leave_empty}</button>`
            : `<button type="button" class="btn btn-primary" data-do="next">${hasNext ? T.next : T.done}</button>`;
    }

    /* Drawing: other tabs */

    function getValue(data, path) {
        return path.split(".").reduce((x, key) => x?.[key], data);
    }

    /** Whether empty fields of a skill are missing, or just not on this card. */
    function isSkillExpected(skill) {
        if (skill.title || skill.description) return true;
        const common = COMMON_SKILLS[current.type];
        const hasOtherSkill = current.skills.some(
            (x) => !common.includes(x.skillType) && x.title
        );
        return skill.skillType === common[0] && !hasOtherSkill;
    }

    /** Marks a field as changed, or as something we'd like to know. */
    function fieldState(path) {
        const value = getValue(current, path);
        if (!same(getValue(base, path) ?? "", value ?? "")) return "changed";
        const [kind, i] = path.split(".");
        if (kind === "skills" && !isSkillExpected(current.skills[i])) return "";
        return !value || value === "???" ? "missing" : "";
    }

    const drawField = (path, attributes = "") =>
        `<input class="field ${fieldState(path)}" data-path="${path}" value="${escapeHTML(getValue(current, path) || "")}" ${attributes}>`;

    const drawSelect = (path, options, labels = {}) =>
        `<select class="field ${fieldState(path)}" data-path="${path}" aria-label="${T.fields[path]}">${options.map((x) => `<option value="${x}" ${x === getValue(current, path) ? "selected" : ""}>${labels[x] || x}</option>`).join("")}</select>`;

    function drawInfo() {
        // Keep characters that aren't in the usual list
        const characters = [
            ...PAGE.characters,
            ...base.characters.filter((x) => !PAGE.characters.includes(x)),
        ];
        const group = (label, content, size = "col-12") =>
            `<div class="form-group ${size}"><label>${label}</label>${content}</div>`;
        const half = "col-12 col-md-6";
        const adminOnly = isAdmin ? "" : "readonly";
        const drawFixed = (field) =>
            `<input class="field" value="${showField(card, field)}" aria-label="${T.fields[field]}" readonly>`;
        const labelled = (field, attributes = "") =>
            drawField(field, `aria-label="${T.fields[field]}" ${attributes}`);

        return `<div class="form-row">
            ${group(T.fields.name, labelled("name", adminOnly), half)}
            ${group(T.fields.ja_name, labelled("ja_name"), half)}
            ${isAdmin ? group(T.fields.uniqueName, `${labelled("uniqueName")}<small class="form-text text-muted">${T.unique_name_hint}</small>`) : ""}
            ${group(
                T.fields.source,
                `<div class="sources">
                    ${current.source.map((_, i) => drawField(`source.${i}`, `aria-label="${T.fields.source} ${i + 1}"`)).join("")}
                    <button type="button" class="btn text-primary" data-do="removeSource" aria-label="${T.remove_source}">&minus;</button>
                    <button type="button" class="btn text-primary" data-do="addSource" aria-label="${T.add_source}">&plus;</button>
                </div>
                <small class="form-text text-muted">${T.source_hint}</small>`
            )}
            ${group(T.fields.type, isAdmin ? drawSelect("type", Object.keys(T.card_types), T.card_types) : drawFixed("type"))}
            ${group(T.fields.rarity, isAdmin ? drawSelect("rarity", Object.keys(RANK_UP_COSTS)) : drawFixed("rarity"))}
            ${group(T.fields.attribute, drawSelect("attribute", SINS, names))}
            ${group(
                T.fields.characters,
                characters
                    .map(
                        (x, i) => `<div class="custom-control custom-checkbox">
                            <input class="custom-control-input" type="checkbox" id="character${i}" data-character="${escapeHTML(x)}" ${current.characters.includes(x) ? "checked" : ""}>
                            <label class="custom-control-label" for="character${i}">${escapeHTML(names[x] || x)}</label>
                        </div>`
                    )
                    .join("")
            )}
            ${isAdmin ? group(T.fields.number, labelled("number", 'inputmode="numeric"')) : ""}
        </div>`;
    }

    function drawSkills() {
        const skills = current.skills.map((skill, i) => {
            const path = `skills.${i}.description`;
            const type = escapeHTML(skill.skillType);
            const common = Object.keys(COMMON_SKILLS).find((x) =>
                COMMON_SKILLS[x].includes(skill.skillType)
            );
            const note = fill(T.skill.common, { type: T.card_types[common] });
            return `<h5 class="mt-4">${type} <small class="text-muted">${note}</small></h5>
                <div class="form-group"><label>${T.skill.title}</label>${drawField(`skills.${i}.title`, `aria-label="${type}: ${T.skill.title}"`)}</div>
                <div class="form-group"><label>${T.skill.description}</label>
                    <textarea rows="3" class="field ${fieldState(path)}" data-path="${path}" aria-label="${type}: ${T.skill.description}">${escapeHTML(skill.description)}</textarea></div>`;
        });
        return `<div class="notice">${T.skill.hint} ${T.skill.hint_effect}<br>${T.skill.hint_types}</div>${skills.join("")}`;
    }

    function drawStrength() {
        const row = (sin) => `<tr>
            <th scope="row">${sinImage(sin)} <span class="d-none d-md-inline">${names[sin]}</span></th>
            ${Object.keys(STATS)
                .map((stat) => {
                    const path = `strength.${sin.toLowerCase()}.${stat}`;
                    return `<td>${drawField(path, `inputmode="numeric" aria-label="${names[sin]} ${STATS[stat]}"`)}</td>`;
                })
                .join("")}</tr>`;
        return `<p>${T.strength_hint}</p>
            <table class="strength">
                <tr><td></td>${Object.values(STATS)
                    .map((stat) => `<th scope="col">${stat}</th>`)
                    .join("")}</tr>
                ${SINS.map(row).join("")}
            </table>`;
    }

    const drawAnimation = () =>
        `<p>${T.animation_hint}</p>` +
        ["", "battle", "homescreen"]
            .map(
                (x) => `<div class="custom-control custom-radio mb-2">
                    <input class="custom-control-input" type="radio" name="animation" id="animation-${x}" value="${x}" ${current.animation === x ? "checked" : ""}>
                    <label class="custom-control-label" for="animation-${x}">${T.animations[x || "none"]}</label>
                </div>`
            )
            .join("");

    /* Drawing: page */

    function countMissing() {
        const isMissing = (path) => fieldState(path) === "missing";
        return {
            tree: current.dt.filter(
                (node) =>
                    hasGaps(node) &&
                    (findNode(base, node._id) || hasInput(node))
            ).length,
            strength: Object.keys(STATS).filter((stat) =>
                SINS.some((sin) => !current.strength[sin.toLowerCase()][stat])
            ).length,
            skills: current.skills.filter(
                (_, i) =>
                    isMissing(`skills.${i}.title`) ||
                    isMissing(`skills.${i}.description`)
            ).length,
            info: isMissing("ja_name") ? 1 : 0,
        };
    }

    function drawTabs() {
        const missing = countMissing();
        return `<div class="edit-tabs" role="tablist">${getTabs()
            .map(
                (x) =>
                    `<button type="button" role="tab" class="${tab === x ? "active" : ""}" aria-selected="${tab === x}" data-do="openTab" data-k="${x}">${T.tabs[x]}${missing[x] ? `<span class="count" title="${T.missing}" aria-label="${T.missing}: ${missing[x]}">${missing[x]}</span>` : ""}</button>`
            )
            .join("")}</div>`;
    }

    const drawFinished = () => `<div class="text-center py-4">
        <h5>${savesDirectly ? T.saved : T.waiting}</h5>
        <p>${savesDirectly ? "" : T.follow}</p>
        ${
            savesDirectly
                ? `<a class="btn btn-primary" href="${getCardURL()}">${T.back}</a>`
                : `<a class="btn btn-primary" href="/user/edits">${T.my_edits}</a>
                    <button type="button" class="btn btn-outline-primary" data-do="editAgain">${T.edit_again}</button>`
        }
    </div>`;

    const getCardURL = () =>
        "/card/" + encodeURIComponent(current.name.replace(/ /g, "_"));

    const drawTab = {
        tree: drawTree,
        strength: drawStrength,
        skills: drawSkills,
        info: drawInfo,
        animation: drawAnimation,
    };

    const $editor = $("#editor");
    const $bar = $("#changesBar");
    const dialog = $("#checkDialog")[0];

    function draw() {
        const focused = document.activeElement?.dataset || {};
        // Undoing a rarity change can take the animation tab away
        if (!getTabs().includes(tab)) tab = "info";
        $editor.html(
            `<div class="card mb-3"><div class="card-body">${
                finished
                    ? drawFinished()
                    : `${hasPending ? `<div class="notice">${T.own_pending}</div>` : ""}
                        ${drawTabs()}<div role="tabpanel">${drawTab[tab]()}</div>`
            }</div></div>`
        );
        drawBar();

        // Everything was replaced, so put keyboard users back where they were
        if (!focused.do) return;
        const $same = $editor.find("[data-do]").filter(function () {
            return (
                this.dataset.do === focused.do &&
                this.dataset.k === focused.k &&
                this.dataset.part === focused.part
            );
        });
        const target =
            $same[0] ||
            $editor.find(".part.active")[0] ||
            $editor.find("button")[0];
        target?.focus({ preventScroll: true });
    }

    function drawBar() {
        const isChanged = !finished && getChanges(sent, current).length > 0;
        const count = isChanged ? getChanges(base, current).length : 0;
        saveDraft(isChanged);
        $("body").toggleClass("has-changes", isChanged);
        $bar.prop("hidden", !isChanged).html(
            `<div class="container">
                <b>${fill(count === 1 ? T.change : T.changes, { n: count })}</b>
                <button type="button" class="btn btn-outline-primary" data-do="discard">${T.discard}</button>
                <button type="button" class="btn btn-primary" data-do="check">${savesDirectly ? T.check_save : T.check_send}</button>
            </div>`
        );
    }

    /** After typing: update everything except the field being typed in. */
    function refreshOpenNode() {
        const node = findNode(current, open.id);
        $editor.find(".node.open .node-row").html(drawNodeRow(node));
        $("#next").html(drawNext(node));
        refreshTabs();
    }

    function refreshTabs() {
        $editor.find(".edit-tabs").replaceWith(drawTabs());
        drawBar();
    }

    function keepOpenNodeInView() {
        const node = $editor.find(".node.open")[0];
        if (!node) return;
        const top = document.querySelector("nav.fixed-top").offsetHeight + 8;
        const bottom = window.innerHeight - ($bar[0].offsetHeight || 0) - 8;
        const box = node.getBoundingClientRect();
        if (box.top < top || box.height > bottom - top) {
            window.scrollBy(0, box.top - top);
        } else if (box.bottom > bottom) {
            window.scrollBy(0, box.bottom - bottom);
        }
    }

    /* Check and send */

    function drawCheck(message = "") {
        const changes = getChanges(base, current);
        const { errors, warnings } = getProblems(changes);
        const row = ([name, old, value]) => `<div class="change-row">
            <span>${name}</span>
            <span>${old ? `<span class="old">${old}</span> <span aria-hidden="true">→</span> ` : ""}<b>${value}</b></span></div>`;
        const list = changes
            .map(
                (change) => `<div class="change">
                    <div class="change-title"><b>${change.label}</b>
                        <button type="button" class="link" data-do="undoChange" data-k="${escapeHTML(change.key)}">${T.undo}</button>
                        ${change.removed ? "" : `<button type="button" class="link" data-do="editChange" data-k="${escapeHTML(change.key)}">${T.edit}</button>`}
                    </div>${change.rows.map(row).join("")}</div>`
            )
            .join("");
        const problems = [...errors, ...warnings, message].filter(Boolean);
        const canSend = changes.length > 0 && errors.length === 0;

        $(dialog).html(`
            <div class="dialog-title"><h2>${savesDirectly ? T.check_save : T.check_send}</h2>
                <button type="button" class="close" data-do="closeCheck" aria-label="${T.close}">&times;</button></div>
            <div class="dialog-body">
                ${problems.length ? `<div class="notice warning" role="alert">${problems.join("<br>")}</div>` : ""}
                ${list || `<p>${T.no_changes}</p>`}
            </div>
            <div class="dialog-footer">
                <button type="button" class="btn btn-outline-primary" data-do="closeCheck">${T.keep_editing}</button>
                <button type="button" class="btn btn-primary" data-do="send" ${canSend ? "" : "disabled"}>${savesDirectly ? T.save : T.send}</button>
            </div>`);
    }

    function askToReplace() {
        $(dialog)
            .find(".dialog-body")
            .html(`<div class="notice">${T.replace}</div>`);
        $(dialog).find("[data-do='send']").text(T.replace_button);
    }

    function submit() {
        if (savesDirectly) {
            // As JSON: a form would lose empty lists and numbers
            return $.ajax({
                url: location.pathname,
                method: "POST",
                contentType: "application/json",
                data: JSON.stringify({
                    cardData: getCardData(),
                    version: PAGE.version,
                }),
            });
        }
        return $.post(hasPending ? "/suggestion/replace" : "/suggestion/add", {
            page: PAGE_PATH,
            data: JSON.stringify(getCardData()),
            version: PAGE.version,
        });
    }

    function send() {
        const $button = $(dialog)
            .find("[data-do='send']")
            .prop("disabled", true);
        submit()
            .done(function (result) {
                if (result.err) {
                    drawCheck(escapeHTML(result.message));
                    return;
                }
                sent = clone(current);
                hasPending = !savesDirectly;
                finished = true;
                open = null;
                dialog.close();
                draw();
                window.scrollTo(0, 0);
            })
            .fail(function (xhr) {
                const result = xhr.responseJSON || {};
                if (result.code === "DUPLICATE_PENDING") {
                    hasPending = true; // the next click replaces it
                    askToReplace();
                    $button.prop("disabled", false);
                    return;
                }
                drawCheck(escapeHTML(result.message || T.failed));
            });
    }

    /* Editing the tree */

    function openPart(id, part) {
        closeUnfinishedReward(id);
        const node = findNode(current, id);
        while (node.requirements.length < 3) {
            node.requirements.push({ name: "", amount: null });
        }
        const item = node.requirements[part];
        const sin = item && item.name && item.name.match(/\((\w+)\)$/);
        open = {
            id,
            part,
            choosing: false,
            sin: sin && SINS.includes(sin[1]) ? sin[1] : current.attribute,
            search: "",
        };
        draw();
        keepOpenNodeInView();
    }

    /** Looking at another type without picking a reward shouldn't clear it. */
    function closeUnfinishedReward(nextId) {
        if (!open || open.id === nextId) return;
        const node = findNode(current, open.id);
        const old = node && findNode(base, open.id);
        if (node && old && isUnknown(node) && !isUnknown(old)) {
            node.type = old.type;
            node.reward = old.reward;
            node.count = old.count;
        }
    }

    function closeNode() {
        closeUnfinishedReward();
        open = null;
        draw();
    }

    function openNode(id) {
        const node = findNode(current, id);
        const start =
            isFixed(node) || isRewardLocked(node) ? PARTS.slice(1) : PARTS;
        openPart(id, start.find((part) => isEmpty(node, part)) || start[0]);
    }

    function goToNext() {
        const next = getNextPart(findNode(current, open.id));
        if (next === undefined) closeNode();
        else openPart(open.id, next);
    }

    /** The number asked for: how many of the reward or item, or the cost. */
    function setNumber(value) {
        const node = findNode(current, open.id);
        if (open.part === "reward") node.count = value;
        else if (open.part === "cost") node.grimmCost = value;
        else node.requirements[open.part].amount = value;
    }

    /* Clicks. Each action gets data-k and the clicked element. */

    const actions = {
        openTab(key) {
            closeUnfinishedReward();
            open = null;
            tab = key;
            history.replaceState(null, "", `#${key}`);
            draw();
        },
        toggleNode(id) {
            if (open && open.id === id) closeNode();
            else openNode(id);
        },
        openPart(id, element) {
            const part = element.dataset.part;
            if (open && open.id === id && open.part === part) closeNode();
            else openPart(id, part);
        },
        next: goToNext,
        choose() {
            open.choosing = true;
            draw();
            keepOpenNodeInView();
        },
        pickNumber(value) {
            setNumber(Number(value));
            goToNext();
        },
        pickType(type) {
            const node = findNode(current, open.id);
            if (node.type !== type) {
                const old = findNode(base, open.id);
                const isOld = old && old.type === type;
                node.type = type;
                node.reward = isOld ? old.reward : "";
                node.count = isOld ? old.count : null;
            }
            open.choosing = true;
            draw();
        },
        pickReward(item) {
            const node = findNode(current, open.id);
            if (node.reward !== item) {
                const old = findNode(base, open.id);
                node.reward = item;
                node.count = old && old.reward === item ? old.count : null;
            }
            open.choosing = false;
            draw();
            keepOpenNodeInView();
        },
        pickSin(sin) {
            open.sin = sin;
            draw();
        },
        pickItem(item) {
            findNode(current, open.id).requirements[open.part].name = item;
            open.choosing = false;
            draw();
            keepOpenNodeInView();
        },
        addNode() {
            const node = {
                _id: newNodeId(),
                reward: "",
                type: "item",
                count: null,
                grimmCost: null,
                requirements: [],
            };
            current.dt.push(node);
            openPart(node._id, "reward");
        },
        removeNode(id) {
            current.dt = current.dt.filter((node) => node._id !== id);
            open = null;
            draw();
        },
        undoNode(id) {
            undoChange(`node:${id}`);
            open = null;
            draw();
        },
        addSource() {
            current.source.push("");
            draw();
            $editor.find(".sources input").last().trigger("focus");
        },
        removeSource() {
            if (current.source.length > 1) current.source.pop();
            draw();
        },
        discard() {
            current = clone(sent);
            open = null;
            draw();
        },
        check() {
            closeUnfinishedReward();
            open = null;
            draw();
            drawCheck();
            dialog.showModal();
        },
        closeCheck() {
            dialog.close();
        },
        undoChange(key) {
            undoChange(key);
            draw();
            drawCheck();
        },
        editChange(key) {
            dialog.close();
            const { kind, id } = parseKey(key);
            if (kind === "node") {
                tab = "tree";
                openNode(id);
                return;
            }
            const tabs = { strength: "strength", skill: "skills" };
            const fieldTab = id === "animation" ? "animation" : "info";
            actions.openTab(tabs[kind] || fieldTab);
        },
        editAgain() {
            finished = false;
            draw();
        },
        send,
    };

    $(document).on("click", ".card-edit [data-do]", function (e) {
        e.stopPropagation(); // buttons are inside a clickable row
        actions[this.dataset.do](this.dataset.k, this);
    });

    /* Typing */

    $editor.on("input", "[data-number]", function () {
        setNumber(digits(this.value));
        $editor.find(".question .chip.active").removeClass("active");
        refreshOpenNode();
    });

    $editor.on("input", "[data-reward-name]", function () {
        findNode(current, open.id).reward = this.value;
        refreshOpenNode();
    });

    $editor.on("input", "#itemSearch", function () {
        open.search = this.value;
        $("#rewardTiles").html(drawRewardTiles(findNode(current, open.id)));
    });

    $editor.on("keydown", "[data-number], [data-reward-name]", function (e) {
        // isComposing: Enter also picks a word while typing Japanese or Chinese
        if (e.key !== "Enter" || e.originalEvent.isComposing) return;
        e.preventDefault();
        goToNext();
    });

    $editor.on("input", "[data-path]", function () {
        const path = this.dataset.path.split(".");
        const key = path.pop();
        const target = path.reduce((x, step) => x[step], current);
        const isNumber = path[0] === "strength" || key === "number";
        target[key] = isNumber ? digits(this.value) || 0 : this.value;

        if (this.dataset.path === "name") {
            current.uniqueName = this.value
                .replace(/[\\/:*?"<>|]/g, "")
                .replace(/ /g, "_");
            $editor.find("[data-path='uniqueName']").val(current.uniqueName);
        }
        $(this)
            .removeClass("changed missing")
            .addClass(fieldState(this.dataset.path));
        refreshTabs();
    });

    $editor.on("change", "[data-character]", function () {
        const name = this.dataset.character;
        current.characters = current.characters.filter((x) => x !== name);
        if (this.checked) current.characters.push(name);
        refreshTabs();
    });

    $editor.on("change", "[name='animation']", function () {
        current.animation = this.value;
        refreshTabs();
    });

    // Some items have no picture. "error" doesn't bubble, so catch it on the way down.
    document.addEventListener(
        "error",
        function (e) {
            const img = e.target;
            if (img.tagName !== "IMG" || !img.closest("#editor, dialog"))
                return;
            if (img.dataset.failed) return;
            img.dataset.failed = true;
            img.src = "/images/nodes/item.png";
        },
        true
    );

    /* Start, at the part of the card the link was for */

    const spot = location.hash.slice(1);
    const linkedNode = spot.startsWith("node-") && spot.slice("node-".length);
    if (getTabs().includes(spot)) tab = spot;
    if (linkedNode && findNode(current, linkedNode)) openNode(linkedNode);
    else draw();
});
