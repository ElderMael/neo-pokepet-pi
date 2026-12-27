/**
 * /pet command dispatch: the switch only. Behaviour lives in
 * pet-controller.ts, render.ts and the modules it imports.
 */

import { existsSync } from "node:fs";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem } from "@earendil-works/pi-tui";
import { awakeInfo, awakePid, isAwake, startAwake, stopAwake } from "./awake.ts";
import { MAX_ZOOM, MIN_ZOOM, parseFeedAmount, parseZoom, setZoom } from "./config.ts";
import { FEED_FOOD_COMPLETIONS, feedComboNotify, feedNotify, MESSAGES, parseFeedFood } from "./content.ts";
import { DIALOG_PRESETS, parseDialogPreset, setDialog } from "./dialog.ts";
import {
	getElectronAvailability,
	getManagerStatus,
	launchElectron,
	retryElectronSetup,
	stopElectron,
} from "./electron-manager.ts";
import { MON } from "./mons.ts";
import {
	activateImagePet,
	choosePet,
	ensureImageReady,
	feedPetResult,
	formatGalleryPet,
	getSystemProcesses,
	isValidKillPid,
	resolveUninstallTargetDir,
	setMood,
} from "./pet-controller.ts";
import {
	fetchPetdexManifest,
	installPetdexPet,
	isValidSlug,
	listLocalPetdexPets,
	PETDEX_PETS_DIR,
	uninstallPetdexPet,
} from "./petdex.ts";
import { render, usagePct } from "./render.ts";
import { asciiMon, displayName, isPetdexStyle, pick, runtime } from "./runtime.ts";
import { getPetPersonality, readEvents, saveState, state, tierOf } from "./state.ts";
import { prepareTerminalSprite, resetTerminalSprite } from "./terminal-sprite.ts";
import { fmtTokens, getUsageWindows, invalidateUsageCache, parseCap } from "./usage.ts";

type PetCommandHandler = (ctx: ExtensionContext, value: string, rest: string[]) => Promise<void>;
interface PetCommandDef {
	cmd: string;
	aliases?: string[];
	usage: string;
	description: string;
	/** First-argument completions (static or lazily computed, e.g. installed pets). */
	completions?: string[] | (() => string[]);
	handler: PetCommandHandler;
}

