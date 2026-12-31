// Browser and Node share one deterministic ranker. No clock, storage or network reads.

const defaults = Object.freeze({ release: 35, pr: 25, issue: 25, health: 15 });
const profiles = Object.freeze({
	core: "Core",
	plugin: "Plugin",
	tooling: "Tooling",
	experimental: "Experimental",
	legacy: "Legacy",
	site: "Website",
	other: "Other",
});
const families = {
	core: "core lando",
	plugin:
		"acquia apache backdrop dotnet drupal elasticsearch go joomla lagoon lamp laravel lemp mailhog mailpit mariadb mean memcached mongo mssql mysql nginx node pantheon php phpmyadmin postgres python redis ruby solr symfony tomcat upsun varnish wordpress",
	tooling:
		"argv auto-deploy-action code-sign-action homebrew-core homebrew-lando lando-dev-container-feature lando-update-scripts leia notarize-action pkg-action plugin-test prepare-release-action run-leia-action setup-lando transfer-issue-action vitepress-theme-default-plus",
	experimental:
		"desktop devtool drupal-dev-environment gitpod hyperdrive telemetry v4-preview",
	legacy: "legacy-cli legacy-metrics",
	site: "blog events website",
};
const byName = new Map(
	Object.entries(families).flatMap(([id, names]) =>
		names.split(" ").map((name) => [name, id]),
	),
);
const profileFor = (name) => byName.get(name) || "other";
// Profiles shape release expectations, never discount human requests or alerts.
const releaseFactor = {
	core: 1,
	plugin: 1,
	tooling: 0.7,
	experimental: 0.35,
	legacy: 0.1,
	site: 0,
	other: 0.8,
};
const keys = Object.keys(defaults);
const titles = {
	release: "Release debt",
	pr: "Pull requests",
	issue: "Issues",
	health: "Repository health",
};
const DAY = 86400000;
const stamp = (s) => Date.parse(s) || 0;
const bad = (ci) => ci === "FAILURE" || ci === "ERROR";
const bot = (x) =>
	x.bot ||
	/\[bot\]$|^(dependabot|renovate|github-actions|lando-maintenance|pre-commit-ci|anu-agent)$/i.test(
		x.author || "",
	);
const labels = (x) =>
	(x.labels || []).map((l) =>
		String(l)
			.toLowerCase()
			.trim()
			.replace(/[-_: /]+/g, " "),
	);
const matches = (x, rx) => labels(x).some((l) => rx.test(l));
const regression = (x) => matches(x, /^(?:type |kind |bug )?regression$/);
const urgent = (x) =>
	matches(
		x,
		/^(?:severity |priority |urgency |prio |p0 )?(?:critical|blocker|p0|showstopper|0 critical|critical regression)$/,
	);
const override = (x) =>
	urgent(x) && (regression(x) || matches(x, /critical regression/));
