import { Link } from "@tanstack/solid-router";
import { createMemo, createSignal, For, onCleanup, Show } from "solid-js";
import {
	defaults,
	firstOrder,
	profileFor,
	profiles,
} from "../workbench/attention.js";
import { github, type Snapshot } from "../workbench/types";
import {
	categories,
	createTriage,
	keys,
	normalize,
	type Row,
	type Weights,
} from "./TodayPrefs";

const button =
	"cursor-pointer rounded-md border border-border-default bg-btn-bg px-2.5 py-1.5 text-xs font-medium hover:bg-btn-hover-bg disabled:cursor-not-allowed disabled:opacity-50";
const field =
	"min-w-0 rounded-md border border-border-default bg-canvas-default px-2.5 py-1.5 text-sm text-fg-default focus:border-accent-fg";
const panel = "rounded-lg border border-border-default bg-canvas-default";
const pink = "text-pink-700 dark:text-pink-300";
const actions = {
	release: "Release",
	review: "Review",
	reply: "Reply",
	investigate: "Investigate",
	maintain: "Maintain",
	none: "No action",
};
const lanes = {
	today: "Queue",
	all: "All ranked",
	critical: "Critical",
	fresh: "New activity",
	pinned: "Pinned",
	waiting: "Waiting",
	hidden: "Snoozed / ack",
	notes: "Notes",
};
type Lane = keyof typeof lanes;
const laneKeys = Object.keys(lanes) as Lane[];
const pageSize = 10;
function wait(minutes: number) {
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	return hours < 24
		? `${hours}h ${minutes % 60}m`
		: `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

function FirstReplies(props: { rows: Row[]; data: Snapshot }) {
	// Local repo deferrals and filters never apply to unanswered threads.
	const pending = createMemo(() =>
		props.rows
			.flatMap((row) => row.firstReplies)
			.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt)),
	);
	const failed = createMemo(
		() =>
			new Set(
				props.data.pulls
					.filter((pr) => pr.ci === "FAILURE" || pr.ci === "ERROR")
					.map((pr) => `${pr.repo}#${pr.number}`),
			),
	);
	function thread(t: Row["firstReplies"][number]) {
		const minutes = () =>
			Math.max(
				0,
				Math.floor(
					(Date.parse(props.data.updatedAt) - Date.parse(t.createdAt)) / 60000,
				),
			);
		return (
			<div class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-border-muted border-t px-4 py-2.5">
				<a
					class="min-w-0 flex-1 basis-72 wrap-anywhere text-sm hover:underline"
					href={github(t.url)}
					target="_blank"
					rel="noreferrer"
				>
					<span class={`font-semibold ${pink}`}>
						{t.repo} · {t.draft ? "Draft " : ""}
						{t.kind} #{t.number}
					</span>{" "}
					<Show when={t.kind === "PR" && failed().has(`${t.repo}#${t.number}`)}>
						<span class="mr-1 rounded bg-danger-subtle px-1 text-danger-fg text-xs">
							CI failing
						</span>
					</Show>{" "}
					{t.title} <span aria-hidden="true">↗</span>
				</a>
				<span class="text-fg-muted text-xs">
					@{t.author} ·{" "}
					<time
						dateTime={t.createdAt}
						title={new Date(t.createdAt).toLocaleString()}
						class={
							minutes() >= 1440
								? "font-semibold text-attention-fg"
								: "font-medium text-fg-default"
						}
					>
						waiting {wait(minutes())}
					</time>
				</span>
			</div>
		);
	}
	return (
		<section
			aria-label="First replies"
			class={`${panel} overflow-hidden ${pending().length ? "border-pink-400/60" : ""}`}
		>
			<div
				class={`flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 ${pending().length ? "bg-pink-500/5" : ""}`}
			>
				<h2 class="font-semibold text-sm">
					First replies{" "}
					<span
						class={`ml-1 rounded-full bg-pink-500/10 px-2 py-0.5 tabular-nums ${pink}`}
					>
						{pending().length}
					</span>
				</h2>
				<p class="text-fg-muted text-xs">
					{pending().length
						? "Community issues and PRs opened in the last 7 days · oldest first"
						: props.data.partial && !props.data.partial.activityDone
							? "Checking recent community threads…"
							: "No confirmed unanswered threads opened in the last 7 days."}
				</p>
			</div>
			<For each={pending().slice(0, 4)}>{thread}</For>
			<Show when={pending().length > 4}>
				<details>
					<summary class="cursor-pointer border-border-muted border-t px-4 py-2 text-accent-fg text-xs">
						Show {pending().length - 4} more conversations
					</summary>
					<For each={pending().slice(4)}>{thread}</For>
				</details>
			</Show>
		</section>
	);
}

