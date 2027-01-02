import { createMemo, createSignal, For, Show } from "solid-js";
import type { Point, Snapshot } from "../workbench/types";
import { github } from "../workbench/types";

const metrics = [
	["pulls", "Open PRs"],
	["issues", "Open issues"],
	["code", "Repos with unshipped code"],
	["failed", "Failing default branches"],
] as const;
const labels: Record<string, string> = {
	issues: "Issues",
	pulls: "PRs",
	releases: "Releases",
	departed: "Left queues",
	checks: "Checks",
	debt: "Release debt",
};
const field =
	"max-w-full rounded-md border border-border-default bg-canvas-default px-2.5 py-1.5 text-sm";
const panel = "rounded-md border border-border-default bg-canvas-default";
const format = new Intl.DateTimeFormat("en-US", {
	year: "numeric",
	month: "short",
	day: "numeric",
	hour: "numeric",
	minute: "2-digit",
});
function date(timestamp: string) {
	return format.format(new Date(timestamp));
}

function Evidence(props: { url: string; text: string }) {
	const href = () => github(props.url);
	return (
		<Show when={href() !== "#"} fallback={props.text}>
			<a
				href={href()}
				target="_blank"
				rel="noopener noreferrer"
				class="text-accent-fg hover:underline"
			>
				{props.text} ↗
			</a>
		</Show>
	);
}

function Sparkline(props: {
	points: Point[];
	metric: (typeof metrics)[number][0];
}) {
	const chart = createMemo(() => {
		const values = props.points.map((point) => point[props.metric]);
		const lo = Math.min(...values),
			hi = Math.max(...values);
		const path = values
			.map(
				(value, index) =>
					`${(index * 200) / (values.length - 1)},${lo === hi ? 19 : 34 - (30 * (value - lo)) / (hi - lo)}`,
			)
			.join(" ");
		return { path, label: `${values.length} snapshots, range ${lo} to ${hi}` };
	});
	return (
		<svg
			class="mt-2 h-9 w-full text-pink-600 dark:text-pink-400"
			viewBox="0 0 200 38"
			preserveAspectRatio="none"
			role="img"
			aria-label={chart().label}
		>
			<title>{chart().label}</title>
			<polygon
				points={`0,38 ${chart().path} 200,38`}
				fill="currentColor"
				opacity="0.12"
			/>
			<polyline
				points={chart().path}
				stroke="currentColor"
				stroke-width="2"
				vector-effect="non-scaling-stroke"
				fill="none"
			/>
		</svg>
	);
}

