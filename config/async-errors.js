/**
 * Express 4 ignores the promise returned by an async handler, so a rejection
 * never reaches the error middleware and the request hangs until it times out.
 * Forward rejections to next(). Must be required before any request is served.
 */
const Layer = require("express/lib/router/layer");

Layer.prototype.handle_request = function (req, res, next) {
    const fn = this.handle;
    // 4-argument functions are error handlers, not request handlers.
    if (fn.length > 3) return next();

    try {
        const result = fn(req, res, next);
        if (result && typeof result.catch === "function") {
            result.catch((err) => next(err || new Error("Unknown error")));
        }
    } catch (err) {
        next(err);
    }
};