function WeightControls(props: {
	weights: Weights;
	apply: (next: Weights) => void;
}) {
	const [message, setMessage] = createSignal("");
	function submit(form: HTMLFormElement, reset = false) {
		const values = new FormData(form);
		const next = reset
			? { ...defaults }
			: normalize(
					Object.fromEntries(keys.map((k) => [k, Number(values.get(k))])),
				);
		if (!next) {
			setMessage("Give at least one category a positive weight.");
			return;
		}
		props.apply(next);
		for (const k of keys) {
			const input = form.elements.namedItem(k);
			if (input instanceof HTMLInputElement) input.value = String(next[k]);
		}
		setMessage("Applied · 100 points total");
	}
	return (
		<details class="border-border-muted border-t px-3 py-2 text-xs">
			<summary class="cursor-pointer font-medium text-fg-muted hover:text-fg-default">
				Scoring weights · {keys.map((k) => props.weights[k]).join(" / ")}
			</summary>
			<form
				class="mt-3 flex flex-wrap items-end gap-2"
				onSubmit={(e) => {
					e.preventDefault();
					submit(e.currentTarget);
				}}
			>
				<For each={keys}>
					{(key) => (
						<label class="grid grow basis-24 gap-1">
							{categories[key]}
							<input
								class={field}
								type="number"
								min="0"
								max="100"
								required
								name={key}
								value={props.weights[key]}
							/>
						</label>
					)}
				</For>
				<button type="submit" class={button}>
					Apply weights
				</button>
				<button
					type="button"
					class={button}
					onClick={(e) => {
						if (e.currentTarget.form) submit(e.currentTarget.form, true);
					}}
				>
					Reset defaults
				</button>
				<output class="w-full text-fg-muted">
					{message() ||
						"Weights scale to 100 points. Profiles adjust release debt only."}
				</output>
			</form>
		</details>
	);
}

function Breakdown(props: { row: Row; pushed?: string }) {
	return (
		<section class="border-border-muted border-t bg-canvas-subtle p-3 text-xs">
			<h3 class="font-semibold">Score breakdown · {props.row.score} / 100</h3>
			<p class="mt-1 text-fg-muted">
				{[
					props.pushed
						? `Pushed ${new Date(props.pushed).toLocaleDateString()}`
						: "",
					...props.row.notes,
				]
					.filter(Boolean)
					.join(" · ")}
			</p>
			<div class="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
				<For each={props.row.parts}>
					{(part) => (
						<div class="min-w-0">
							<div class="mb-1 flex justify-between gap-2 font-semibold">
								{part.label}
								<span class="tabular-nums">
									{part.points} / {part.max}
								</span>
							</div>
							<For each={part.reasons}>
								{(reason) => (
									<a
										class="block wrap-anywhere py-1 text-accent-fg hover:underline"
										href={github(reason.url)}
										target="_blank"
										rel="noreferrer"
									>
										{reason.text}
									</a>
								)}
							</For>
						</div>
					)}
				</For>
			</div>
		</section>
	);
}

