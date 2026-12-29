const MAX_CARDS = 5;
const FONT = "Nunito, 'Hiragino Sans', 'Noto Sans CJK JP', sans-serif";

let picked = []; // [{ card, name }], in order
let lastDrawing = 0;
let isDrawn = false;
const images = {}; // URL -> promise of a loaded image

$(document).ready(function () {
    if ($("#topCards").length === 0) return;

    picked = $(".pick").slice(0, MAX_CARDS).toArray().map(getCard);
    update();

    $(".pick").on("click", function () {
        const { card, name } = getCard(this);
        const index = picked.findIndex((p) => p.card === card);
        if (index >= 0) {
            picked.splice(index, 1);
        } else if (picked.length === MAX_CARDS) {
            return showAlert("warning", getText("fullMessage"));
        } else {
            picked.push({ card, name });
        }
        update();
    });

    $("#picked").on("click", "button", function () {
        const index = $(this).closest("li").index();
        const [card] = picked.splice(index, 1);
        if ($(this).is(".move-up")) picked.splice(index - 1, 0, card);
        if ($(this).is(".move-down")) picked.splice(index + 1, 0, card);
        update();
    });

    $("#savePicture").on("click", savePicture);
    $("#copyPicture").on("click", copyPicture);
});

const getCard = (button) => ({
    card: button.dataset.card,
    name: button.dataset.name,
});

const getText = (key) => $("#topCards")[0].dataset[key];

function update() {
    $(".pick").attr("aria-pressed", function () {
        return String(picked.some((p) => p.card === this.dataset.card));
    });

    $("#picked").empty();
    picked.forEach(({ card, name }) => {
        const $item = $($("#pickedCard").html());
        $item
            .find("img")
            .attr("src", `/images/cards/S/${encodeURIComponent(card)}.jpg`);
        $item.find(".name").text(name);
        $("#picked").append($item);
    });

    drawPicture();
}

const getPicture = () =>
    new Promise((resolve) => $("#picture")[0].toBlob(resolve));

/** Whether there is a finished picture. Tells the user if no card is picked. */
function hasPicture() {
    if (picked.length === 0) showAlert("warning", getText("nonePicked"));
    return picked.length > 0 && isDrawn;
}

async function savePicture() {
    if (!hasPicture()) return;

    const blob = await getPicture();
    const file = new File([blob], "my-top-cards.png", { type: blob.type });
    // On phones the share menu can post the picture or save it to photos
    if (
        window.matchMedia("(pointer: coarse)").matches &&
        navigator.canShare?.({ files: [file] })
    ) {
        // Rejects if the menu is closed without sharing
        return navigator.share({ files: [file] }).catch(() => {});
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = file.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

async function copyPicture() {
    if (!hasPicture()) return;

    try {
        // Safari only allows this right after the click, so the picture is
        // passed as a promise instead of being awaited first.
        const item = new ClipboardItem({ "image/png": getPicture() });
        await navigator.clipboard.write([item]);
        showAlert("success", getText("copied"));
    } catch (e) {
        console.error(e);
        showAlert("danger", getText("copyError"));
    }
}

/* Drawing */

function loadImage(url) {
    images[url] ??= new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image);
        image.onerror = () => {
            delete images[url]; // so the next drawing tries again
            reject(new Error("Couldn't load " + url));
        };
        image.src = url;
    });
    return images[url];
}

async function drawPicture() {
    const drawing = ++lastDrawing;
    const cards = [...picked];
    const face = getText("face");
    isDrawn = false;
    $("#savePicture, #copyPicture").prop("disabled", cards.length > 0);

    try {
        const [logo, faceImage, ...art] = await Promise.all([
            loadImage("/images/logo.png"),
            face && loadImage(face),
            // Not from /images/cards: see getCardArt in cardsController
            ...cards.map(({ card }) =>
                loadImage(`/card/${encodeURIComponent(card)}/art.jpg`)
            ),
            document.fonts.load("40px Nunito"),
        ]);
        if (drawing !== lastDrawing) return; // the cards changed meanwhile

        const canvas = $("#picture")[0];
        const context = canvas.getContext("2d");
        drawBackground(context, canvas);
        drawHeader(context, faceImage);
        drawCards(context, canvas, cards, art);
        drawFooter(context, canvas, logo);
        isDrawn = true;
        $("#savePicture, #copyPicture").prop("disabled", false);
    } catch (e) {
        if (drawing !== lastDrawing) return;
        console.error(e);
        showAlert("danger", getText("imageError"));
    }
}

const MARGIN = 36;

