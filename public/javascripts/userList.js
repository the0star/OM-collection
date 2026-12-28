$(document).ready(function () {
    $("#userTable").on("change", ".badge-switch", onBadgeSwitch);
    $("#userTable").on("change", ".badge-level", onLevelChange);
});

function onBadgeSwitch() {
    const $switch = $(this);
    const $row = $switch.closest("tr");
    const badge = $switch.data("badge");
    const enabled = $switch.is(":checked");
    const undo = () => $switch.prop("checked", !enabled);

    if (badge === "bannedFromMakingSuggestions" && enabled) {
        const question =
            "Ban " +
            $row.data("name") +
            " from editing? This also refuses all their pending suggestions.";
        if (!confirm(question)) return undo();
        // Has its own endpoint because it refuses pending suggestions too.
        return save(
            $switch,
            "/user/issueBan",
            { name: $row.data("name") },
            undo
        );
    }

    const $level = $row.find(".badge-level");
    const data = { id: $row.data("id"), badge: badge, enabled: enabled };
    if (badge === "adfree" && enabled) {
        if (!$level.val()) $level.val(1);
        data.level = $level.val();
    }
    save($switch, "/updateSupport", data, undo, function () {
        if (badge !== "adfree") return;
        $level.data("saved", $level.val());
        $level.add($level.prev("label")).toggleClass("d-none", !enabled);
    });
}

function onLevelChange() {
    const $level = $(this);
    // The value from the page is the last saved one until we save a new one.
    const saved = $level.data("saved") ?? $level.prop("defaultValue");
    const undo = () => $level.val(saved);

    if (!this.value || !this.checkValidity()) {
        showAlert("danger", "Level must be a whole number from 1 to 999");
        return undo();
    }

    const data = {
        id: $level.closest("tr").data("id"),
        badge: "adfree",
        enabled: true,
        level: $level.val(),
    };
    save($level, "/updateSupport", data, undo, function () {
        $level.data("saved", data.level);
    });
}

function save($control, url, data, undo, onSaved) {
    $control.prop("disabled", true);
    $.post(url, data)
        .done(function (result) {
            showAlert(result.err ? "danger" : "success", result.message);
            if (result.err) undo();
            else if (onSaved) onSaved();
        })
        .fail(function () {
            showAlert("danger", "Couldn't save. Please try again.");
            undo();
        })
        .always(function () {
            $control.prop("disabled", false);
        });
}
