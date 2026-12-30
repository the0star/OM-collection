$(document).ready(function () {
    $("#name").on("change", fillUniqueName);

    $("#submit").on("click", submitCard);

    $("#addEvent").on("click", addEvent);
    $("#removeEvent").on("click", removeEvent);
});

function fillUniqueName() {
    var name = $("#name").val();
    var uniqueName = name.replace(/[\\/:*?"<>|]/g, "");
    uniqueName = uniqueName.replace(/ /g, "_");
    $("#uniqueName").val(uniqueName);
}

function validateFields() {
    var uniqueName = $("#uniqueName").val();
    if (/[\\/:*?"<>| ]/.test(uniqueName)) {
        showAlert("danger", "Invalid unique name");
        return false;
    }
    if (!$("#name").val() || !uniqueName) {
        showAlert("danger", "Name and unique name must be filled");
        return false;
    }
    return true;
}

function getCardData() {
    let data = {
        name: $("#name").val(),
        uniqueName: $("#uniqueName").val(),
        ja_name: $("#ja_name").val(),
        source: getCardSource("#source"),
        strength: getCardStrength(),
        type: $("#type").val(),
        rarity: $("#rarity").val(),
        attribute: $("#attribute").val(),
        characters: getSelectedCharacters(),
        skills: getCardSkills(),
        number: $("#number").val(),
    };
    if (data.rarity === "UR+") {
        data.animation = $("input[name='animationType']:checked").val();
    }
    return data;
}

function getCardStrength() {
    let formData = new FormData($("div#strength>form")[0]);
    let data = {
        pride: [],
        greed: [],
        envy: [],
        wrath: [],
        lust: [],
        gluttony: [],
        sloth: [],
    };

    for (var pair of formData.entries()) {
        data[pair[0]].push(parseInt(pair[1]));
    }

    for (const key in data) {
        data[key] = {
            min: data[key][0],
            max: data[key][1],
            fdt: data[key][2],
        };
    }

    return data;
}

function getSelectedCharacters() {
    var arr = [];
    $('input[name="characters"]:checked').each(function () {
        arr.push($(this).val());
    });
    return arr;
}

function getCardSource(src) {
    var list = $.map($(src).children(), (input) => $(input).val()).filter(
        (x) => x !== ""
    );
    return list;
}

function addEvent() {
    var target = $(this).data("target");
    $(target).append('<input class="form-control" type="text">');
}

function removeEvent() {
    var target = $(this).data("target");
    $(target + " input:last-child").remove();
}

function getCardSkills() {
    let skills = [];

    $("div#skills form").each(function () {
        let formData = new FormData(this);
        let skill = { skillType: "", title: "", description: "" };
        for (let pair of formData.entries()) {
            skill[pair[0]] = pair[1].trim();
        }
        skills.push(skill);
    });

    return skills.filter((x) => x.skillType && x.title && x.description);
}

function submitCard(e) {
    e.preventDefault();
    if (!validateFields()) return;

    const cardData = getCardData();
    $.post(location.pathname, { cardData }, function (result) {
        if (result.err) {
            showAlert("danger", result.message);
            return;
        }
        showAlert("success", result.message);
        window.location = "/card/" + encodeURIComponent(cardData.name);
    });
}
