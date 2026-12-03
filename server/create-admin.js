require("dotenv").config();
const readline = require("node:readline");
const argon2 = require("argon2");
const { pool, transaction } = require("./db");

function hiddenInput(prompt) {
  return new Promise((resolve) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(prompt);
    if (!stdin.isTTY) {
      const rl = readline.createInterface({ input: stdin, output: stdout });
      rl.question("", (answer) => { rl.close(); resolve(answer); });
      return;
    }
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    const onData = (key) => {
      if (key === "\u0003") process.exit(130);
      if (key === "\r" || key === "\n") {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener("data", onData);
        stdout.write("\n");
        resolve(value);
      } else if (key === "\u007f" || key === "\b") {
        value = value.slice(0, -1);
      } else if (key >= " " && key <= "~") {
        value += key;
      }
    };
    stdin.on("data", onData);
  });
}

async function main() {
  const email = String(process.argv[2] || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Usage: npm run create-admin -- administrator@example.org");
  const password = await hiddenInput("Initial password (12+ characters): ");
  if (password.length < 12 || password.length > 128) throw new Error("Password must contain 12 to 128 characters.");
  const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
  const user = await transaction(async (client) => {
    const created = await client.query("INSERT INTO users(email,password_hash,status) VALUES($1,$2,'active') RETURNING id,email", [email, passwordHash]);
    await client.query("INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE name='admin'", [created.rows[0].id]);
    await client.query("INSERT INTO audit_logs(actor_id,action,record_type,record_id) VALUES($1,'Initial administrator created','user',$1)", [created.rows[0].id]);
    return created.rows[0];
  });
  console.log(`Created administrator ${user.email}. Sign in and enroll MFA before accessing staff data.`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => pool.end());
