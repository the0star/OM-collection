$(document).ready(function () {
    $("#rankingFilters select").on("change", function () {
        this.form.submit();
    });
    $(".favourite-button").on("click", toggleFavourite);
});

function toggleFavourite() {
    const { loginMessage, errorMessage } = $("#rankings")[0].dataset;
    if (loginMessage) return showAlert("warning", loginMessage);

    const $button = $(this);
    const card = this.dataset.card;
    const add = $button.attr("aria-pressed") !== "true";
    const fail = () => showAlert("danger", errorMessage);

    $button.prop("disabled", true);
    $.post(`/card/${encodeURIComponent(card)}/submitCardStatusChange`, {
        collection: "faved",
        modify: add ? "add" : "remove",
    })
        .done(function (result) {
            // An expired session redirects to the login page, which is a string
            if (typeof result !== "object" || result.err) return fail();
            $button.attr("aria-pressed", String(add));
            $button.prev(".vote-count").text((_i, count) => {
                return Number(count) + (add ? 1 : -1);
            });
        })
        .fail(fail)
        .always(() => $button.prop("disabled", false));
}
