const { hashPassword } = require("../models/adminAuthModel");

if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    process.stderr.write("Run this script in an interactive terminal so the password can be entered without echo.\n");
    process.exit(1);
}

process.stdout.write("Enter the owner password (input hidden): ");
process.stdin.setRawMode(true);
process.stdin.resume();
let password = "";
process.stdin.on("data", async (chunk) => {
    const char = chunk.toString("utf8");
    if (char === "\u0003") process.exit(130);
    if (char === "\r" || char === "\n") {
        process.stdin.setRawMode(false);
        process.stdin.pause();
        process.stdout.write("\n");
        if (password.length < 12) {
            process.stderr.write("Use at least 12 characters. No hash was created.\n");
            process.exit(1);
        }
        try {
            process.stdout.write(`${await hashPassword(password)}\n`);
            password = "";
        } catch {
            process.stderr.write("Unable to create password hash.\n");
            process.exitCode = 1;
        }
        return;
    }
    if (char === "\u007f" || char === "\b") password = password.slice(0, -1);
    else if (char >= " ") password += char;
});
