// Buttons with `data-url`, `data-title` and `data-copied` (the message shown
// after copying). Phones get their own share menu, other devices copy the link.
$(document).on("click", ".share-link", async function () {
    const { url, title, copied } = this.dataset;
    if (navigator.share && window.matchMedia("(pointer: coarse)").matches) {
        // Rejects if the menu is closed without sharing
        return navigator.share({ url, title }).catch(() => {});
    }
    try {
        await navigator.clipboard.writeText(url);
        showAlert("success", copied);
    } catch {
        // No clipboard permission: show the link so it can be copied by hand
        window.prompt("", url);
    }
});
