require("dotenv").config();

const Sentry = require("@sentry/node");
const createError = require("http-errors");

const bcrypt = require("bcrypt");
const cryptoRandomString = require("crypto-random-string");
const passport = require("passport");
const LocalStrategy = require("passport-local").Strategy;
const { body, validationResult } = require("express-validator");

const formData = require("form-data");
const Mailgun = require("mailgun.js");
const mailgun = new Mailgun(formData);
const mg = mailgun.client({ username: "api", key: process.env.API_KEY });

// TODO: fix structure
const Codes = require("../models/verificationCodes.js");
const Users = require("../models/users.js");
const userService = require("../services/userService");
const { isValidEmail } = require("../services/inputSafety");

const blacklist = [
    "card",
    "user",
    "cards",
    "login",
    "logout",
    "signup",
    "collection",
    "image",
    "images",
    "character",
    "characters",
    "rankings",
    "surpriseguest",
    "userpage",
    "calculator",
];

// Helper
function isNonEmptyString(value) {
    return typeof value === "string" && value.length > 0;
}

function hashPassword(password) {
    return bcrypt.hash(password, Number.parseInt(process.env.SALT_ROUNDS));
}

function getUserSessionData(user) {
    return {
        name: user.info.name,
        isEmailVerified: user.info.email ? true : false,
        supportStatus: user.info.supportStatus,
        id: user.id,
        // TODO: fix structure. Choose one or the other: user.info.type === "Admin" or user.isAdmin
        type: user.info.type,
        isAdmin: user.info.type === "Admin",
        isSupporter: user.info.supportStatus.some(
            (badge) => badge.name === "adfree"
        ),
    };
}

// Render pages
exports.getLoginPage = function (req, res) {
    return res.render("login", {
        title: req.i18n.t("common.login"),
        message: req.flash("message"),
        user: req.user,
    });
};

exports.getSignupPage = function (req, res) {
    res.render("signup", {
        title: req.i18n.t("common.signup"),
        user: req.user,
    });
};

/** */

/**
 * Where to go after logging in: the edit page the user came from (?next=), or
 * the homepage. Anyone can make a login link, so accept only edit pages here.
 */
