const QA_DATABASE_NAME_PATTERN = /^moon_kofi_(staging|stage|qa|test)(?:[_-][a-z0-9_-]+)?$/i;

function required(env, names) {
    return names.filter(name => typeof env[name] !== "string" || !env[name].trim());
}

function createDatabaseConfig(env = process.env) {
    const qaEnabled = env.QA_DATABASE_ENABLED === "true";
    const staging = env.APP_ENV === "staging";
    const qaSettingsPresent = ["QA_DB_HOST", "QA_DB_PORT", "QA_DB_USER", "QA_DB_PASSWORD", "QA_DB_NAME", "QA_DB_SSL"]
        .some(name => typeof env[name] === "string" && env[name].length > 0);

    if ((qaEnabled || qaSettingsPresent) && !staging) {
        throw new Error("QA database access requires APP_ENV=staging.");
    }
    if (staging && !qaEnabled) {
        throw new Error("Staging requires QA_DATABASE_ENABLED=true; production database fallback is disabled.");
    }

    if (!staging) {
        return {
            host: env.TIDB_HOST,
            port: Number(env.TIDB_PORT),
            user: env.TIDB_USER,
            password: env.TIDB_PASSWORD,
            database: env.TIDB_DATABASE,
            ssl: env.TIDB_ENABLE_SSL === "true" ? { minVersion: "TLSv1.2" } : undefined
        };
    }

    const names = ["QA_DB_HOST", "QA_DB_PORT", "QA_DB_USER", "QA_DB_PASSWORD", "QA_DB_NAME", "QA_DB_SSL"];
    const missing = required(env, names);
    if (missing.length) throw new Error("Staging database configuration is incomplete; configure all QA_DB_* values.");
    if (!/^[0-9]{1,5}$/.test(env.QA_DB_PORT) || Number(env.QA_DB_PORT) < 1 || Number(env.QA_DB_PORT) > 65535) {
        throw new Error("QA_DB_PORT must be a valid TCP port.");
    }
    if (!QA_DATABASE_NAME_PATTERN.test(env.QA_DB_NAME)) {
        throw new Error("QA_DB_NAME must be a dedicated moon_kofi_staging, moon_kofi_qa, or moon_kofi_test database.");
    }
    if (env.QA_DB_SSL !== "true") throw new Error("QA_DB_SSL must be true for staging TiDB.");

    return {
        host: env.QA_DB_HOST,
        port: Number(env.QA_DB_PORT),
        user: env.QA_DB_USER,
        password: env.QA_DB_PASSWORD,
        database: env.QA_DB_NAME,
        ssl: { minVersion: "TLSv1.2" }
    };
}

module.exports = { createDatabaseConfig, QA_DATABASE_NAME_PATTERN };