export default function History(props: { data: Snapshot }) {
	const [period, setPeriod] = createSignal("");
	const [kind, setKind] = createSignal("");
	// A progressive refresh isn't a saved sample. Keep the last complete history visible.
	const history = createMemo<Snapshot["history"]>((previous) => {
		const data = props.data;
		if (!data.partial) return data.history;
		if (
			data.partial.baseline &&
			data.history?.points.at(-1)?.at === data.partial.baseline
		)
			return data.history;
		return previous;
	});
	const points = () => history()?.points ?? [];
	const periods = () => history()?.periods ?? [];
	const diff = createMemo(
		() => periods().find((item) => item.label === period()) ?? periods()[0],
	);
	const events = createMemo(
		() =>
			diff()?.events.filter((event) => !kind() || event.kind === kind()) ?? [],
	);
	return (
		<section aria-label="History" class="space-y-3">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<div>
					<h2 class="text-lg font-semibold">History</h2>
					<Show when={points().length > 0}>
						<p class="text-xs text-fg-muted">
							{history()?.count}{" "}
							{history()?.count === 1 ? "snapshot" : "snapshots"} saved ·{" "}
							{date(points()[0].at)}
							<Show when={points().length > 1}>
								{" "}
								– {date(points()[points().length - 1].at)}
							</Show>
						</p>
					</Show>
				</div>
				<Show when={periods().length > 0}>
					<select
						class={field}
						aria-label="Compare snapshots"
						onChange={(e) => setPeriod(e.currentTarget.value)}
					>
						<For each={periods()}>
							{(item) => (
								<option value={item.label} selected={item === diff()}>
									{item.label} · {date(item.from)}
								</option>
							)}
						</For>
					</select>
				</Show>
			</div>
			<Show when={props.data.partial}>
				<p class="text-xs text-attention-fg">
					Sync in progress. Partial results are excluded from history.
				</p>
			</Show>
			<Show
				when={points().at(-1)}
				fallback={
					<p class={`${panel} p-4 text-fg-muted`}>
						No saved history available. Trends need at least two completed
						snapshots.
					</p>
				}
			>
				{(now) => (
					<>
						<div class="grid grid-cols-2 gap-2 lg:grid-cols-4">
							<For each={metrics}>
								{([metric, title]) => (
									<div class={`${panel} flex min-w-0 flex-col p-3`}>
										<span class="grow text-xs text-fg-muted">{title}</span>
										<strong class="text-2xl font-semibold tabular-nums">
											{metric === "code" && !now().verified
												? "—"
												: now()[metric].toLocaleString("en-US")}
										</strong>
										<span class="text-xs text-fg-muted">
											{metric === "code"
												? `${now().verified} verified comparisons`
												: `Across ${now().repos} repos`}
										</span>
										<Show
											when={
												points().length > 1 &&
												(metric !== "code" ||
													points().every((p) => p.verified > 0))
											}
										>
											<Sparkline metric={metric} points={points()} />
										</Show>
									</div>
								)}
							</For>
						</div>
						<p class="text-xs text-fg-muted">
							{points().length > 1
								? `Charts show ${points().length} saved snapshots, equally spaced by sync. Coverage may vary.`
								: "One saved sample is available for charting."}{" "}
							Snapshots miss activity that starts and ends between syncs.
						</p>
						<Show
							when={diff()}
							fallback={
								<p class={`${panel} p-4 text-fg-muted`}>
									No comparison available. A previous snapshot is needed to show
									changes.
								</p>
							}
						>
							{(change) => (
								<>
									<div class={`${panel} overflow-hidden`}>
										<div class="flex flex-wrap items-start justify-between gap-3 bg-canvas-subtle p-3">
											<div class="space-y-1">
												<h3 class="font-semibold">
													Changes since {date(change().from)}
												</h3>
												<p class="tabular-nums">
													Issues +{change().issues} / −{change().departedIssues}{" "}
													· PRs +{change().pulls} / −{change().departedPulls} ·{" "}
													{change().releases} release{" "}
													{change().releases === 1 ? "change" : "changes"} ·{" "}
													{change().failed} newly failing · {change().recovered}{" "}
													recovered
												</p>
												<p class="text-xs text-fg-muted">
													+ entered the open queue · − left it. Exits may be
													merges, closures or transfers.
												</p>
												<Show when={change().added || change().removed}>
													<p class="text-xs text-attention-fg">
														Repository coverage changed: +{change().added} / −
														{change().removed}. Changes compare repos present in
														both snapshots.
													</p>
												</Show>
											</div>
											<select
												aria-label="Change type"
												class={field}
												value={kind()}
												onChange={(e) => setKind(e.currentTarget.value)}
											>
												<option value="">All changes ({change().total})</option>
												<For each={Object.entries(labels)}>
													{([value, label]) => (
														<option value={value} selected={value === kind()}>
															{label}
														</option>
													)}
												</For>
											</select>
										</div>
										<Show when={change().total > change().events.length}>
											<p class="border-t border-border-muted p-3 text-xs text-attention-fg">
												Only the first {change().events.length} of{" "}
												{change().total} changes are available. Filters apply to
												this subset.
											</p>
										</Show>
										<For
											each={events()}
											fallback={
												<p class="border-t border-border-muted p-3 text-fg-muted">
													{change().total
														? "No matching changes in the available events."
														: "No changes observed in open queues, latest releases, verified code counts or CI failures."}
												</p>
											}
										>
											{(event) => (
												<div class="flex items-center justify-between gap-2 border-t border-border-muted px-3 py-2">
													<div class="min-w-0 [overflow-wrap:anywhere]">
														<p class="text-xs text-fg-muted">{event.repo}</p>
														<Evidence url={event.url} text={event.text} />
													</div>
													<span class="shrink-0 rounded-full bg-neutral-muted px-2 py-0.5 text-xs">
														{labels[event.kind] ?? event.kind}
													</span>
												</div>
											)}
										</For>
									</div>
									<div class={`${panel} overflow-hidden`}>
										<div class="bg-canvas-subtle p-3">
											<h3 class="font-semibold">
												Score changes · default profiles
											</h3>
											<p class="text-xs text-fg-muted">
												Both dates use the same default weights, not custom
												settings.
											</p>
										</div>
										<For
											each={change().movers}
											fallback={
												<p class="border-t border-border-muted p-3 text-fg-muted">
													No score changes in this interval.
												</p>
											}
										>
											{(mover) => (
												<div class="flex items-center gap-3 border-t border-border-muted px-3 py-2 tabular-nums">
													<span class="min-w-0 grow [overflow-wrap:anywhere]">
														<Evidence
															url={`https://github.com/lando/${mover.name}/`}
															text={mover.name}
														/>
													</span>
													<span>
														{mover.from} → {mover.to}
													</span>
													<span class="w-12 text-right font-semibold text-pink-700 dark:text-pink-300">
														{mover.to > mover.from ? "+" : ""}
														{mover.to - mover.from}
													</span>
												</div>
											)}
										</For>
									</div>
								</>
							)}
						</Show>
					</>
				)}
			</Show>
		</section>
	);
}