const short = (t) => (t?.length > 80 ? `${t.slice(0, 79)}…` : t || "");
const days = (n) => (n < 1 ? "<1d" : `${Math.floor(n)}d`);
const norm = (weights) => {
	const values = keys.map((k) =>
		Math.max(0, Number(weights?.[k] ?? defaults[k]) || 0),
	);
	const total = values.reduce((a, b) => a + b, 0);
	if (!Number.isFinite(total) || !total) return { ...defaults };
	// Largest remainder: integer category caps always add to 100.
	const a = values.map((v) => 100 * (v / total)),
		ints = a.map(Math.floor);
	const order = keys
		.map((_, i) => i)
		.sort((i, j) => a[j] - ints[j] - (a[i] - ints[i]));
	for (let i = 0, left = 100 - ints.reduce((s, v) => s + v, 0); i < left; i++)
		ints[order[i]]++;
	return Object.fromEntries(keys.map((k, i) => [k, ints[i]]));
};
function group(rows) {
	const m = new Map();
	for (const x of rows || []) {
		if (!m.has(x.repo)) m.set(x.repo, []);
		m.get(x.repo).push(x);
	}
	return m;
}
function rank(data, { weights, since, profiles: overrides } = {}) {
	const now = stamp(data.updatedAt),
		previous = stamp(since) || now - 7 * DAY;
	const age = (t) =>
		stamp(t) ? Math.max(0, (now - stamp(t)) / DAY) : Infinity;
	const isNew = (x) =>
		stamp(x.createdAt) > previous && stamp(x.createdAt) <= now;
	const caps = norm(weights),
		prs = group(data.pulls),
		bugs = group(data.issues);
	return data.repos
		.map((repo) => {
			const name = repo.name,
				base = `https://github.com/lando/${name}`;
			const chosen = overrides?.[name];
			const profile =
				typeof chosen === "string" && Object.hasOwn(profiles, chosen)
					? chosen
					: profileFor(name);
			const pulls = prs.get(name) || [],
				issues = bugs.get(name) || [];
			const notes = [],
				parts = [],
				firstReplies = [];
			let critical = false,
				priority = 0;
			let action = {
				key: "none",
				label: "No immediate action",
				detail: `No outstanding signal for ${name} in this snapshot.`,
				url: base,
			};
			// Select a single next step independently of category caps. Within a tier,
			// queue order puts the strongest evidence first, with stable tie-breakers.
			function suggest(level, key, label, detail, url) {
				if (level > priority) {
					priority = level;
					action = { key, label, detail, url: url || base };
				}
			}
			const add = (key, ratio, reasons) => {
				const max = caps[key],
					points = Math.round(max * Math.max(0, Math.min(1, ratio)));
				parts.push({
					key,
					label: titles[key],
					points,
					max,
					reasons: points ? reasons : [],
				});
			};
			const d = repo.debt,
				h = repo.health || {};
			const debtReasons = [];
			let debt = 0;
			if (d?.status === "ok" && d.count > 0) {
				const docs = Math.min(d.docs || 0, d.count),
					maintenance = Math.min(d.maintenance || 0, d.count - docs);
				const code = d.count - docs - maintenance,
					old = age((code && d.oldestCode) || d.oldest);
				const fixes = Math.min(code, d.fixes || 0),
					branch = d.branch || repo.defaultBranch || "default branch";
				const tag = d.tag || repo.release?.tag || "last release";
				// Don't turn one old commit or a backlog of dependency updates into a release emergency.
				const ageWeight = code ? Math.min(1, (code + fixes) / 3) : 1;
				const volume = code
					? code + 0.04 * (docs + maintenance)
					: 0.2 * docs + 0.25 * maintenance;
				debt =
					(0.46 *
						ageWeight *
						(Number.isFinite(old) ? Math.min(old / 45, 1) : 0) +
						0.32 * (1 - Math.exp(-volume / 4)) +
						0.22 * (1 - Math.exp(-fixes))) *
					(code ? 1 : maintenance ? 0.12 : 0.08) *
					releaseFactor[profile];
				const detail = [
					`${d.count} unreleased commit${d.count === 1 ? "" : "s"} on ${branch} since ${tag}`,
				];
				if (Number.isFinite(old))
					detail.push(
						`oldest ${code && (docs || maintenance) ? "code change " : ""}${days(old)}`,
					);
				if (fixes) detail.push(`${fixes} likely fix${fixes === 1 ? "" : "es"}`);
				if (maintenance) detail.push(`${maintenance} maintenance`);
				if (docs) detail.push(`${docs} docs`);
				const text = detail.join(" · "),
					url = d.url || `${base}/commits/${branch}`;
				debtReasons.push({ text, url });
				if (profile === "site")
					notes.push(
						"Website: branch changes are not treated as release debt.",
					);
				else {
					if (releaseFactor[profile] < 1)
						notes.push(
							`${profiles[profile]}: release debt weighted at ${100 * releaseFactor[profile]}%.`,
						);
					if (!code)
						notes.push(
							"Only maintenance or documentation changes; reduced release weight.",
						);
					if (code && profile !== "legacy")
						suggest(
							debt >= 0.4 ? 55 : 25,
							"release",
							`Assess ${branch} changes since ${tag}`,
							text,
							url,
						);
					else
						suggest(
							10,
							"maintain",
							`Check ${branch} changes since ${tag}`,
							text,
							url,
						);
				}
			}
			if (d?.note && d.status !== "ok") notes.push(d.note);
			if (profile !== "site" && (!d || (d.status !== "ok" && !d.note)))
				notes.push(
					d?.status === "none"
						? "No published release baseline."
						: "Release comparison unavailable; no debt inferred.",
				);
			add("release", debt, debtReasons);

			function queue(key, rows) {
				const pr = key === "pr",
					candidates = [];
				for (const x of rows) {
					const auto = bot(x),
						sev = urgent(x),
						reg = regression(x),
						blocker = !pr && override(x);
					if (blocker) critical = true;
					const created = age(x.createdAt),
						last = age(x.lastContributor),
						fresh = created < 7;
					const waiting =
						stamp(x.lastContributor) > stamp(x.lastMaintainer) &&
						x.maintainer !== null &&
						!x.authorMaintainer &&
						!auto;
					const untouched =
						x.maintainer === false &&
						!x.lastMaintainer &&
						!x.authorMaintainer &&
						!auto;
					const waitAge = Math.min(last, created),
						ask = (waiting || untouched) && waitAge < 90;
					const active = Math.min(age(x.lastHuman), last, created);
					let value = 0,
						why = [],
						level = 0,
						kind,
						label;
					const ref = `${pr ? "PR" : "issue"} #${x.number}`;
					// A first hello is not a merge decision. Opening the dashboard, another
					// community comment, drafts and CI failures cannot satisfy it.
					const first =
						untouched &&
						x.authorMaintainer === false &&
						fresh &&
						stamp(x.createdAt) <= now &&
						x.author &&
						x.author !== "ghost" &&
						(!pr || !["APPROVED", "CHANGES_REQUESTED"].includes(x.review));
					if (first) {
						firstReplies.push({
							repo: name,
							number: x.number,
							kind: pr ? "PR" : "issue",
							author: x.author,
							title: x.title || "",
							url: x.url,
							createdAt: x.createdAt,
							draft: !!x.draft,
						});
					}
					if (pr) {
						const approved = x.review === "APPROVED",
							needs = x.review === "REVIEW_REQUIRED";
						// Opening a draft or a maintainer's own PR isn't a request for review.
						if (!first && (x.draft || (!approved && !needs && !ask))) continue;
						if (approved) {
							value += bad(x.ci) ? 6 : 13;
							why.push(
								bad(x.ci) ? "approved, checks failing" : "approved, still open",
							);
							level = 80;
							kind = bad(x.ci) ? "investigate" : "review";
							label = bad(x.ci)
								? `Inspect failing checks on approved ${ref}`
								: `Recheck approved ${ref}`;
						} else {
							if (x.review === "CHANGES_REQUESTED" && !waiting) continue;
							if (active >= 180 && !ask) continue;
							value += needs ? 4 : 2;
							if (needs) why.push("review required");
							if (ask) {
								value += 2 + 4 * Math.min(waitAge / 14, 1);
								why.push(
									untouched
										? `no maintainer reply · last post ${days(waitAge)} ago`
										: `contributor waiting ${days(waitAge)}`,
								);
							}
							if (bad(x.ci)) {
								value *= 0.65;
								why.push("checks failing");
							}
							if (active >= 90) value *= 0.25;
							level = ask && waitAge < 7 ? 78 : active < 90 ? 50 : 15;
							kind = bad(x.ci) ? "investigate" : "review";
							label = bad(x.ci)
								? `Inspect failing checks on ${ref}`
								: `Review ${ref}`;
						}
						if (fresh) {
							value += 4;
							why.unshift(`opened ${days(created)} ago`);
						}
					} else {
						if (sev || reg) {
							value += blocker ? 20 : sev ? 12 : 8;
							why.push(
								blocker
									? "critical regression"
									: sev
										? "critical label"
										: "regression",
							);
							level = blocker ? 110 : sev ? 100 : 82;
							kind = "investigate";
							label = `Investigate ${blocker ? "critical regression" : sev ? "critical issue" : "regression"} #${x.number}`;
						}
						if (ask) {
							if (fresh) {
								value += 6;
								why.push(`opened ${days(created)} ago`);
							}
							value +=
								(3 + 4 * Math.min(waitAge / 10, 1)) * (waitAge < 30 ? 1 : 0.35);
							why.push(
								untouched
									? `no maintainer reply · last post ${days(waitAge)} ago`
									: `contributor waiting ${days(waitAge)}`,
							);
							if (!fresh && waitAge < 7) {
								value += 5;
								why.push("recent discussion");
							}
							if (!level) {
								level = waitAge < 7 ? 78 : waitAge < 30 ? 60 : 35;
								kind = "reply";
								label = `Reply to ${ref}`;
							}
						}
					}
					if (first) {
						// 22–24 of the default 25 points; failing CI remains a review signal only.
						value = Math.max(
							value,
							(created < 1 ? 46 : 38) - (pr && bad(x.ci) ? 5 : 0),
						);
						why.unshift(
							`first reply due to @${x.author}${x.draft ? " · draft" : ""}`,
						);
					}
					const automated = auto && (pr || (!sev && !reg));
					if (automated) {
						value *= 0.1;
						why.push("automated");
						level = 5;
						kind = "maintain";
						label = `Check automated ${ref}`;
					}
					const url = x.url || `${base}/${pr ? "pull" : "issues"}/${x.number}`;
					if (value > 0)
						candidates.push({
							value,
							auto: automated,
							blocker,
							created,
							number: x.number,
							text: `#${x.number} ${short(x.title)} · ${why.join(" · ")}`,
							url,
							level,
							kind,
							label,
						});
				}
				candidates.sort(
					(a, b) =>
						Number(b.blocker) - Number(a.blocker) ||
						b.value - a.value ||
						a.created - b.created ||
						b.number - a.number,
				);
				for (const c of candidates)
					suggest(
						c.level,
						c.kind,
						c.label,
						`${name} ${pr ? "PR" : "issue"} ${c.text}`,
						c.url,
					);
				// At most five strongest items count, declining by rank. Automation alone is capped.
				let human = 0,
					automated = 0;
				const top = candidates.slice(0, 5);
				top.forEach((c, i) => {
					const v = c.value / Math.sqrt(i + 1);
					if (c.auto) automated += v;
					else human += v;
				});
				add(
					key,
					1 - Math.exp(-(human + Math.min(automated, 1.4)) / 16),
					top.map(({ text, url }) => ({ text, url })),
				);
			}
			queue("pr", pulls);
			queue("issue", issues);
			firstReplies.sort(
				(a, b) =>
					stamp(a.createdAt) - stamp(b.createdAt) || a.number - b.number,
			);
			if (firstReplies.length) {
				const t = firstReplies[0];
				suggest(
					95,
					"reply",
					`Reply to ${t.kind} #${t.number}`,
					`@${t.author} · ${short(t.title)}${t.draft ? " · draft" : ""} · awaiting first maintainer reply`,
					t.url,
				);
			}
			const healthReasons = [];
			let health = 0;
			const branch = repo.defaultBranch || "default branch",
				workflow = h.url || `${base}/actions`;
			if (bad(repo.ci)) {
				const text = `Failing checks on ${branch}`,
					url = repo.defaultHead
						? `${base}/commit/${repo.defaultHead}/checks`
						: `${base}/actions`;
				health += 0.6;
				healthReasons.push({ text, url });
				suggest(
					65,
					"investigate",
					`Inspect ${branch} checks`,
					`${name}: ${text}`,
					url,
				);
			} else if (!repo.ci || repo.ci === "UNKNOWN")
				notes.push("Default branch CI unknown.");
			if (h.releaseFailure) {
				// A failed run can follow a successful publish. Never infer registry state from CI.
				const pub = repo.publication,
					tag =
						h.reason?.match(/on release ([^\s]+?)[.]?$/i)?.[1] ||
						repo.release?.tag ||
						d?.tag;
				const matchesTag =
					pub?.version &&
					(!tag || tag.replace(/^v/, "") === pub.version.replace(/^v/, ""));
				const status = matchesTag ? pub.status : "unknown",
					ref = tag || pub?.version || branch;
				const pkg = matchesTag ? `${pub.name}@${pub.version}` : "";
				const evidence =
					status === "published"
						? `${pkg} is published`
						: status === "missing"
							? `${pkg} not found in registry snapshot${pub.latest ? ` (latest: ${pub.latest})` : ""}`
							: "publication unverified";
				const job = h.reason?.match(/^(.+?) failed on release /i)?.[1];
				const text = `Failed release workflow for ${ref}${job ? ` (${short(job)})` : ""} · ${evidence}`;
				health += status === "published" ? 0.4 : status === "missing" ? 1 : 0.8;
				healthReasons.push({ text, url: workflow });
				if (status === "published")
					notes.push("Version published; reduced release workflow urgency.");
				if (status === "missing")
					notes.push(
						"Version absent from registry snapshot; verify publication before retrying.",
					);
				const label =
					status === "missing"
						? `Verify ${ref} publication`
						: `Inspect ${ref} release workflow`;
				suggest(
					status === "published" ? 62 : 90,
					"investigate",
					label,
					text,
					workflow,
				);
			}
			if (h.repeatFailure) {
				const text =
					"Repeated workflow failures" +
					(!h.releaseFailure && h.reason ? ` · ${h.reason}` : "");
				health += 0.4;
				healthReasons.push({ text, url: workflow });
				suggest(
					61,
					"investigate",
					`Trace repeated failures in ${name}`,
					text,
					workflow,
				);
			}
			if (h.releaseFailure == null && h.repeatFailure == null)
				notes.push("No recent workflow evidence.");
			add("health", health, healthReasons);
			// Change identity on relevant events, not the wall clock, weight adjustments or unrelated branch pushes.
			const events = [...pulls, ...issues]
				.filter((x) => !bot(x) || override(x))
				.map((x) => [x.number, x.updatedAt, x.review, x.ci, x.draft])
				.sort((a, b) => a[0] - b[0]);
			const fingerprint = JSON.stringify([
				repo.release?.tag,
				d?.head,
				d?.count,
				repo.ci,
				h.releaseFailure,
				h.repeatFailure,
				h.url,
				events,
				...(h.releaseFailure && repo.publication
					? [repo.publication.version, repo.publication.status]
					: []),
			]);
			const score = parts.reduce((s, p) => s + p.points, 0);
			const actionable = priority >= 50 || (priority >= 25 && score >= 15);
			return {
				name,
				profile,
				action,
				score,
				actionable,
				critical,
				firstReplies,
				fingerprint,
				newPRs: pulls.filter(isNew).length,
				newIssues: issues.filter(isNew).length,
				parts,
				notes,
			};
		})
		.sort(
			(a, b) =>
				Number(b.critical) - Number(a.critical) ||
				firstOrder(a, b) ||
				b.score - a.score ||
				a.name.localeCompare(b.name, "en"),
		);
}
// Oldest unanswered first inside the seven-day window, never behind routine work.
function firstOrder(a, b) {
	const x = a.firstReplies[0],
		y = b.firstReplies[0];
	return (
		Number(!!y) - Number(!!x) ||
		(x && y ? stamp(x.createdAt) - stamp(y.createdAt) : 0)
	);
}

export { rank, defaults, profiles, profileFor, firstOrder };
