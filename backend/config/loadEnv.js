const path = require("node:path");
const dotenv = require("dotenv");

// APP_ENV must be provided by the process so the staging file is selected
// before any database configuration is loaded. Staging never loads .env.
function loadEnv() {
    const filename = process.env.APP_ENV === "staging" ? ".env.staging" : ".env";
    return dotenv.config({ path: path.resolve(__dirname, "..", filename) });
}

module.exports = loadEnv;