type Triage = ReturnType<typeof createTriage>;
function Manage(props: {
	row: Row;
	triage: Triage;
	partial: boolean;
	close: () => void;
	editing: (active: boolean) => void;
}) {
	const name = props.row.name;
	const local = props.triage;
	const deferred = () => local.waiting().has(name) || local.hidden().has(name);
	function defer(kind: Parameters<Triage["defer"]>[1]) {
		local.defer(props.row, kind);
		props.close();
	}
	onCleanup(() => props.editing(false));
	return (
		<section class="grid gap-4 border-border-muted border-t bg-canvas-subtle p-3 text-xs sm:grid-cols-2">
			<div>
				<label class="grid gap-1 font-medium">
					Private note
					<textarea
						class={`${field} w-full resize-y font-normal`}
						rows={3}
						autocomplete="off"
						placeholder="What’s blocking this?"
						value={local.note(name)}
						onFocus={() => props.editing(true)}
						onInput={(e) => local.writeNote(name, e.currentTarget.value)}
						onBlur={() => {
							local.commitNote();
							props.editing(false);
						}}
					/>
				</label>
				<p class="mt-1 text-fg-muted">
					Saved in this browser only. Never sent to GitHub or included in
					exports.
				</p>
			</div>
			<div class="min-w-0">
				<label class="grid gap-1 font-medium">
					Scoring profile
					<select
						class={field}
						value={local.overrides().get(name) ?? ""}
						onChange={(e) => local.profile(name, e.currentTarget.value)}
					>
						<option value="">Automatic · {profiles[profileFor(name)]}</option>
						<For each={Object.entries(profiles)}>
							{([id, label]) => <option value={id}>{label}</option>}
						</For>
					</select>
				</label>
				<div class="my-2 flex flex-wrap gap-2">
					<Show
						when={!props.row.critical}
						fallback={
							<strong class="text-danger-fg">Critical · Always visible</strong>
						}
					>
						<Show
							when={!deferred()}
							fallback={
								<button
									type="button"
									class={button}
									onClick={() => defer("restore")}
								>
									Restore
								</button>
							}
						>
							<button
								type="button"
								class={button}
								onClick={() => defer("wait")}
							>
								Waiting
							</button>
							<button
								type="button"
								class={button}
								disabled={props.partial}
								onClick={() => defer("snooze")}
							>
								Snooze 7d
							</button>
							<button
								type="button"
								class={button}
								disabled={props.partial}
								onClick={() => defer("ack")}
							>
								Acknowledge
							</button>
						</Show>
					</Show>
				</div>
				<Show when={!props.row.critical}>
					<p class="text-fg-muted">
						{props.partial
							? "Snooze and acknowledge require a complete sync."
							: "Waiting lasts until restored. Changed signals clear snoozes and acknowledgments."}
					</p>
				</Show>
			</div>
		</section>
	);
}

function Filter(props: {
	label: string;
	value: string;
	options: Record<string, string>;
	change: (value: string) => void;
}) {
	return (
		<select
			aria-label={props.label}
			class={`${field} grow ${props.value ? "border-accent-fg" : ""}`}
			value={props.value}
			onChange={(e) => props.change(e.currentTarget.value)}
		>
			<option value="">{props.label}</option>
			<For each={Object.entries(props.options)}>
				{([key, label]) => <option value={key}>{label}</option>}
			</For>
		</select>
	);
}

