// @vitest-environment jsdom
import { createComponent, createSignal } from "solid-js";
import { render } from "solid-js/web";
import { afterEach, expect, test } from "vitest";
import type {
	Period,
	Point,
	Pull,
	Repository,
	Snapshot,
} from "../workbench/types";
import { campaigns } from "./CampaignGroups";
import Campaigns from "./Campaigns";
import History from "./History";

const snapshot: Snapshot = {
	repos: [],
	pulls: [],
	issues: [],
	notes: [],
	updatedAt: "2026-01-03T00:00:00Z",
};
const partial = {
	stage: "repos",
	checked: 1,
	total: 4,
	issues: 0,
	pulls: 0,
	activityDone: false,
	baseline: snapshot.updatedAt,
};
const root = document.createElement("div");
let dispose: () => void;
function mount(view: typeof History, initial: Snapshot) {
	const [data, setData] = createSignal(initial);
	dispose = render(
		() =>
			createComponent(view, {
				get data() {
					return data();
				},
			}),
		root,
	);
	return setData;
}
afterEach(() => dispose?.());
function select(label: string, value: string) {
	const control = root.querySelector<HTMLSelectElement>(
		`[aria-label="${label}"]`,
	);
	if (!control) throw Error(label);
	control.value = value;
	control.dispatchEvent(new Event("change", { bubbles: true }));
}

test("campaigns require a shared target across non-draft repos and keep filters during refresh", () => {
	const pull = (repo: string, target: string, ci = "SUCCESS", draft = false) =>
		({
			repo,
			number: 1,
			ci,
			draft,
			title: `chore(deps-dev): Bump @lando/test from 1 to ${target}`,
			url: `https://github.com/lando/${repo}/pull/1`,
		}) as Pull;
	const data = {
		...snapshot,
		pulls: [
			pull("a", "2"),
			pull("b", "2", "ERROR"),
			pull("c", "3"),
			pull("c", "3"),
			pull("d", "3", "SUCCESS", true),
		],
	};
	const groups = campaigns(data);
	expect(groups).toHaveLength(1);
	expect(groups[0].items.map((item) => item.repo)).toEqual(["b", "a"]);
	const setData = mount(Campaigns, data);
	select("Campaign type", "Workflow");
	setData({ ...snapshot, partial });
	setData(data);
	expect(root.textContent).toContain("No matching campaigns");
	select("Campaign type", "Failing checks");
	expect(root.querySelector("a")?.href).toBe(
		"https://github.com/lando/b/pull/1",
	);
});

test("a successful publication cannot verify an unrelated failed tag", () => {
	const repo = (name: string, version: string) =>
		({
			name,
			health: {
				releaseFailure: true,
				reason: "Publish failed on release v1.2.0.",
			},
			publication: { name: `@lando/${name}`, status: "published", version },
		}) as Repository;
	const [batch] = campaigns({
		...snapshot,
		repos: [repo("a", "1.2.0"), repo("b", "1.3.0")],
	});
	expect(batch.items[0].detail).toContain("version published");
	expect(batch.items[1].detail).toContain("Publication unverified");
});

test("saved history keeps both filters through partial data and distinguishes exits from closures", () => {
	const point = (at: string) =>
		({
			at,
			repos: 2,
			verified: 1,
			issues: 3,
			pulls: 2,
			failed: 0,
			code: 0,
			actionable: 1,
		}) satisfies Point;
	const points = [
		point("2026-01-01"),
		point("2026-01-02"),
		point(snapshot.updatedAt),
	];
	const period = (label: string, from: string): Period => ({
		label,
		from,
		issues: 0,
		pulls: 0,
		departedIssues: 1,
		departedPulls: 0,
		releases: 0,
		failed: 0,
		recovered: 0,
		added: 0,
		removed: 0,
		total: 3,
		movers: [],
		events: [
			{
				repo: "a",
				kind: "departed",
				text: `Left open issue queue · ${label}`,
				url: "https://github.com/lando/a/issues/1",
			},
			{
				repo: "b",
				kind: "checks",
				text: "Failure",
				url: "https://example.org",
			},
		],
	});
	const data = {
		...snapshot,
		history: {
			count: 3,
			points,
			periods: [
				period("Previous sync", points[1].at),
				period("First saved", points[0].at),
			],
		},
	};
	const setData = mount(History, snapshot);
	expect(root.textContent).toContain("No saved history");
	setData(data);
	expect(root.querySelectorAll("svg")).toHaveLength(4);
	expect(root.querySelectorAll("a")).toHaveLength(1);
	select("Compare snapshots", "First saved");
	select("Change type", "departed");
	setData({ ...snapshot, partial });
	expect(root.textContent).toContain("Left open issue queue · First saved");
	setData({
		...data,
		history: { ...data.history, periods: [...data.history.periods] },
	});
	expect(root.textContent).not.toContain("Failure");
	expect(root.textContent).toContain("Only the first 2 of 3");
	expect(root.textContent).toContain(
		"Exits may be merges, closures or transfers",
	);
	expect(root.querySelector("a")?.href).toBe(
		"https://github.com/lando/a/issues/1",
	);
});

test("a single saved sample has no trend or comparison, and partial data cannot create one", () => {
	const point: Point = {
		at: snapshot.updatedAt,
		repos: 5,
		verified: 0,
		issues: 3,
		pulls: 1,
		code: 0,
		actionable: 0,
		failed: 0,
	};
	const data = {
		...snapshot,
		history: { count: 1, points: [point], periods: [] },
	};
	const setData = mount(History, {
		...data,
		partial: { ...partial, baseline: null },
	});
	expect(root.textContent).toContain("No saved history");
	setData(data);
	expect(root.querySelectorAll("svg")).toHaveLength(0);
	expect(root.querySelector("select")).toBeNull();
	expect(root.textContent).toContain("No comparison available");
	expect(root.textContent).toContain("—");
	setData({ ...snapshot, history: { count: 0, points: [], periods: [] } });
	expect(root.textContent).toContain("No saved history");
});
