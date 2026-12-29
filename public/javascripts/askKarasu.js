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
