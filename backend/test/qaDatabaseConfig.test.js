const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createDatabaseConfig } = require("../config/databaseConfig");

const qa = {
    APP_ENV: "staging",
    QA_DATABASE_ENABLED: "true",
    QA_DB_HOST: "staging.example.invalid",
    QA_DB_PORT: "4000",
    QA_DB_USER: "qa-user",
    QA_DB_PASSWORD: "synthetic-placeholder",
    QA_DB_NAME: "moon_kofi_staging_qa1",
    QA_DB_SSL: "true"
};

test("staging DB configuration requires explicit staging identification", () => {
    assert.throws(() => createDatabaseConfig({ ...qa, QA_DATABASE_ENABLED: "false" }), /production database fallback is disabled/);
    assert.throws(() => createDatabaseConfig({ ...qa, APP_ENV: "development" }), /APP_ENV=staging/);
    assert.throws(() => createDatabaseConfig({ ...qa, APP_ENV: "stagingg", QA_DATABASE_ENABLED: "false" }), /APP_ENV=staging/);
});

test("staging DB configuration uses only QA_DB values and TLS", () => {
    const config = createDatabaseConfig({
        ...qa,
        TIDB_HOST: "production.example.invalid",
        TIDB_USER: "production-user",
        TIDB_PASSWORD: "production-placeholder",
        TIDB_DATABASE: "moon_kofi"
    });
    assert.equal(config.host, qa.QA_DB_HOST);
    assert.equal(config.user, qa.QA_DB_USER);
    assert.equal(config.password, qa.QA_DB_PASSWORD);
    assert.equal(config.database, qa.QA_DB_NAME);
    assert.deepEqual(config.ssl, { minVersion: "TLSv1.2" });
});

test("staging refuses missing credentials, unsafe database names, and disabled TLS", () => {
    assert.throws(() => createDatabaseConfig({ ...qa, QA_DB_PASSWORD: "" }), /configuration is incomplete/);
    assert.throws(() => createDatabaseConfig({ ...qa, QA_DB_NAME: "moon_kofi" }), /dedicated moon_kofi/);
    assert.throws(() => createDatabaseConfig({ ...qa, QA_DB_SSL: "false" }), /QA_DB_SSL must be true/);
});

test("non-staging keeps the existing TIDB configuration convention", () => {
    const config = createDatabaseConfig({
        APP_ENV: "development", TIDB_HOST: "dev.example.invalid", TIDB_PORT: "4000",
        TIDB_USER: "dev-user", TIDB_PASSWORD: "dev-placeholder", TIDB_DATABASE: "moon_kofi_dev",
        TIDB_ENABLE_SSL: "true"
    });
    assert.equal(config.host, "dev.example.invalid");
    assert.equal(config.database, "moon_kofi_dev");
    assert.deepEqual(config.ssl, { minVersion: "TLSv1.2" });
});
