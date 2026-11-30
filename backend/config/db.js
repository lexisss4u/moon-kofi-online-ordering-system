const mysql = require("mysql2/promise");
require("./loadEnv")();
const { createDatabaseConfig } = require("./databaseConfig");

const pool = mysql.createPool({
    ...createDatabaseConfig(),
    waitForConnections: true,
    connectionLimit: 5,
    queueLimit: 100,
    connectTimeout: 10000
});

module.exports = pool;