/** One command table: dispatch, /pet help and the index description all derive from it. */
export const PET_COMMANDS: PetCommandDef[] = [
	{
		cmd: "help",
		usage: "/pet help",
		description: "Show this help list",
		handler: async (ctx, _value) => {
			const helpLines = ["Available commands:", ...PET_COMMAND_HELP.map((h) => `  ${h.usage} - ${h.description}`)];
			return ctx.ui.notify(helpLines.join("\n"), "info");
		},
	},
	{
		cmd: "style",
		completions: ["ascii", "image", "terminal"],
		usage: "/pet style ascii|image|terminal",
		description: "Switch rendering style",
		handler: async (ctx, value) => {
			const style = value.toLowerCase();
			if (style !== "ascii" && style !== "image" && style !== "terminal")
				return ctx.ui.notify("Usage: /pet style ascii|image|terminal", "error");
			if (style === "image" || style === "terminal") {
				if (!state.imagePetSlug) {
					const first = listLocalPetdexPets()[0];
					if (!first) return ctx.ui.notify("No Petdex pets installed. Try /pet install boba or /pet gallery.", "error");
					state.imagePetSlug = first.slug;
				}
			}
			state.style = style;
			if (style === "image") {
				await ensureImageReady();
				launchElectron();
			} else if (style === "terminal") {
				// In-terminal sprite only — ensure no desktop window lingers.
				stopElectron();
				resetTerminalSprite();
				await prepareTerminalSprite();
			} else {
				stopElectron();
			}
			state.visible = true;
			saveState();
			runtime.lastRendered = "";
			const onlineMsg =
				style === "image"
					? "Petdex image mode online!"
					: style === "terminal"
						? "Petdex in-terminal sprite online!"
						: "ASCII mode online!";
			setMood("happy", { message: onlineMsg });
			return ctx.ui.notify(`Pet style set to ${style}.`, "info");
		},
	},
	{
		cmd: "setup",
		aliases: ["repair"],
		usage: "/pet setup | repair",
		description: "Install/repair the Electron companion runtime",
		handler: async (ctx, _value) => {
			const avail = getElectronAvailability();
			if (avail.status === "ready") {
				return ctx.ui.notify("Electron companion is already installed and ready.", "info");
			}
			ctx.ui.notify("Setting up the Electron companion (one-time download)\u2026", "info");
			retryElectronSetup();
			return;
		},
	},
	{
		cmd: "list",
		usage: "/pet list",
		description: "List installed pets for active style",
		handler: async (ctx, _value) => {
			if (isPetdexStyle()) {
				const pets = listLocalPetdexPets();
				if (pets.length === 0) return ctx.ui.notify("No installed Petdex pets. Try /pet install boba.", "info");
				return ctx.ui.notify(
					`Installed Petdex pets:\n${pets.map((pet) => `${pet.slug} - ${pet.metadata.displayName}`).join("\n")}`,
					"info",
				);
			}
			const lines = Object.values(MON).map((pet) => `${pet.name} ${pet.tag}  (${pet.type})`);
			return ctx.ui.notify(`Available ASCII pets:\n${lines.join("\n")}`, "info");
		},
	},
	{
		cmd: "gallery",
		usage: "/pet gallery [query]",
		description: "Search public Petdex gallery",
		handler: async (ctx, value) => {
			const query = value.toLowerCase();
			const manifest = await fetchPetdexManifest();
			// Skip haystacks when unfiltered: every pet passes.
			const pets = query
				? manifest.pets
						.filter((pet) => `${pet.slug} ${pet.displayName} ${pet.kind ?? ""}`.toLowerCase().includes(query))
						.slice(0, 20)
				: manifest.pets.slice(0, 20);
			if (pets.length === 0) return ctx.ui.notify(`No Petdex gallery pets matched "${value}".`, "info");
			return ctx.ui.notify(`Petdex gallery:\n${pets.map(formatGalleryPet).join("\n")}`, "info");
		},
	},
	{
		cmd: "install",
		usage: "/pet install <slug>",
		description: "Download and choose a Petdex pet",
		handler: async (ctx, value) => {
			const slug = value.toLowerCase();
			if (!slug) return ctx.ui.notify("Usage: /pet install <slug>", "error");
			if (!isValidSlug(slug)) return ctx.ui.notify("Invalid pet slug.", "error");
			const pet = await installPetdexPet(slug);
			if (state.style !== "terminal") state.style = "image";
			state.nick = "";
			await activateImagePet(pet.slug);
			if (state.style === "terminal") {
				resetTerminalSprite();
				await prepareTerminalSprite();
			}
			saveState();
			setMood("happy", { message: `${pet.metadata.displayName} installed! ✦` });
			return ctx.ui.notify(`Installed and selected ${pet.metadata.displayName}.`, "info");
		},
	},
	{
		cmd: "uninstall",
		aliases: ["remove", "delete"],
		completions: () => listLocalPetdexPets().map((pet) => pet.slug),
		usage: "/pet uninstall | remove | delete <slug>",
		description: "Uninstall and delete a Petdex pet from disk",
		handler: async (ctx, value) => {
			const slug = value.toLowerCase();
			if (!slug) return ctx.ui.notify("Usage: /pet uninstall <slug>", "error");
			const targetDir = resolveUninstallTargetDir(slug);
			if (!targetDir) return ctx.ui.notify("Invalid pet slug.", "error");
			if (!existsSync(targetDir)) {
				return ctx.ui.notify(`Pet "${slug}" is not installed.`, "error");
			}

			uninstallPetdexPet(slug, PETDEX_PETS_DIR);

			if (state.imagePetSlug === slug) {
				const pets = listLocalPetdexPets();
				if (pets.length > 0) {
					state.imagePetSlug = pets[0].slug;
					await activateImagePet(state.imagePetSlug);
				} else {
					state.imagePetSlug = "";
					state.style = "ascii";
					state.asciiPetKey = "pikachu";
					stopElectron();
				}
				saveState();
				runtime.lastRendered = "";
			}

			setMood("happy", { message: `Uninstalled ${slug}!` });
			return ctx.ui.notify(`Successfully uninstalled and deleted "${slug}" from disk.`, "info");
		},
	},
	{
		cmd: "choose",
		completions: () => [...Object.keys(MON), ...listLocalPetdexPets().map((pet) => pet.slug)],
		usage: "/pet choose <id>",
		description: "Partner with an ASCII pet or installed Petdex pet",
		handler: async (ctx, value) => {
			const note = await choosePet(value);
			return ctx.ui.notify(note, "info");
		},
	},
	{
		cmd: "nick",
		usage: "/pet nick <nickname>",
		description: "Set custom nickname",
		handler: async (ctx, value) => {
			if (!value) return ctx.ui.notify("Usage: /pet nick <nickname>", "error");
			state.nick = value;
			saveState();
			render();
			return ctx.ui.notify(`Nicknamed ${state.nick} ♥`, "info");
		},
	},
	{
		cmd: "feed",
		completions: FEED_FOOD_COMPLETIONS,
		usage: "/pet feed [n] [food] | [food] [n]",
		description: "Feed your pet (n sets the persistent default; food e.g. berry, donut)",
		handler: async (ctx, _value, rest) => {
			// One number (amount) and/or one food word, in either order;
			// anything else — or a duplicate — errors without feeding.
			let amount: number | null = null;
			let food: ReturnType<typeof parseFeedFood> = null;
			for (const token of rest) {
				const parsed = parseFeedAmount(token);
				if (parsed !== null) {
					if (amount !== null) return ctx.ui.notify("Usage: /pet feed [n] [food] | [food] [n]", "error");
					amount = parsed;
				} else {
					const parsedFood = parseFeedFood(token);
					if (!parsedFood || food !== null) return ctx.ui.notify("Usage: /pet feed [n] [food] | [food] [n]", "error");
					food = parsedFood;
				}
			}
			const result = feedPetResult(amount ?? undefined, food ?? undefined);
			return ctx.ui.notify(
				result.combo
					? feedComboNotify(displayName(), result, result.foods)
					: feedNotify(displayName(), result, result.food),
				"info",
			);
		},
	},
	{
		cmd: "limit",
		aliases: ["limits", "usage"],
		completions: ["5h", "5hr", "hour", "hourly", "week", "weekly", "wk"],
		usage: "/pet limit | limits | usage [5h|week <n>]",
		description: "Show/set rolling usage caps (e.g. 10m, 50m)",
		handler: async (ctx, value) => {
			const [which = "", ...capParts] = value.split(/\s+/).filter(Boolean);
			const target = which.toLowerCase();
			const is5h = target === "5h" || target === "5hr" || target === "hour" || target === "hourly";
			const isWeek = target === "week" || target === "weekly" || target === "wk";
			if (!target) {
				const u = getUsageWindows(true);
				const p5 = Math.round(usagePct(u.h5.tokens, state.cap5h));
				const pW = Math.round(usagePct(u.week.tokens, state.capWeek));
				const lines = [
					"Usage (local token consumption from session logs vs your caps):",
					`  5h:   ${fmtTokens(u.h5.tokens)} / ${fmtTokens(state.cap5h)} (${p5}%)  $${u.h5.cost.toFixed(2)}`,
					`  week: ${fmtTokens(u.week.tokens)} / ${fmtTokens(state.capWeek)} (${pW}%)  $${u.week.cost.toFixed(2)}`,
					"Set caps:  /pet limit 5h <n>  |  /pet limit week <n>   (n like 10m, 50m, 1.5b)",
					"Note: real Anthropic/OpenAI weekly & 5h limits aren't exposed to extensions;",
					"this tracks YOUR own usage from ~/.pi/agent/sessions logs.",
				];
				return ctx.ui.notify(lines.join("\n"), "info");
			}
			const cap = parseCap(capParts.join(""));
			if (cap === null)
				return ctx.ui.notify("Usage: /pet limit 5h <n> | /pet limit week <n>  (n like 10m, 50m)", "error");
			if (is5h) state.cap5h = cap;
			else if (isWeek) state.capWeek = cap;
			else return ctx.ui.notify("Usage: /pet limit 5h <n> | /pet limit week <n>", "error");
			saveState();
			invalidateUsageCache();
			runtime.lastRendered = "";
			render();
			return ctx.ui.notify(`Set ${is5h ? "5h" : "weekly"} cap to ${fmtTokens(cap)} tokens.`, "info");
		},
	},
	{
		cmd: "dialog",
		completions: Object.keys(DIALOG_PRESETS),
		usage: "/pet dialog above|below|left|right|aboveEditor|belowEditor",
		description: "Set dialog placement and position (persisted)",
		handler: async (ctx, value) => {
			const preset = parseDialogPreset(value);
			if (!preset) return ctx.ui.notify("Usage: /pet dialog above|below|left|right|aboveEditor|belowEditor", "error");
			setDialog(value);
			runtime.lastRendered = "";
			render();
			return ctx.ui.notify(`Dialog set to ${preset.placement} + ${preset.position}.`, "info");
		},
	},
	{
		cmd: "size",
		completions: ["small", "large"],
		usage: "/pet size small|large",
		description: "Set pet size",
		handler: async (ctx, value) => {
			const size = value.toLowerCase();
			if (size !== "small" && size !== "large") return ctx.ui.notify("Usage: /pet size small|large", "error");
			state.size = size;
			saveState();
			runtime.lastRendered = "";
			render();
			return ctx.ui.notify(`Pet size set to ${size}.`, "info");
		},
	},
	{
		cmd: "zoom",
		completions: Array.from({ length: Math.round((MAX_ZOOM - MIN_ZOOM) / 0.1) + 1 }, (_, i) =>
			(MIN_ZOOM + i * 0.1).toFixed(1),
		),
		usage: "/pet zoom <n>",
		description: "Set zoom 0.5–2.0 (step 0.1, persisted; preset × zoom)",
		handler: async (ctx, value) => {
			const zoom = parseZoom(value);
			if (!value || zoom === null) return ctx.ui.notify("Usage: /pet zoom <n> (0.5–2.0)", "error");
			const saved = setZoom(zoom).zoom;
			runtime.lastRendered = "";
			render();
			return ctx.ui.notify(`Pet zoom set to ${saved} (${state.size} × ${saved}).`, "info");
		},
	},
	{
		cmd: "hide",
		usage: "/pet hide | show",
		description: "Hide or show the status widget",
		handler: async (ctx, _value) => {
			state.visible = false;
			saveState();
			render();
			return ctx.ui.notify("Hidden. /pet show to bring it back.", "info");
		},
	},
	{
		cmd: "show",
		usage: "/pet hide | show",
		description: "Hide or show the status widget",
		handler: async (ctx, _value) => {
			state.visible = true;
			saveState();
			runtime.lastRendered = "";
			render();
			return ctx.ui.notify("Back! ♥", "info");
		},
	},
	{
		cmd: "awake",
		aliases: ["caffeinate"],
		completions: ["on", "status"],
		usage: "/pet awake | caffeinate [reason]",
		description: "Keep system awake",
		handler: async (ctx, value) => {
			const sub = value.toLowerCase();
			if (sub === "status") {
				const info = awakeInfo();
				return ctx.ui.notify(
					info.active
						? `Keeping system awake via ${info.method}${info.reason ? ` - "${info.reason}"` : ""}. /pet sleep to release.`
						: "Keep-awake is off.",
					"info",
				);
			}
			const reason = sub === "on" ? "" : value;
			const res = await startAwake(reason, (msg) => ctx.ui.notify(`Warning: ${msg}`, "error"));
			if (!res.supported) return ctx.ui.notify(`Keep-awake isn't supported on ${process.platform}.`, "error");
			if (!res.ok) return ctx.ui.notify("Couldn't start keep-awake (inhibitor failed to launch).", "error");
			runtime.lastRendered = "";
			setMood("guard", { message: reason ? `on watch: ${reason}` : "on watch - system stays awake" });
			return ctx.ui.notify(
				`Your laptop will stay awake${reason ? ` (${reason})` : ""} via ${res.method}. Run /pet sleep to allow sleep again.`,
				"info",
			);
		},
	},
	{
		cmd: "sleep",
		usage: "/pet sleep",
		description: "Allow system to sleep / put pet to sleep",
		handler: async (ctx, _value) => {
			if (isAwake()) {
				stopAwake();
				runtime.lastRendered = "";
				setMood("sleep", { message: "lock released - nap time" });
				return ctx.ui.notify("Keep-awake released - your laptop can sleep normally again.", "info");
			}
			runtime.lastRendered = "";
			setMood("sleep", { message: pick(MESSAGES.sleep) });
			return ctx.ui.notify(`Keep-awake wasn't on. ${displayName()} curls up for a nap.`, "info");
		},
	},
	{
		cmd: "stats",
		usage: "/pet stats",
		description: "View productivity stats",
		handler: async (ctx, _value) => {
			const evs = readEvents();
			const dayAgo = Date.now() - 86_400_000;
			// Single pass over the last 24h, counting each type once.
			const counts: Record<string, number> = {};
			for (const event of evs) if (event.t >= dayAgo) counts[event.type] = (counts[event.type] ?? 0) + 1;
			const n = (type: string) => counts[type] ?? 0;
			const id = isPetdexStyle() ? state.imagePetSlug || "Petdex" : state.asciiPetKey;
			const pers = getPetPersonality(id, state.nick);
			const met = new Date(state.firstMet).toISOString().slice(0, 10);
			const petLine = isPetdexStyle()
				? `${displayName()} (${state.imagePetSlug || "Petdex"})`
				: `${displayName()} the ${asciiMon().name}`;
			const lines = [
				`${petLine} - ${pers.tier} Companion`,
				`Personality: Chaos ${pers.chaos}% | Curiosity ${pers.curiosity}% | Snark ${pers.snark}%`,
				`style ${state.style} - met ${met} - ${state.sessions} sessions - energy ${Math.round(state.energy)}/100`,
				`last 24h: ${n("test-pass")} tests pass - ${n("test-fail")} fail - ${n("commit")} commits - ${n("pr")} PRs - ${n("edit")} edits`,
			];
			return ctx.ui.notify(lines.join("\n"), "info");
		},
	},
	{
		cmd: "status",
		usage: "/pet status",
		description: "Show current server and companion status",
		handler: async (ctx, _value) => {
			const status = getManagerStatus();
			const activePid = status.electronPid ? `PID ${status.electronPid}` : "Not running";
			const activePort = status.serverPort ? `Port ${status.serverPort}` : "Not listening";
			const id = isPetdexStyle() ? state.imagePetSlug || "Petdex" : state.asciiPetKey;
			const pers = getPetPersonality(id, state.nick);
			const awake = isAwake() ? " - awake" : "";
			const identity = isPetdexStyle()
				? `${displayName()} (${state.imagePetSlug || "Petdex"})`
				: `${displayName()} the ${asciiMon().name} (${asciiMon().type})`;
			const avail = getElectronAvailability();
			const runtime = avail.status === "ready" ? "ready" : `${avail.status}${avail.reason ? ` (${avail.reason})` : ""}`;
			const lines = [
				`${identity} - ${state.style} (${pers.tier}) - ${state.sessions} sessions - energy ${Math.round(state.energy)}% - mood ${state.mood}${awake}`,
				`Local Server: ${activePort}`,
				`Electron App: ${activePid}`,
				`Electron Runtime: ${runtime}`,
			];
			return ctx.ui.notify(lines.join("\n"), "info");
		},
	},
	{
		cmd: "ps",
		aliases: ["processes"],
		usage: "/pet ps | processes [query]",
		description: "List names and PIDs of active processes",
		handler: async (ctx, value) => {
			const status = getManagerStatus();
			const pokepetLines = [
				"Active Pokepet Processes:",
				`  - Name: neo-pokepet-pi Extension Server (PID: ${process.pid}, Port: ${status.serverPort || "Not listening"})`,
				`  - Name: neo-pokepet-pi Electron Companion (PID: ${status.electronPid ?? "Not running"})`,
				`  - Name: Keep-Awake (${awakeInfo().method || "None"}) (PID: ${awakePid() ?? "Not running"})`,
			];

			if (value) {
				const matched = getSystemProcesses(value);
				if (matched.length === 0) {
					return ctx.ui.notify(`No system processes found matching "${value}".`, "info");
				}
				const displayed = matched.slice(0, 30);
				const lines = [
					`System processes matching "${value}" (${matched.length} found):`,
					...displayed.map((p) => `  - PID: ${p.pid} | Name: ${p.name}`),
				];
				if (matched.length > 30) {
					lines.push(`  ... and ${matched.length - 30} more processes.`);
				}
				return ctx.ui.notify(lines.join("\n"), "info");
			}

			pokepetLines.push(
				"",
				"To search system-wide processes: /pet ps <query>",
				"To kill any process by PID:      /pet kill <pid>",
			);
			return ctx.ui.notify(pokepetLines.join("\n"), "info");
		},
	},
	{
		cmd: "kill",
		usage: "/pet kill [pid]",
		description: "Terminate Electron companion or a specific PID",
		handler: async (ctx, value) => {
			const status = getManagerStatus();
			if (value) {
				const pidToKill = isValidKillPid(value);
				if (pidToKill === null) {
					return ctx.ui.notify("Usage: /pet kill [pid]", "error");
				}
				if (status.electronPid && pidToKill === status.electronPid) {
					stopElectron();
					return ctx.ui.notify("Electron companion process terminated.", "info");
				}
				if (awakePid() !== null && pidToKill === awakePid()) {
					stopAwake();
					runtime.lastRendered = "";
					setMood("sleep", { message: "lock released - nap time" });
					return ctx.ui.notify("Keep-awake process terminated.", "info");
				}
				try {
					process.kill(pidToKill, 0); // re-verify alive immediately before acting
					process.kill(pidToKill, "SIGTERM");
					return ctx.ui.notify(`Successfully sent SIGTERM to process PID ${pidToKill}.`, "info");
				} catch (err) {
					return ctx.ui.notify(
						`Failed to kill process PID ${pidToKill}: ${err instanceof Error ? err.message : String(err)}`,
						"error",
					);
				}
			}
			stopElectron();
			return ctx.ui.notify("Electron companion process terminated.", "info");
		},
	},
];

