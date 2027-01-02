import { createSignal } from "solid-js";
import type { Snapshot } from "./types";
export const [snapshot, setSnapshot] = createSignal<Snapshot>();
export const [busy, setBusy] = createSignal(false);
export const [error, setError] = createSignal("");
export const [live, setLive] = createSignal(false);
export const [progress, setProgress] = createSignal<Snapshot["partial"]>();
export const [pending, setPending] = createSignal(false);
export const offline = document.getElementById("offline-data");
let stable: Snapshot | undefined;
let deferred: Snapshot | undefined;
function show(next: Snapshot) {
	if (
		!next.updatedAt ||
		!Array.isArray(next.repos) ||
		!Array.isArray(next.issues) ||
		!Array.isArray(next.pulls)
	)
		throw Error("Invalid dashboard data");
	if (!next.partial) stable = next;
	if (next.partial && !next.history) next.history = stable?.history;
	if (
		snapshot() &&
		document.activeElement?.matches(
			"textarea,input:not([type=checkbox]),[contenteditable=true]",
		)
	) {
		deferred = next;
		setPending(true);
		return;
	}
	deferred = undefined;
	setPending(false);
	setSnapshot(next);
}
export function applyUpdate() {
	if (deferred) {
		setSnapshot(deferred);
		deferred = undefined;
		setPending(false);
	}
}
export async function refresh(force = false) {
	if (busy()) return;
	setBusy(true);
	setError("");
	try {
		if (offline) {
			show(JSON.parse(offline.textContent || ""));
			return;
		}
		const post = force && live();
		const res = await fetch(
			post ? "/refresh?stream=1" : "/data/workbench.json?stream=1",
			{ method: post ? "POST" : "GET", cache: "no-store" },
		);
		if (!res.ok) throw Error("Snapshot unavailable");
		if (!res.headers.get("content-type")?.includes("ndjson")) {
			show(await res.json());
			return;
		}
		setLive(true);
		if (!res.body) throw Error("The server returned no data");
		const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
		let buffer = "";
		try {
			while (true) {
				const chunk = await reader.read();
				if (chunk.done) throw Error("Sync interrupted");
				buffer += chunk.value;
				let end = buffer.indexOf("\n");
				while (end >= 0) {
					const line = buffer.slice(0, end);
					buffer = buffer.slice(end + 1);
					end = buffer.indexOf("\n");
					if (!line) continue;
					const event = JSON.parse(line);
					if (event.type === "error") throw Error(event.error);
					if (event.type === "partial") setProgress(event.data.partial);
					show(event.data);
					if (event.type === "complete") return;
				}
			}
		} finally {
			reader.releaseLock();
		}
	} catch (err) {
		if (stable) show(stable);
		setError(
			stable
				? `Showing saved data. ${err instanceof Error ? err.message : "Sync failed."}`
				: snapshot()
					? "Incomplete data. Refresh to try again."
					: "No workbench snapshot available. The original Fleet and Unengaged pages remain available.",
		);
	} finally {
		setBusy(false);
		setProgress(undefined);
	}
}