export default function Today(props: { data: Snapshot }) {
	// Hold the ranked list during edits: a newly arrived item could otherwise
	// reorder the DOM or move the active textarea off the current page.
	const [editing, setEditing] = createSignal<Snapshot>();
	const data = () => editing() ?? props.data;
	const local = createTriage(data);
	const [lane, setLane] = createSignal<Lane>("today");
	const [search, setSearch] = createSignal("");
	const [reason, setReason] = createSignal("");
	const [action, setAction] = createSignal("");
	const [profile, setProfile] = createSignal("");
	const [page, setPage] = createSignal(0);
	const [drawer, setDrawer] = createSignal<{
		name: string;
		type: "manage" | "score";
	}>();
	const close = () => setDrawer(undefined);
	const query = () => search().trim().toLowerCase();
	const expanded = () => lane() === "today" && !!query();
	const filtered = () =>
		!!(query() || reason() || action() || profile() || lane() !== "today");
	function resetPage() {
		close();
		setPage(0);
	}
	function reset(next: Lane = "today") {
		setSearch("");
		setAction("");
		setReason("");
		setProfile("");
		setLane(next);
		resetPage();
	}
	const pinned = (r: Row) => local.pins().has(r.name);
	const visible = (r: Row) =>
		r.critical || (!local.waiting().has(r.name) && !local.hidden().has(r.name));
	const match: Record<Lane, (r: Row) => boolean> = {
		today: (r) => r.critical || (visible(r) && (r.actionable || pinned(r))),
		all: () => true,
		critical: (r) => r.critical,
		fresh: (r) => visible(r) && r.newPRs + r.newIssues > 0,
		pinned,
		waiting: (r) => !r.critical && local.waiting().has(r.name),
		hidden: (r) => !r.critical && local.hidden().has(r.name),
		notes: (r) => !!local.note(r.name).trim(),
	};
	const base = createMemo(() =>
		local
			.rows()
			.filter(
				(r) =>
					(!query() ||
						`${r.name} ${r.action.label} ${r.action.detail}`
							.toLowerCase()
							.includes(query())) &&
					(!action() || r.action.key === action()) &&
					(!profile() || r.profile === profile()) &&
					(!reason() ||
						r.parts.some((p) => p.key === reason() && p.reasons.length)),
			),
	);
	const rows = createMemo(() =>
		base()
			.filter(expanded() ? match.all : match[lane()])
			.sort(
				(a, b) =>
					Number(b.critical) - Number(a.critical) ||
					firstOrder(a, b) ||
					Number(pinned(b)) - Number(pinned(a)),
			),
	);
	const offset = () =>
		Math.min(page(), Math.max(0, Math.ceil(rows().length / pageSize) - 1)) *
		pageSize;
	const current = createMemo(
		() =>
			new Map(
				rows()
					.slice(offset(), offset() + pageSize)
					.map((r) => [r.name, r]),
			),
	);
	const pushes = createMemo(
		() => new Map(data().repos.map((repo) => [repo.name, repo.pushedAt])),
	);
	function ticket(name: string, index: () => number) {
		// Key by name rather than rank result objects, which change on every sync.
		const row = () => current().get(name) as Row;
		const isPinned = () => local.pins().has(name);
		const hidden = () => local.hidden().get(name);
		const waiting = () => local.waiting().has(name);
		const open = (type: "manage" | "score") =>
			drawer()?.name === name && drawer()?.type === type;
		function toggle(type: "manage" | "score") {
			setDrawer(open(type) ? undefined : { name, type });
		}
		return (
			<article class="min-w-0" aria-label={name}>
				<div class="grid items-center gap-x-3 gap-y-2 px-3 py-3 sm:grid-cols-[1fr_auto] lg:grid-cols-[1.6rem_minmax(9rem,1fr)_minmax(0,2.6fr)_auto]">
					<span class="hidden text-center text-fg-muted text-xs tabular-nums lg:block">
						{offset() + index() + 1}
					</span>
					<div class="min-w-0">
						<Link
							to="/repo/$name"
							params={{ name }}
							class="wrap-anywhere font-semibold text-accent-fg hover:underline"
						>
							{name}
						</Link>
						<div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-fg-muted text-xs">
							<span>
								{profiles[row().profile]}
								{local.overrides().has(name) ? " · custom" : ""}
							</span>
							<Show
								when={row().critical}
								fallback={
									<Show when={waiting() || hidden()}>
										<span class="text-attention-fg">
											{waiting()
												? "Waiting"
												: hidden()?.until
													? `Snoozed to ${new Date(Number(hidden()?.until)).toLocaleDateString()}`
													: "Acknowledged"}
										</span>
										<button
											type="button"
											class="cursor-pointer text-accent-fg hover:underline"
											onClick={() => local.defer(row(), "restore")}
										>
											Restore
										</button>
									</Show>
								}
							>
								<strong class="rounded bg-danger-subtle px-1 text-danger-fg">
									Critical
								</strong>
							</Show>
							<Show when={row().newPRs > 0}>
								<span class="text-done-fg">
									{row().newPRs} new PR{row().newPRs === 1 ? "" : "s"}
								</span>
							</Show>
							<Show when={row().newIssues > 0}>
								<span class="text-done-fg">
									{row().newIssues} new issue{row().newIssues === 1 ? "" : "s"}
								</span>
							</Show>
						</div>
					</div>
					<div class="min-w-0 wrap-anywhere sm:col-span-2 sm:row-start-2 lg:col-span-1 lg:col-start-3 lg:row-start-1">
						<a
							class={`font-medium hover:underline ${row().action.key === "none" ? "text-fg-muted" : "text-fg-default"}`}
							href={github(row().action.url)}
							target="_blank"
							rel="noreferrer"
						>
							{row().action.label}{" "}
							<span aria-hidden="true" class="text-accent-fg">
								↗
							</span>
						</a>
						<p class="mt-0.5 text-fg-muted text-xs leading-relaxed">
							{row().action.detail}
						</p>
					</div>
					<div class="flex flex-wrap items-center gap-2 sm:col-start-2 sm:row-start-1 lg:col-start-4">
						<button
							type="button"
							aria-label={`Score breakdown for ${name}: ${row().score} of 100`}
							title="Score breakdown"
							aria-expanded={open("score")}
							class="mr-auto w-16 cursor-pointer rounded px-1 py-1 text-fg-muted text-xs tabular-nums hover:bg-canvas-subtle sm:mr-2"
							onClick={() => toggle("score")}
						>
							<strong class={`text-sm ${pink}`}>{row().score}</strong> / 100
							<span class="mt-1 block h-1 overflow-hidden rounded-full bg-neutral-muted">
								<span
									class="block h-full bg-pink-500"
									style={{ width: `${row().score}%` }}
								/>
							</span>
						</button>
						<button
							type="button"
							aria-pressed={isPinned()}
							aria-label={`${isPinned() ? "Unpin" : "Pin"} ${name}`}
							class={`${button} ${isPinned() ? pink : ""}`}
							onClick={() => local.pin(name)}
						>
							{isPinned() ? "★ Pinned" : "☆ Pin"}
						</button>
						<button
							type="button"
							aria-expanded={open("manage")}
							aria-label={`Manage ${name}: note, profile and visibility`}
							class={button}
							onClick={() => toggle("manage")}
						>
							<Show when={local.note(name).trim()}>
								<span class={pink} title="Has a private note">
									●{" "}
								</span>
							</Show>
							{open("manage") ? "Close" : "Manage"}
						</button>
					</div>
				</div>
				<Show when={open("score")}>
					<Breakdown row={row()} pushed={pushes().get(name)} />
				</Show>
				<Show when={open("manage")}>
					<Manage
						row={row()}
						triage={local}
						partial={!!props.data.partial}
						close={close}
						editing={(active) => setEditing(active ? props.data : undefined)}
					/>
				</Show>
			</article>
		);
	}
	return (
		<div class="space-y-4 text-fg-default text-sm">
			<Show when={local.warning()}>
				<p
					role="alert"
					class="rounded-md bg-attention-subtle p-3 text-attention-fg"
				>
					Browser storage unavailable or unreadable. Local changes may not
					persist.
				</p>
			</Show>
			<FirstReplies rows={local.rows()} data={data()} />
			<section class={`${panel} overflow-hidden`} aria-label="Repository queue">
				<div class="flex flex-wrap items-center justify-between gap-2 px-3 pt-3">
					<h2 class="font-semibold">Repository queue</h2>
					<span class="text-fg-muted text-xs">
						{local.previous
							? `New PRs and issues since ${new Date(local.previous).toLocaleString()}`
							: "First visit · New activity covers 7 days"}
					</span>
				</div>
				<div class="flex flex-wrap gap-1 px-2 py-2">
					<For each={laneKeys}>
						{(key) => {
							const count = createMemo(() => base().filter(match[key]).length);
							const selected = () =>
								expanded() ? key === "all" : key === lane();
							return (
								<button
									type="button"
									aria-pressed={selected()}
									class={`cursor-pointer rounded-md px-2 py-1.5 font-medium text-xs ${selected() ? `bg-pink-500/10 ${pink}` : key === "critical" && count() ? "text-danger-fg hover:bg-danger-subtle" : "text-fg-muted hover:bg-canvas-subtle"}`}
									onClick={() => {
										if (key === "today") setSearch("");
										setLane(key);
										resetPage();
									}}
								>
									{lanes[key]}{" "}
									<span class="ml-1 rounded-full bg-neutral-muted/40 px-1.5 py-0.5 tabular-nums">
										{count()}
									</span>
								</button>
							);
						}}
					</For>
				</div>
				<div class="flex flex-wrap items-center gap-2 px-3 pb-3">
					<input
						type="search"
						class={`${field} grow-[3] basis-52`}
						aria-label="Search repositories and actions"
						placeholder="Search repositories and actions…"
						value={search()}
						onInput={(e) => {
							setSearch(e.currentTarget.value);
							resetPage();
						}}
					/>
					<Filter
						label="All actions"
						options={actions}
						value={action()}
						change={(v) => {
							setAction(v);
							resetPage();
						}}
					/>
					<Filter
						label="All reasons"
						options={categories}
						value={reason()}
						change={(v) => {
							setReason(v);
							resetPage();
						}}
					/>
					<Filter
						label="All profiles"
						options={profiles}
						value={profile()}
						change={(v) => {
							setProfile(v);
							resetPage();
						}}
					/>
					<Show when={filtered()}>
						<button
							type="button"
							class="cursor-pointer px-1 text-accent-fg text-xs hover:underline"
							onClick={() => reset()}
						>
							Clear filters
						</button>
					</Show>
				</div>
				<WeightControls
					weights={local.weights()}
					apply={(v) => {
						local.apply(v);
						resetPage();
					}}
				/>
				<div class="flex flex-wrap items-center justify-between gap-2 border-border-default border-y bg-canvas-subtle px-3 py-2 text-fg-muted text-xs tabular-nums">
					<span>
						{rows().length
							? `${offset() + 1}–${offset() + current().size} of `
							: ""}
						{rows().length} repositories
						{expanded() ? " · Searching all statuses" : ""}
					</span>
					<Show when={rows().length > pageSize}>
						<div class="flex gap-1">
							<button
								type="button"
								class={button}
								disabled={offset() === 0}
								onClick={() => {
									close();
									setPage(offset() / pageSize - 1);
								}}
							>
								Previous
							</button>
							<button
								type="button"
								class={button}
								disabled={offset() + pageSize >= rows().length}
								onClick={() => {
									close();
									setPage(offset() / pageSize + 1);
								}}
							>
								Next
							</button>
						</div>
					</Show>
				</div>
				<div class="divide-y divide-border-muted">
					<For
						each={[...current().keys()]}
						fallback={
							<div class="space-y-2 px-3 py-8 text-center">
								<p class="font-medium">
									{filtered()
										? data().partial
											? "No matches yet"
											: "No matching repositories"
										: data().partial
											? "Checking for more work…"
											: "Queue clear"}
								</p>
								<button
									type="button"
									class="cursor-pointer text-accent-fg hover:underline"
									onClick={() => reset(filtered() ? "today" : "all")}
								>
									{filtered()
										? "Clear filters"
										: "View all ranked repositories"}
								</button>
							</div>
						}
					>
						{ticket}
					</For>
				</div>
			</section>
		</div>
	);
}
