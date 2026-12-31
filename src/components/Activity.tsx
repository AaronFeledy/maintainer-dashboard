import { Link } from "@tanstack/solid-router";
import { createMemo, createSignal, For, Show } from "solid-js";
import { github, type Snapshot } from "../workbench/types";
export default function Activity(props: {
	data: Snapshot;
	view: "pulls" | "issues" | "releases";
}) {
	const [search, setSearch] = createSignal(""),
		[repo, setRepo] = createSignal(""),
		[filter, setFilter] = createSignal(""),
		[limit, setLimit] = createSignal(25);
	const records = createMemo(() => {
		const data = props.data;
		if (props.view === "releases")
			return data.repos.flatMap((r) =>
				r.release
					? [
							{
								name: r.name,
								title: r.release.tag,
								url: r.release.url,
								date: r.release.date,
								by:
									r.debt?.status === "ok"
										? `${r.debt.count} pending commits on ${r.debt.branch}`
										: "Comparison unavailable",
								detail:
									r.debt?.status === "ok" && r.debt.count
										? "Unreleased changes"
										: "",
								flags:
									r.debt?.status === "ok" && r.debt.count
										? ["Unreleased changes"]
										: [],
								compare: r.debt?.url,
							},
						]
					: [],
			);
		return (props.view === "pulls" ? data.pulls : data.issues).map((x) => {
			const pr = "review" in x && "ci" in x && "draft" in x;
			const flags: string[] = [];
			if (pr) {
				if (x.draft) flags.push("Draft");
				if (x.review === "APPROVED") flags.push("Approved");
				if (x.review === "REVIEW_REQUIRED") flags.push("Review required");
				if (x.ci === "FAILURE" || x.ci === "ERROR") flags.push("Failed CI");
			}
			if (x.bot) flags.push("Automated");
			else if (x.maintainer === false && x.authorMaintainer === false)
				flags.push("No maintainer reply");
			if (!pr && !x.comments) flags.push("No comments");
			return {
				name: x.repo,
				title: `#${x.number} ${x.title}`,
				url: x.url,
				date: x.updatedAt,
				by: `@${x.author} · ${x.comments ?? 0} comments`,
				detail: pr ? `${x.review} · CI ${x.ci}` : x.labels.join(" · "),
				flags,
				compare: "",
			};
		});
	});
	const rows = createMemo(() =>
		records()
			.filter(
				(x) =>
					(!repo() || repo() === x.name) &&
					(!filter() || x.flags.includes(filter())) &&
					`${x.name} ${x.title} ${x.by} ${x.detail}`
						.toLowerCase()
						.includes(search().trim().toLowerCase()),
			)
			.sort((a, b) => Date.parse(b.date) - Date.parse(a.date)),
	);
	const options = createMemo(() =>
		[...new Set(records().flatMap((r) => r.flags))].sort(),
	);
	const field =
		"min-w-0 rounded-md border border-border-default bg-canvas-default px-3 py-2 text-sm text-fg-default";
	return (
		<section class="space-y-4">
			<div class="flex flex-wrap items-center gap-2">
				<input
					class={`${field} grow`}
					aria-label="Search activity"
					type="search"
					placeholder="Search titles, authors, labels…"
					value={search()}
					onInput={(e) => setSearch(e.currentTarget.value)}
				/>
				<select
					class={field}
					aria-label="Repository"
					value={repo()}
					onChange={(e) => setRepo(e.currentTarget.value)}
				>
					<option value="">All repositories</option>
					<For each={props.data.repos.map((r) => r.name).sort()}>
						{(r) => <option>{r}</option>}
					</For>
				</select>
				<select
					class={field}
					aria-label="Filter activity"
					value={filter()}
					onChange={(e) => setFilter(e.currentTarget.value)}
				>
					<option value="">All statuses</option>
					<For each={options()}>{(v) => <option>{v}</option>}</For>
				</select>
			</div>
			<p class="text-xs text-fg-muted">
				{rows().length} of {records().length} ·{" "}
				{props.view === "releases"
					? "Latest stable release per repo"
					: "Most recently updated first"}
			</p>
			<div class="divide-y divide-border-muted rounded-xl border border-border-default bg-canvas-default">
				<For
					each={rows().slice(0, limit())}
					fallback={
						<p class="p-6 text-fg-muted">
							{props.data.partial
								? "No matches in this batch yet."
								: "No matches."}
						</p>
					}
				>
					{(r) => (
						<article class="flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
							<div class="min-w-0 flex-1 basis-72 wrap-anywhere">
								<Link
									class="text-xs font-semibold text-fg-muted hover:underline"
									to="/repo/$name"
									params={{ name: r.name }}
								>
									{r.name}
								</Link>
								<a
									class="mt-1 block font-semibold text-accent-fg hover:underline"
									href={github(r.url)}
									target="_blank"
									rel="noreferrer"
								>
									{r.title} ↗
								</a>
								<div class="mt-1 text-xs text-fg-muted">
									{r.by}{" "}
									<Show when={r.compare}>
										<a
											href={github(r.compare)}
											class="text-accent-fg hover:underline"
											target="_blank"
											rel="noreferrer"
										>
											Compare ↗
										</a>
									</Show>
								</div>
							</div>
							<div class="max-w-full text-xs text-fg-muted sm:text-right">
								<div
									class={
										r.flags.includes("Failed CI")
											? "font-semibold text-danger-fg"
											: "wrap-anywhere"
									}
								>
									{r.detail.replaceAll("_", " ")}
								</div>
								<time title={r.date}>
									{new Date(r.date).toLocaleDateString()}
								</time>
							</div>
						</article>
					)}
				</For>
			</div>
			<Show when={rows().length > limit()}>
				<button
					type="button"
					class={field}
					onClick={() => setLimit((n) => n + 25)}
				>
					Show more
				</button>
			</Show>
		</section>
	);
}
