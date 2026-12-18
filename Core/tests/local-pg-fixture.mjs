// Test-only adapter for the disposable cluster created by run-isolated-client-postgres.mjs.
// Accept no database URL, service, host, user, credentials or psql configuration.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { createInterface } from "node:readline";

function verifiedFixture() {
  const key = process.env.BOB_LOCAL_PG_FIXTURE ?? "";
  const { root, nonce, bin } = JSON.parse(key || "{}");
  if (!/^\/(?:private\/)?tmp\/bob-client-pg-[A-Za-z0-9]{6}$/.test(root) ||
      !/^[0-9a-f-]{36}$/.test(nonce) || realpathSync(root) !== root ||
      !isAbsolute(bin) || realpathSync(bin) !== bin)
    throw Error("isolated_client_postgres_runner_required");

  const owner = process.getuid();
  const marker = join(root, "fixture.json");
  const directory = lstatSync(root), file = lstatSync(marker);
  const socket = lstatSync(join(root, ".s.PGSQL.55432"));
  if (!directory.isDirectory() || !file.isFile() || !socket.isSocket() ||
      [directory, file, socket].some(stat => stat.uid !== owner || (stat.mode & 0o077)) ||
      readFileSync(marker, "utf8") !== key)
    throw Error("private_fixture_identity_required");
  return { root, bin };
}

// psql 17's \bind uses the extended protocol, so PostgreSQL infers each type
// from the actual SQL. Octal meta-arguments keep newlines and quotes data-only.
function bindArgument(value) {
  if (value instanceof Date) value = value.toISOString();
  if (typeof value !== "string" && typeof value !== "boolean" && !Number.isFinite(value))
    throw Error("unsupported_fixture_parameter");
  if (String(value).includes("\0")) throw Error("invalid_fixture_text");
  return "'" + Array.from(Buffer.from(String(value)), b => "\\" + b.toString(8).padStart(3, "0")).join("") + "'";
}

function render(sql, parameters) {
  // Only checked-in test SQL, one statement per call. No psql commands.
  const text = sql.trim().replace(/;$/, "");
  if (/[;\\]/.test(text) || !/^(?:SELECT|WITH|INSERT|UPDATE|DELETE|BEGIN|SET LOCAL|COMMIT|ROLLBACK)\b/i.test(text))
    throw Error("unexpected_fixture_statement");
  const args = [], positions = new Map();
  // psql 17 has no NULL argument syntax. Replace only null placeholders with
  // SQL NULL and renumber the remaining parameters, preserving repeated slots.
  const sqlText = text.replace(/\$(\d+)/g, (_, n) => {
    const value = parameters[Number(n) - 1];
    if (value === null) return "NULL";
    if (!positions.has(n)) positions.set(n, args.push(bindArgument(value)));
    return "$" + positions.get(n);
  });
  const rows = "SELECT COALESCE(jsonb_agg(q), '[]'::jsonb)::text FROM ";
  let statement = sqlText;
  if (/^(SELECT|WITH)\b/i.test(sqlText)) statement = rows + "(" + sqlText + "\n) q";
  else if (/\bRETURNING\b/i.test(sqlText))
    statement = "WITH returned AS (" + sqlText + "\n) " + rows + "returned q";
  return statement + (args.length ? "\n\\bind " + args.join(" ") : "") + "\n\\g\n";
}

export function localConnection() {
  const { root, bin } = verifiedFixture();
  const child = spawn(join(bin, "psql"), [
    "-X", "-qAtw", "-v", "ON_ERROR_STOP=1", "-h", root,
    "-p", "55432", "-U", "bob_client_fixture", "-d", "postgres",
  ], {
    cwd: root, env: { HOME: root, PATH: "/usr/bin:/bin", LC_ALL: "C",
      PGPASSFILE: join(root, "no-password"), PGSERVICEFILE: "/dev/null" },
    stdio: ["pipe", "pipe", "pipe"],
  });
  let pending, failure, closing = false, errors = "";
  const closed = new Promise(resolve => child.once("close", resolve));
  function fail(error) {
    failure = error;
    pending?.reject(error);
    pending = undefined;
  }
  child.on("error", fail);
  child.stdin.on("error", fail);
  child.stderr.on("data", chunk => { errors = (errors + String(chunk)).slice(-2000); });
  child.on("close", () => fail(Error(errors || "fixture_connection_closed")));
  createInterface({ input: child.stdout }).on("line", line => {
    if (!pending) return;
    if (line !== pending.marker) return pending.lines.push(line);
    const request = pending;
    pending = undefined;
    try {
      const rows = request.lines.length ? JSON.parse(request.lines.join("\n")) : [];
      if (!Array.isArray(rows)) throw Error("unexpected_fixture_response");
      request.resolve({ rows });
    } catch (error) { request.reject(error); }
  });
  return {
    async query(sql, parameters = []) {
      if (failure) throw failure;
      if (pending || closing) throw Error("fixture_connection_busy_or_closed");
      const query = render(sql, parameters);
      const marker = "done_" + randomUUID();
      return new Promise((resolve, reject) => {
        pending = { marker, lines: [], resolve, reject };
        child.stdin.write(query + "\\echo " + marker + "\n");
      });
    },
    async close() {
      if (!closing && child.stdin.writable) child.stdin.end("\\q\n");
      closing = true;
      await closed;
    },
  };
}

export async function localQuery(sql, parameters = []) {
  const connection = localConnection();
  try { return await connection.query(sql, parameters); }
  finally { await connection.close(); }
}
