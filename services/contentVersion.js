const { createHash } = require("crypto");

/**
 * Fingerprint of a card or event as stored (a lean document). Edit pages send
 * it back on save, so we can tell when the content changed in the meantime.
 */
exports.versionOf = function (doc) {
    const content = { ...doc };
    delete content._id;
    delete content.__v;
    return createHash("sha1").update(JSON.stringify(content)).digest("hex");
};
