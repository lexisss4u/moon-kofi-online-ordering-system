// Explicitly request TiDB's pessimistic transaction mode for every flow that
// depends on SELECT ... FOR UPDATE ordering.
async function beginPessimisticTransaction(connection) {
    await connection.query("BEGIN PESSIMISTIC");
}

module.exports = { beginPessimisticTransaction };
