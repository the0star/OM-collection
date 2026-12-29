$(document).ready(function () {
    // Show the chosen question when the list is wider than the screen
    const $questions = $(".questions");
    const active = $questions.find(".active")[0];
    $questions.scrollLeft(
        active.offsetLeft - ($questions.width() - active.offsetWidth) / 2
    );

    $(".filters input").on("change", function () {
        this.form.submit();
    });

    // Items that come in one kind per sin
    $(".kind").on("click", function () {
        const { kind } = this.dataset;
        $(".kind").each(function () {
            const isChosen = this.dataset.kind === kind;
            $(this).toggleClass("active", isChosen);
            $(this).attr("aria-pressed", String(isChosen));
        });
        $("#sins .pills").each(function () {
            this.hidden = this.dataset.kind !== kind;
        });
        $("#sins")[0].hidden = false;
        $("#sins")[0].scrollIntoView({ block: "nearest" });
    });

    $(".show-nodes").on("click", function () {
        $(this).prev()[0].hidden = false;
        $(this).remove();
    });

    $("#showMore").on("click", function () {
        const $hidden = $("#results > [hidden]");
        $hidden.slice(0, this.dataset.step).removeAttr("hidden");
        if ($hidden.length <= this.dataset.step) $(this).remove();
    });
});