function getNextPage(req) {
    const next = req.query.next;
    return typeof next === "string" &&
        /^\/card\/[^/\\?#\s]+\/edit(#[\w-]*)?$/.test(next)
        ? next
        : "/";
}

exports.authenticate = function (req, res, next) {
    const page = getNextPage(req);
    return passport.authenticate("local", {
        failureRedirect:
            page === "/" ? "/login" : `/login?next=${encodeURIComponent(page)}`,
        failureFlash: true,
    })(req, res, next);
};

exports.login = async function (req, res) {
    if (req.user) {
        try {
            const user = await Users.findById(req.user.id);
            if (!user) {
                console.error(
                    "User not found after successful authentication!"
                );
                req.flash("message", "An error occurred during login.");
                return res.redirect("/login");
            }

            user.info.lastLogin = new Date();
            await user.save();
            return res.redirect(getNextPage(req));
        } catch (err) {
            console.error("Error updating lastLogin or finding user:", err);
            req.flash("message", "An error occurred during login.");
            return res.redirect("/login");
        }
    } else {
        console.error("req.user is undefined after authentication!");
        req.flash("message", "An error occurred during login.");
        return res.redirect("/login");
    }
};

exports.logout = function (req, res, next) {
    req.logout(function (err) {
        if (err) {
            console.error("req.logout Error: ", err);
            return next(err);
        }
        req.session.destroy(function (err) {
            if (err) {
                console.error("req.session.destroy Error: ", err);
                return next(err);
            }
            req.user = null;
            res.clearCookie("connect.sid");
            res.redirect("/");
        });
    });
};

exports.validateSignupInput = async (req, res, next) => {
    const validations = [
        body("username")
            .isString()
            .bail()
            .notEmpty()
            .withMessage("Username can't be empty")
            .matches(/^[A-Za-z0-9._-]+$/)
            .withMessage("Username contains invalid characters"),
        body("password")
            .isString()
            .bail()
            .isLength({ min: 8 })
            .matches(/^[0-9a-zA-Z!@#$%^]+$/)
            .withMessage("Password contains invalid characters"),
        body("username").escape(),
        body("password").escape(),
    ];

    await Promise.all(validations.map((validation) => validation.run(req)));

    const errors = validationResult(req);
    if (errors.isEmpty()) {
        return next();
    }

    return res.render("signup", {
        title: "Signup",
        user: req.user,
        message: errors.array()[0].msg,
    });
};

exports.signup = async (req, res, next) => {
    if (blacklist.includes(req.body.username.toLowerCase())) {
        return res.render("signup", {
            title: "Signup",
            user: req.user,
            message: "Username unavailable",
        });
    }
    try {
        var exists = await userService.getUser(req.body.username);
    } catch (e) {
        return next(e);
    }

    if (exists) {
        req.flash("message", "Username taken");
        res.render("signup", { title: "Signup", user: req.user });
    } else {
        bcrypt.genSalt(
            Number.parseInt(process.env.SALT_ROUNDS),
            (err, salt) => {
                if (err) return next(err);
                bcrypt.hash(req.body.password, salt, function (err, hash) {
                    if (err) return next(err);
                    var user = new Users({
                        info: {
                            name: req.body.username,
                            password: hash,
                            type: "User",
                        },
                    });
                    user.save(function (err) {
                        if (err) return next(err);
                        req.login(user, function (err) {
                            if (err) return next(err);
                            res.redirect("/");
                        });
                    });
                });
            }
        );
    }
};

exports.signupCheckUsername = async function (req, res) {
    const username = req.body?.username;
    if (typeof username !== "string" || !username) {
        return res.status(400).send(true);
    }

    const lowerUsername = username.toLowerCase();
    if (blacklist.includes(lowerUsername)) {
        return res.send(true);
    }

    try {
        const exists = await userService.getUser(lowerUsername);
        return res.send(!!exists);
    } catch (e) {
        console.error("Database error in signupCheckUsername:", e);
        return res.send("error");
    }
};

// User checks
exports.isLoggedIn = function () {
    return function (req, res, next) {
        if (req.isAuthenticated()) {
            return next();
        }
        req.flash("message", "You must be logged in");
        res.redirect("/login");
    };
};

exports.hasAccess = function (role) {
    return function (req, res, next) {
        var access = { User: 0, Moderator: 1, Admin: 2 };
        if (req.user && access[req.user.type] >= access[role]) return next();
        return next(createError(404));
    };
};

exports.isSameUser = function () {
    return function (req, res, next) {
        if (req.user && req.user.name === req.params?.name) return next();
        return res.redirect("/login");
    };
};

exports.canEdit = function (type = "regular") {
    return function (req, res, next) {
        if (!req.user) {
            return next(
                createError(401, {
                    errorMessage: "Please log in to access this page.",
                })
            );
        }

        const badges = req.user.supportStatus || [];
        const isBanned = badges.some(
            (badge) => badge.name === "bannedFromMakingSuggestions"
        );
        if (isBanned) {
            return next(
                createError(403, {
                    errorMessage:
                        "You do not have edit permission. If you think this is an error, please contact us via Discord.",
                })
            );
        }

        if (type === "trusted") {
            const isAdmin = req.user.type === "Admin";
            if (!isAdmin && !userService.isTrusted(req.user)) {
                return next(
                    createError(403, {
                        errorMessage:
                            "You do not have edit permission. If you think this is an error, please contact us via Discord.",
                    })
                );
            }
        }

        return next();
    };
};

// Management
exports.sendVerificationEmail = async function (req, res, next) {
    try {
        // Must be strings: an object here would be run as a query operator.
        const { email, password } = req.body.userData || {};
        if (!isValidEmail(email) || !isNonEmptyString(password)) {
            throw "Invalid fields";
        }

        var userWithEmail = await Users.findOne({ "info.email": email });
        if (userWithEmail) {
            throw "Email taken";
        }

        var user = await Users.findOne({ "info.name": req.params.name });
        if (!user) {
            throw "User not found";
        }

        var correctPassword = await bcrypt.compare(
            password,
            user.info.password
        );
        if (!correctPassword) {
            throw "Wrong password";
        }

        await Codes.deleteMany({ user: req.params.name });

        var code = cryptoRandomString({ length: 128, type: "url-safe" });
        var record = new Codes({
            user: req.params.name,
            email: email,
            code: code,
        });

        await record.save();

        await mg.messages.create("karasu-os.com", {
            to: [email],
            from: "Karasu OS <no-reply@karasu-os.com>",
            subject:
                req.i18n.t("settings.email_confirmation") + " - Karasu-OS.com",
            template: req.i18n.t("settings.email_template"),
            "h:X-Mailgun-Variables": JSON.stringify({
                username: req.params.name,
                code: code,
            }),
        });

        return res.json({ err: false });
    } catch (e) {
        const knownErr = [
            "Invalid fields",
            "Email taken",
            "User not found",
            "Wrong password",
            "Username contains invalid characters",
        ];
        if (!knownErr.includes(e)) {
            Sentry.captureException(e);
            return res.json({ err: true, message: "Something went wrong" });
        }

        return res.json({ err: true, message: e });
    }
};

exports.verifyEmail = function (req, res, next) {
    Codes.findOneAndDelete(
        { user: req.params.name, code: req.params.code },
        (err, record) => {
            if (err) {
                return next(err);
            }
            // Codes issued before emails were validated may hold a bad one.
            if (!record || !isValidEmail(record.email)) {
                return next(
                    createError(
                        404,
                        (properties = { errorMessage: "Invalid link." })
                    )
                );
            }
            var setEmail = Users.updateOne(
                { "info.name": req.user.name },
                { "info.email": record.email },
                (err) => {
                    if (err) {
                        return next(err);
                    }
                    res.redirect("/user");
                }
            );
        }
    );
};

exports.changePassword = async function (req, res) {
    try {
        const { old: oldPassword, new: newPassword } =
            req.body.passwordData || {};
        if (!isNonEmptyString(oldPassword) || !isNonEmptyString(newPassword)) {
            return res.json({ err: true, message: "Invalid fields" });
        }
        // Same rules as signup.
        if (
            newPassword.length < 8 ||
            !/^[0-9a-zA-Z!@#$%^]+$/.test(newPassword)
        ) {
            return res.json({ err: true, message: "Invalid new password" });
        }

        const user = await Users.findOne({ "info.name": req.user.name });
        if (!user) {
            return res.json({ err: true, message: "User not found" });
        }
        if (!(await bcrypt.compare(oldPassword, user.info.password))) {
            return res.json({ err: true, message: "Wrong password" });
        }

        await Users.updateOne(
            { _id: user._id },
            { "info.password": await hashPassword(newPassword) }
        );
        return res.json({ err: false });
    } catch (e) {
        Sentry.captureException(e);
        return res.json({ err: true, message: "Something went wrong" });
    }
};

exports.restorePassword = async function (req, res) {
    try {
        // Must be a string: an object here would be run as a query operator,
        // letting anyone probe for (and reset) other people's accounts.
        const email = req.body.email;
        const user = isNonEmptyString(email)
            ? await Users.findOne({ "info.email": email })
            : null;
        if (!user) {
            return res.json({
                err: true,
                message: "No account linked to this email",
            });
        }

        const newPassword = cryptoRandomString({
            length: 12,
            type: "alphanumeric",
        });
        const hash = await hashPassword(newPassword);

        // Send first, so a mail failure doesn't lock the user out.
        await mg.messages.create("karasu-os.com", {
            to: [user.info.email],
            from: "Karasu OS <no-reply@karasu-os.com>",
            subject: "Restore password",
            text: `${req.i18n.t("user.username")}: ${user.info.name}\n${req.i18n.t(
                "user.password"
            )}: ${newPassword}`,
        });

        await Users.updateOne({ _id: user._id }, { "info.password": hash });
        return res.json({ err: false });
    } catch (e) {
        Sentry.captureException(e);
        return res.json({ err: true, message: "Something went wrong" });
    }
};

// Authentication
passport.use(
    new LocalStrategy({ passReqToCallback: true }, async function (
        req,
        username,
        password,
        next
    ) {
        // passport ignores the returned promise, so errors must go to next().
        try {
            const user = await userService.getUser(username);
            if (!user)
                return next(
                    null,
                    false,
                    req.flash("message", "User not found")
                );

            const validPassword =
                isNonEmptyString(password) &&
                (await bcrypt.compare(password, user.info.password));
            if (!validPassword)
                return next(
                    null,
                    false,
                    req.flash("message", "Wrong password")
                );

            return next(null, getUserSessionData(user));
        } catch (e) {
            return next(e);
        }
    })
);

passport.serializeUser(function (user, next) {
    process.nextTick(function () {
        next(null, user.id);
    });
});

passport.deserializeUser(function (id, next) {
    process.nextTick(function () {
        Users.findById(id, function (err, user) {
            if (err) {
                console.error(err);
                return next(null, false);
            }
            if (!user) return next(null, false);
            userService.recordActivity(user);
            const userInfo = getUserSessionData(user);
            return next(null, userInfo);
        });
    });
});
