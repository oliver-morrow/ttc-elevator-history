// Creates the schema in the local D1 database of a running `npm run dev` server.
//
// `cf d1 migrations apply --local` needs a database ID, and the DB binding has no ID
// until the first `cf deploy` creates the real database. This applies migrations/*.sql
// through the dev server's Local Explorer API instead. Local development only.
import { readdir, readFile } from "node:fs/promises";

const port = process.env.PORT ?? "5173";
const api = `http://localhost:${port}/cdn-cgi/local/explorer/api`;

async function call(path, init) {
	const response = await fetch(`${api}${path}`, init);
	const body = await response.json();
	if (!body.success) throw new Error(`${path}: ${JSON.stringify(body.errors)}`);
	return body.result;
}

function raw(databaseId, sql) {
	return call(`/d1/database/${databaseId}/raw`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ sql }),
	});
}

const databases = await call("/d1/database");
const database = databases.find((d) => d.name === "DB");
if (!database) throw new Error("No local D1 binding named DB. Is `npm run dev` running?");

const [existing] = await raw(
	database.uuid,
	"SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'polls'",
);
if (existing.results.rows.length > 0) {
	console.log("Local schema already exists.");
} else {
	const files = (await readdir("migrations")).filter((file) => file.endsWith(".sql")).sort();
	for (const file of files) {
		await raw(database.uuid, await readFile(`migrations/${file}`, "utf8"));
		console.log(`Applied ${file}`);
	}
}
