import {
	createEffect,
	createMemo,
	createSignal,
	onCleanup,
	onMount,
	untrack,
} from "solid-js";
import { defaults, profiles, rank } from "../workbench/attention.js";
import type { Snapshot } from "../workbench/types";

export type Row = ReturnType<typeof rank>[number];
export const categories = {
	release: "Release debt",
	pr: "Pull requests",
	issue: "Issues",
	health: "Health",
};
export const keys = Object.keys(categories) as (keyof typeof categories)[];
export type Weights = Record<keyof typeof categories, number>;
type Pause = { fingerprint: string; until: number | null };
const prefix = "lando.attention.v1.";
const week = 7 * 86400000;
// A route change is not a new visit. Keep the original baseline across remounts.
let visit: number | undefined;
function timestamp(value: unknown) {
	return typeof value === "string" ? Date.parse(value) || 0 : 0;
}
export function normalize(input: unknown): Weights | null {
	if (!input || typeof input !== "object") return null;
	const values = input as Weights;
	if (
		!keys.every(
			(k) => Number.isInteger(values[k]) && values[k] >= 0 && values[k] <= 100,
		)
	)
		return null;
	const total = keys.reduce((sum, k) => sum + values[k], 0);
	if (!total) return null;
	const caps = { ...defaults } as Weights;
	let left = 100;
	for (const k of keys) {
		caps[k] = Math.floor((values[k] * 100) / total);
		left -= caps[k];
	}
	const remainder = (k: keyof Weights) => (values[k] * 100) % total;
	for (const k of [...keys]
		.sort((a, b) => remainder(b) - remainder(a))
		.slice(0, left))
		caps[k]++;
	return caps;
}

export function createTriage(data: () => Snapshot) {
	const [warning, warn] = createSignal(false);
	function read(key: string): unknown {
		try {
			return JSON.parse(localStorage.getItem(prefix + key) ?? "null");
		} catch {
			warn(true);
			return null;
		}
	}
	function save(key: string, value: unknown) {
		try {
			localStorage.setItem(prefix + key, JSON.stringify(value));
		} catch {
			warn(true);
		}
	}
	function names(key: string) {
		const list = read(key);
		return new Set<string>(
			Array.isArray(list) ? list.filter((n) => typeof n === "string") : [],
		);
	}
	const saved = read("profiles");
	const custom = new Map<string, string>();
	if (saved && typeof saved === "object")
		for (const [name, id] of Object.entries(saved))
			if (typeof id === "string" && Object.hasOwn(profiles, id))
				custom.set(name, id);
	const stored = read("hidden");
	const paused = new Map<string, Pause>();
	if (Array.isArray(stored))
		for (const pair of stored)
			if (
				Array.isArray(pair) &&
				typeof pair[0] === "string" &&
				typeof pair[1]?.fingerprint === "string"
			)
				paused.set(pair[0], pair[1]);
	const [weights, setWeights] = createSignal<Weights>(
		normalize(read("weights")) ?? { ...defaults },
	);
	const [overrides, setOverrides] = createSignal(custom);
	const [pins, setPins] = createSignal(names("pins"));
	const [waiting, setWaiting] = createSignal(names("waiting"));
	const [hidden, setHidden] = createSignal(paused);
	visit ??= timestamp(read("lastVisit"));
	const previous = visit;
	const rows = createMemo(() =>
		rank(data(), {
			weights: weights(),
			profiles: Object.fromEntries(overrides()),
			since: new Date(
				previous || timestamp(data().updatedAt) - week,
			).toISOString(),
		}),
	);
	function reconcile() {
		if (data().partial) return;
		const held = new Set(waiting()),
			deferred = new Map(hidden());
		for (const row of rows()) {
			if (row.critical) held.delete(row.name);
			const pref = deferred.get(row.name);
			if (!pref) continue;
			const expired =
				pref.until !== null &&
				(!Number.isFinite(pref.until) ||
					pref.until <= Date.now() ||
					pref.until > 8.64e15);
			if (row.critical || expired || pref.fingerprint !== row.fingerprint)
				deferred.delete(row.name);
		}
		if (held.size !== waiting().size) {
			setWaiting(held);
			save("waiting", [...held]);
		}
		if (deferred.size !== hidden().size) {
			setHidden(deferred);
			save("hidden", [...deferred]);
		}
	}
	createEffect(() => {
		const snapshot = data();
		if (snapshot.partial) return;
		if (timestamp(snapshot.updatedAt) > timestamp(read("lastVisit")))
			save("lastVisit", snapshot.updatedAt);
		untrack(reconcile);
	});
	onMount(() => {
		const check = () => {
			if (!document.hidden) reconcile();
		};
		document.addEventListener("visibilitychange", check);
		const timer = setInterval(check, 60000);
		onCleanup(() => {
			document.removeEventListener("visibilitychange", check);
			clearInterval(timer);
		});
	});
	function defer(row: Row, kind: "restore" | "wait" | "snooze" | "ack") {
		if (
			row.critical ||
			(data().partial && (kind === "ack" || kind === "snooze"))
		)
			return;
		const held = new Set(waiting()),
			deferred = new Map(hidden());
		held.delete(row.name);
		deferred.delete(row.name);
		if (kind === "wait") held.add(row.name);
		if (kind === "ack" || kind === "snooze")
			deferred.set(row.name, {
				fingerprint: row.fingerprint,
				until: kind === "ack" ? null : Date.now() + week,
			});
		setWaiting(held);
		setHidden(deferred);
		save("waiting", [...held]);
		save("hidden", [...deferred]);
	}
	function pin(name: string) {
		const next = new Set(pins());
		if (next.has(name)) next.delete(name);
		else next.add(name);
		setPins(next);
		save("pins", [...next]);
	}
	function profile(name: string, id: string) {
		const next = new Map(overrides());
		if (Object.hasOwn(profiles, id)) next.set(name, id);
		else next.delete(name);
		setOverrides(next);
		save("profiles", Object.fromEntries(next));
	}
	function apply(next: Weights) {
		setWeights(next);
		save("weights", next);
	}
	// Notes never enter the ranker or snapshot. Update the Notes filter on blur,
	// so clearing a note while editing does not unmount the active textarea.
	const notes = new Map<string, string>();
	const [revision, refreshNotes] = createSignal(0);
	function note(name: string) {
		revision();
		if (!notes.has(name)) {
			const value = read(`note.${name}`);
			notes.set(name, typeof value === "string" ? value : "");
		}
		return notes.get(name) ?? "";
	}
	function writeNote(name: string, text: string) {
		notes.set(name, text);
		save(`note.${name}`, text);
	}
	return {
		rows,
		previous,
		warning,
		weights,
		apply,
		pins,
		pin,
		overrides,
		profile,
		waiting,
		hidden,
		defer,
		note,
		writeNote,
		commitNote: () => refreshNotes((n) => n + 1),
	};
}