function drawBackground(context, { width, height }) {
    const gradient = context.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, "#59319f");
    gradient.addColorStop(0.6, "#8d6fe2");
    gradient.addColorStop(1, "#db9efb");
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
}

function drawHeader(context, face) {
    const size = 84;
    let x = MARGIN;
    if (face) {
        context.fillStyle = "rgba(255, 255, 255, 0.2)";
        context.beginPath();
        context.arc(x + size / 2, 30 + size / 2, size / 2, 0, 2 * Math.PI);
        context.fill();
        context.drawImage(face, x + 6, 36, size - 12, size - 12);
        x += size + 20;
    }
    context.fillStyle = "white";
    context.textAlign = "left";
    context.textBaseline = "middle";
    context.font = `52px ${FONT}`;
    context.fillText(getText("heading"), x, 74, 1200 - MARGIN - x);
}

function drawCards(context, { width }, cards, art) {
    const top = 138;
    const height = 450;
    const gap = 14;
    const firstCard = 1.75; // times as wide as the others
    const units = cards.length - 1 + firstCard;
    const space = width - 2 * MARGIN - gap * (cards.length - 1);
    const unit = Math.min(space / units, 230);
    let x = (width - unit * units - gap * (cards.length - 1)) / 2;

    cards.forEach(({ name }, i) => {
        const cardWidth = unit * (i === 0 ? firstCard : 1);
        drawCard(context, { x, y: top, width: cardWidth, height }, i, {
            name,
            image: art[i],
        });
        x += cardWidth + gap;
    });
}

function drawCard(context, { x, y, width, height }, index, { name, image }) {
    context.save();
    context.beginPath();
    context.roundRect(x, y, width, height, 18);
    context.clip();

    // Fill the box from the top of the art. The bottom quarter, which has the
    // rarity and character name on it, is cut off.
    const usable = image.naturalHeight * 0.76;
    const scale = Math.max(width / image.naturalWidth, height / usable);
    const sourceWidth = width / scale;
    context.drawImage(
        image,
        (image.naturalWidth - sourceWidth) / 2,
        0,
        sourceWidth,
        height / scale,
        x,
        y,
        width,
        height
    );

    const shade = context.createLinearGradient(
        0,
        y + height - 130,
        0,
        y + height
    );
    shade.addColorStop(0, "rgba(30, 12, 60, 0)");
    shade.addColorStop(1, "rgba(30, 12, 60, 0.9)");
    context.fillStyle = shade;
    context.fillRect(x, y + height - 130, width, 130);

    context.fillStyle = "white";
    context.font = `23px ${FONT}`;
    context.textAlign = "center";
    context.textBaseline = "alphabetic";
    const lines = wrapText(context, name, width - 24);
    lines.forEach((line, i) => {
        const lineY = y + height - 18 - (lines.length - 1 - i) * 27;
        context.fillText(line, x + width / 2, lineY, width - 16);
    });
    context.restore();

    const isFirst = index === 0;
    context.strokeStyle = isFirst ? "#ffc300" : "rgba(255, 255, 255, 0.85)";
    context.lineWidth = 5;
    context.beginPath();
    context.roundRect(x, y, width, height, 18);
    context.stroke();

    context.fillStyle = isFirst ? "#ffc300" : "#59319f";
    context.beginPath();
    context.arc(x + 40, y + 40, 27, 0, 2 * Math.PI);
    context.fill();
    context.fillStyle = isFirst ? "#3b2370" : "white";
    context.font = `32px ${FONT}`;
    context.textAlign = "center";
    context.textBaseline = "middle";
    context.fillText(index + 1, x + 40, y + 42);
}

/** Split text into up to 3 lines. Text without spaces breaks anywhere. */
function wrapText(context, text, maxWidth) {
    const words = text.includes(" ") ? text.split(/(?<= )/) : [...text];
    const lines = [""];
    words.forEach((word) => {
        const line = lines[lines.length - 1];
        const fits =
            context.measureText((line + word).trim()).width <= maxWidth;
        if (fits || !line || lines.length === 3) {
            lines[lines.length - 1] += word;
        } else {
            lines.push(word);
        }
    });
    return lines.map((line) => line.trim());
}

function drawFooter(context, { width }, logo) {
    const y = 632;
    context.fillStyle = "white";
    context.font = `32px ${FONT}`;
    context.textBaseline = "middle";
    context.textAlign = "left";
    context.fillText(getText("question"), MARGIN, y);
    context.textAlign = "right";
    context.fillText("karasu-os.com", width - MARGIN, y);
    const textWidth = context.measureText("karasu-os.com").width;
    context.drawImage(logo, width - MARGIN - textWidth - 54, y - 23, 42, 42);
}
