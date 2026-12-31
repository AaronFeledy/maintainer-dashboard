// Generate a single portable public feed, never a copy of local browser preferences.
import { readFile, rename, writeFile } from "node:fs/promises";
import { changes, point, withHistory } from "./history.mjs";

const base = import.meta.url;
const path = new URL("../../public/data/workbench.json", base);
const data = JSON.parse(
	await readFile(new URL("../../tmp/workbench/data.json", base), "utf8"),
);
if (!data.updatedAt || !data.repos?.length || data.partial)
	throw Error("Expected a complete snapshot");
let old;
try {
	old = JSON.parse(await readFile(path, "utf8"));
} catch (e) {
	if (e.code !== "ENOENT") throw e;
}
if (old && Date.parse(old.updatedAt) > Date.parse(data.updatedAt))
	throw Error("Refusing to replace a newer snapshot");
if (old && data.updatedAt !== old.updatedAt) {
	const history = old.history;
	data.history = {
		count: (history?.count || 1) + 1,
		points: [...(history?.points || [point(old)]), point(data)].slice(-90),
		periods: [{ label: "Previous sync", ...changes(old, data) }],
	};
} else data.history = old?.history || withHistory(data).history;
const tmp = new URL("./workbench.json.tmp", path);
await writeFile(tmp, JSON.stringify(data));
await rename(tmp, path);
console.log(
	data.updatedAt,
	data.repos.length,
	"public repos;",
	data.history?.count,
	"snapshots",
);