export const PET_COMMAND_HELP: { cmd: string; usage: string; description: string }[] = PET_COMMANDS.map(
	({ cmd, usage, description }) => ({ cmd, usage, description }),
);
export const PET_COMMAND_DESCRIPTION = `pet: ${PET_COMMANDS.map((c) => c.usage.replace(/^\/pet /, "")).join(" | ")}`;

/**
 * `getArgumentCompletions` for `/pet` (wired in index.ts).
 *
 * Pi passes everything after `/pet ` as one string (e.g. `"style as"`),
 * and `applyCompletion` replaces that whole string with the item's
 * `value` — so second-level items must carry the full `"style ascii"`,
 * not just `"ascii"`. First level completes subcommands and aliases;
 * second level completes the first argument only (free-form rest
 * such as a cap value, nickname or kill PID gets no suggestions).
 */
export function getPetArgumentCompletions(argumentPrefix: string): AutocompleteItem[] | null {
	const parts = argumentPrefix.split(" ");
	const prefix = parts.at(-1) ?? "";
	const lower = prefix.toLowerCase();
	const matches = (value: string) => value.toLowerCase().startsWith(lower);
	const toItems = (values: string[], buildValue: (value: string) => string, description?: string) => {
		const filtered = values.filter(matches);
		if (filtered.length === 0) return null;
		return filtered.map((value) => ({
			value: buildValue(value),
			label: value,
			...(description ? { description } : {}),
		}));
	};
	if (parts.length === 1) {
		const entries = PET_COMMANDS.flatMap((def) => [
			{ name: def.cmd, def },
			...(def.aliases ?? []).map((name) => ({ name, def })),
		]);
		const filtered = entries.filter(({ name }) => matches(name));
		if (filtered.length === 0) return null;
		return filtered.map(({ name, def }) => ({ value: name, label: name, description: def.description }));
	}
	if (parts.length > 2) return null;
	const def = PET_COMMANDS.find((c) => c.cmd === parts[0] || c.aliases?.includes(parts[0] ?? ""));
	if (!def?.completions) return null;
	const values = typeof def.completions === "function" ? def.completions() : def.completions;
	return toItems(values, (value) => `${parts[0]} ${value}`);
}

async function defaultPetCommand(ctx: ExtensionContext, _value: string, _rest: string[]): Promise<void> {
	const tier = tierOf(state.sessions);
	const awake = isAwake() ? " - awake" : "";
	const identity = isPetdexStyle()
		? `${displayName()} (${state.imagePetSlug || "Petdex"})`
		: `${displayName()} the ${asciiMon().name} (${asciiMon().type})`;
	return ctx.ui.notify(
		`${identity} - ${state.style} - ${tier} - ${state.sessions} sessions - energy ${Math.round(state.energy)} - mood ${state.mood}${awake}`,
		"info",
	);
}

export async function handlePetCommand(args: string, ctx: ExtensionContext): Promise<void> {
	runtime.ctxRef = ctx;
	const [cmd = "", ...rest] = args.trim().split(/\s+/).filter(Boolean);
	const value = rest.join(" ").trim();
	try {
		const def = PET_COMMANDS.find((c) => c.cmd === cmd || c.aliases?.includes(cmd));
		if (def) return def.handler(ctx, value, rest);
		return defaultPetCommand(ctx, value, rest);
	} catch (err) {
		return ctx.ui.notify(err instanceof Error ? err.message : "Pet command failed.", "error");
	}
}
