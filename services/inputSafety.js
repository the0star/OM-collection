/**
 * Checks for user input that would be unsafe once stored.
 *
 * Views print stored data into inline <script> blocks with
 * `!{JSON.stringify(value)}`. These sequences would end or break the block,
 * so they must never be saved. Test the serialized form, because that is
 * exactly what the page receives (it also covers nested values and keys).
 */
const UNSAFE_IN_SCRIPT = /<\/script|<script|<!--/i;

// No literal tags here: showAlert() renders messages as HTML.
exports.UNSAFE_TEXT_MESSAGE =
    "Text can't contain script tags or HTML comments.";

exports.hasUnsafeText = function (value) {
    return UNSAFE_IN_SCRIPT.test(JSON.stringify(value) ?? "");
};

exports.isValidEmail = function (email) {
    return (
        typeof email === "string" &&
        email.length <= 254 &&
        /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(email)
    );
};

/** Escape text that is searched for with a regular expression. */
exports.escapeRegExp = function (str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
};
