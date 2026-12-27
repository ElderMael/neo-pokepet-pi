/**
 * All the words: mood lines, time-of-day flavor, file reactions, and the
 * intent system (what your Pokémon says when it detects tests/commits/PRs/etc.).
 *
 * Tweak any of these arrays to change what your Pokémon says — no other file
 * needs to change.
 */

import { c } from "./colors.ts";
import {
	clampEnergy,
	clampFeedAmount,
	ENERGY_BASE,
	MAX_MESSAGES_PER_BUCKET,
	type PetMessagePack,
	surgeCells,
} from "./config.ts";
import type { Mood } from "./mons.ts";

export const MESSAGES: Record<Mood, string[]> = {
	hatch: ["ready when you are~"],
	idle: ["just vibing", "*blinks*", "what shall we build?", "i'm here if you need me", "*stretches*"],
	talking: ["ooh, go on...", "*listening*", "i love a good plan", "mhm, mhm!", "tell me more~"],
	thinking: [
		"hmm... *ponders*",
		"*deep in thought*",
		"lemme think...",
		"🤔 cooking...",
		"*gears turning*",
		"reasoning it through~",
	],
	working: ["*scribbles notes*", "on it!", "crunching...", "*focus mode*", "tippy-tappy"],
	happy: ["yaaay! ✦", "we did it!", "*happy dance*", "clean run! ✦", "*sparkles*"],
	panic: ["uh oh...", "*nervous*", "we'll fix it!", "deep breaths...", "you got this!"],
	sleep: ["*snoozing* zzz", "wake me when it's go time", "*dreams of berries*"],
	running: ["on the move! ✦", "dash dash dash~", "zoomies engaged ✦", "keeping pace with you", "*rushing along*"],
	guard: [
		"on watch ☕",
		"keeping your system awake~",
		"*stands guard*",
		"no sleep 'til it's done",
		"i've got the night shift",
		"powering through for you",
	],
};

/**
 * Feeding fanfare: the food, the pet's bubble line and the `/pet feed`
 * notify are all derived from the amount fed and the resulting energy,
 * so every feed feels like an event — never the same plain line twice
 * in a row from the same tier (pools are picked at random).
 */
export interface FeedFood {
	emoji: string;
	name: string;
	/** Energy when fed by name alone (`/pet feed <food>`); an explicit number overrides it. */
	amount: number;
	/** A natural pairing, shown in the fanfare. */
	match: string;
	/** Food-specific bubble lines; fall back to the tier pool when absent. */
	lines?: string[];
}

export const FEED_FOODS: readonly FeedFood[] = [
	{ emoji: "🍇", name: "berry", amount: 15, match: "a yogurt parfait" },
	{ emoji: "🍓", name: "Oran Berry", amount: 20, match: "a sunny picnic" },
	{ emoji: "🍎", name: "Sitrus Berry", amount: 20, match: "lemonade" },
	{ emoji: "🍒", name: "Pecha Berry", amount: 15, match: "a sweet snack break" },
	{ emoji: "🍊", name: "Lum Berry", amount: 20, match: "a citrus soda" },
	{ emoji: "🥜", name: "protein snack", amount: 25, match: "a protein shake" },
	{ emoji: "🍪", name: "cookie", amount: 15, match: "a glass of milk" },
	{ emoji: "🍰", name: "cake slice", amount: 25, match: "a birthday candle" },
	{ emoji: "🧁", name: "cupcake", amount: 20, match: "sprinkles" },
	{ emoji: "🍩", name: "donut", amount: 20, match: "coffee" },
	{ emoji: "🍬", name: "candy", amount: 10, match: "a treasure chest" },
	{ emoji: "🍫", name: "chocolate bar", amount: 25, match: "a cozy blanket" },
	{
		emoji: "🌮",
		name: "taco",
		amount: 30,
		match: "salsa & guacamole",
		lines: ["🌮 *taco mode: ON* ✨", "🌮 *crunch crunch* — thanks!"],
	},
	{
		emoji: "🍕",
		name: "pizza slice",
		amount: 40,
		match: "extra cheese",
		lines: ["🍕 *cheese pull!* ✨", "🍕 *nom nom* — a whole slice!"],
	},
	{
		emoji: "🍔",
		name: "burger",
		amount: 35,
		match: "fries on the side",
		lines: ["🍔 *big chomp* — thank you! ✨", "🍔 *nom nom* — the bun held up!"],
	},
	{
		emoji: "🍣",
		name: "sushi",
		amount: 25,
		match: "wasabi & ginger",
		lines: ["🍣 *delicate nom* ✨", "🍣 *chomp* — fresh and happy!"],
	},
	{
		emoji: "🍜",
		name: "ramen",
		amount: 45,
		match: "a soft egg",
		lines: ["🍜 *slurp slurp* ✨", "🍜 *steamy nom* — broth's perfect!"],
	},
	{
		emoji: "🍝",
		name: "pasta",
		amount: 35,
		match: "parmesan",
		lines: ["🍝 *twirl nom* ✨", "🍝 *nom nom* — saucy and splendid!"],
	},
	{
		emoji: "🍟",
		name: "fries",
		amount: 20,
		match: "ketchup",
		lines: ["🍟 *crunch crunch* ✨", "🍟 *nom nom* — salty and golden!"],
	},
	{
		emoji: "🍦",
		name: "ice cream",
		amount: 20,
		match: "sprinkles",
		lines: ["🍦 *lick lick* — so cold, so good! ✨", "🍦 *nom nom* — worth the brain freeze!"],
	},
	{
		emoji: "🌭",
		name: "hot dog",
		amount: 25,
		match: "mustard",
		lines: ["🌭 *nom nom* — all the way! ✨", "🌭 *chomp* — relish included!"],
	},
	{
		emoji: "🥪",
		name: "sandwich",
		amount: 25,
		match: "crispy chips",
		lines: ["🥪 *nom nom* — sandwich squad! ✨", "🥪 *chomp* — crust stayed crunchy!"],
	},
	{
		emoji: "🥗",
		name: "salad",
		amount: 15,
		match: "lemon dressing",
		lines: ["🥗 *crunch* — salad days! ✨", "🥗 *nom nom* — greens, but make it fun!"],
	},
	{
		emoji: "🥟",
		name: "dumplings",
		amount: 30,
		match: "soy sauce",
		lines: ["🥟 *nom nom nom* — dumpling parade! ✨", "🥟 *steamy chomp* — one more?"],
	},
	{
		emoji: "🌯",
		name: "burrito",
		amount: 40,
		match: "salsa",
		lines: ["🌯 *nom nom nom* — burrito-sized! ✨", "🌯 *big chomp* — wrapped with love!"],
	},
	{
		emoji: "🍿",
		name: "popcorn",
		amount: 15,
		match: "butter",
		lines: ["🍿 *pop pop* — movie snack! ✨", "🍿 *crunch* — buttery and brilliant!"],
	},
	{
		emoji: "🥞",
		name: "pancakes",
		amount: 25,
		match: "maple syrup",
		lines: ["🥞 *nom nom* — pancake stack! ✨", "🥞 *syrupy chomp* — breakfast champion!"],
	},
	{
		emoji: "🍅",
		name: "Maximum Tomato",
		amount: 100,
		match: "Kirby's legendary snack",
		lines: ["🍅 *MAXIMUM TOMATO* — full power! ✨✨✨", "🍅 *NOM NOM NOM* — Kirby would approve! ✨✨✨"],
	},
];

export type FeedTier = "none" | "nibble" | "snack" | "feast" | "banquet" | "legendary" | "surge";

/** Tier by amount clamped to `ENERGY_MAX`: 0 none, 1–9 nibble, 10–29 snack,
 * 30–59 feast, 60–99 banquet, 100 legendary, >100 surge. */
export function feedTier(amount: number): FeedTier {
	const clamped = Number.isFinite(amount) ? clampEnergy(amount) : 30;
	if (clamped <= 0) return "none";
	if (clamped < 10) return "nibble";
	if (clamped < 30) return "snack";
	if (clamped < 60) return "feast";
	if (clamped < 100) return "banquet";
	if (clamped === 100) return "legendary";
	return "surge";
}

const FEED_LINES: Record<FeedTier, string[]> = {
	none: [
		"{emoji} *sniffs the air* …more, please!",
		"{emoji} *looks up, hopeful* …okay…",
		"{emoji} *tummy still rumbles*",
	],
	nibble: [
		"{emoji} *tiny nom* — thanks! ✨",
		"{emoji} mmm… {food} crumbs! *happy wiggle*",
		"{emoji} *crunch crunch* — save me the rest?",
	],
	snack: [
		"{emoji} *nom nom* — thank you! ✨",
		"{emoji} *happy chomp* — {food} time!",
		"{emoji} *munch munch* — yummiest {food} ever! 💛",
	],
	feast: [
		"{emoji} *nom nom nom* — feast! ✨",
		"{emoji} *crunch crunch* — thank you!!",
		"{emoji} *nom nom nom* — {food} feast mode: ON! ✨",
	],
	banquet: [
		"{emoji} *nom nom nom nom* — a proper feast! ✨",
		"{emoji} *glorious munching* — thank you!! ✨",
		"{emoji} *devours the {food}* — seconds, please!",
	],
	legendary: [
		"{emoji} *NOM NOM NOM* — a legendary feast! ✨✨✨",
		"{emoji} *nom nom nom nom nom* — the {food} is gone! ✨✨✨",
		"{emoji} *royal feast* — {food} at full power! ✨✨✨",
	],
	surge: [
		"{emoji} *SURGE!* — past full power! ⚡⚡✨✨✨",
		"{emoji} *NOM NOM NOM* — overcharged! ⚡⚡✨✨✨",
		"{emoji} *golden surge* — {food} pushed it past 100! ⚡⚡✨✨✨",
	],
};

/**
 * Parse a `/pet feed` food word: case/separator-insensitive, and
 * trailing `s` tolerated (`berries`, `Oran-Berry`, `DONUT`).
 * Returns the canonical `FEED_FOODS` entry, or `null` for numbers
 * and unknown words — so callers can error without feeding.
 */
export function parseFeedFood(value: string): FeedFood | null {
	const key = value
		.trim()
		.toLowerCase()
		.replace(/[\s_-]+/g, "")
		.replace(/s$/, "");
	if (!key || /^\d+(\.\d+)?$/.test(key)) return null;
	const aliases: Record<string, FeedFood> = {};
	for (const food of FEED_FOODS) {
		const canonical = food.name
			.toLowerCase()
			.replace(/[\s_-]+/g, "")
			.replace(/s$/, "");
		aliases[canonical] = food;
		const base = canonical
			.replace(/berry$/, "")
			.replace(/slice$/, "")
			.replace(/bar$/, "");
		if (base && base !== canonical) aliases[base] = food;
	}
	aliases["snack"] = FEED_FOODS[5]!;
	aliases["cake"] = FEED_FOODS[7]!;
	aliases["chocolate"] = FEED_FOODS[11]!;
	aliases["doughnut"] = FEED_FOODS[9]!;
	aliases["tomato"] = FEED_FOODS[FEED_FOODS.length - 1]!;
	aliases["maxtomato"] = FEED_FOODS[FEED_FOODS.length - 1]!;
	return aliases[key] ?? null;
}

/** Completions for the first `/pet feed` argument: one alias per food. */
export const FEED_FOOD_COMPLETIONS: string[] = [
	"berry",
	"oran",
	"sitrus",
	"pecha",
	"lum",
	"snack",
	"cookie",
	"cake",
	"cupcake",
	"donut",
	"candy",
	"chocolate",
	"taco",
	"pizza",
	"burger",
	"sushi",
	"ramen",
	"pasta",
	"fries",
	"icecream",
	"hotdog",
	"sandwich",
	"salad",
	"dumplings",
	"burrito",
	"popcorn",
	"pancakes",
	"maximumtomato",
];

/** Random food, falling back to the first entry on an empty pool. */
export function pickFeedFood(): FeedFood {
	return FEED_FOODS[Math.floor(Math.random() * FEED_FOODS.length)] ?? FEED_FOODS[0]!;
}

/** Pet bubble line for a feed: food-specific lines win, else tier pool;
 * surge energy (>100) uses the surge pool and `FULL POWER++!`. */
export function feedPetLine(amount: number, energy: number, food: FeedFood = pickFeedFood()): string {
	const surged = clampEnergy(energy) > ENERGY_BASE;
	const pool = food.lines?.length ? food.lines : FEED_LINES[surged ? "surge" : feedTier(amount)];
	const template = pool[Math.floor(Math.random() * pool.length)] ?? pool[0]!;
	const line = template.replaceAll("{emoji}", food.emoji).replaceAll("{food}", food.name);
	if (surged) return `${line} ⚡⚡ FULL POWER++!`;
	return clampEnergy(energy) >= ENERGY_BASE ? `${line} ⚡ FULL POWER!` : line;
}

/** Energy face: 🥺 starving … 🔥 maxed out (surge keeps 🔥). */
export function feedEnergyEmoji(energy: number): string {
	const clamped = clampEnergy(energy);
	if (clamped < 20) return "🥺";
	if (clamped < 50) return "🙂";
	if (clamped < 80) return "😋";
	if (clamped < 100) return "🤩";
	return "🔥";
}

/** 10-cell energy bar: ▰ filled, ▱ empty; surge past 100 adds
 *  golden (256:220) ▰ cells, one per 10 surge energy. */
export function feedEnergyBar(energy: number): string {
	const filled = Math.round(Math.min(clampEnergy(energy), ENERGY_BASE) / 10);
	const surge = surgeCells(energy, 10);
	return "▰".repeat(filled) + "▱".repeat(10 - filled) + (surge ? c(220, "▰".repeat(surge)) : "");
}

export interface FeedResultLike {
	amount: number;
	before: number;
	energy: number;
}

/**
 * One-line `/pet feed` fanfare: food, amount, energy and pairing.
 * The pet's bubble (from `feedPetResult`) already shows its line,
 * so the notify doesn't repeat it.
 */
export function feedNotify(name: string, result: FeedResultLike, food?: FeedFood): string {
	const amount = clampFeedAmount(result.amount);
	const before = Math.round(clampEnergy(result.before));
	const energy = Math.round(clampEnergy(result.energy));
	const display = name.trim() || "Your pet";
	const picked = food ?? pickFeedFood();
	return `${picked.emoji} ${display} devoured ${/^[aeiou]/i.test(picked.name) ? "an" : "a"} ${picked.name}! (+${amount} energy) · ${feedEnergyEmoji(energy)} ${before} → ${energy} ${feedEnergyBar(energy)} · ${picked.match}`;
}

/** Maximum Tomato, keyed by name and emoji — never by `FEED_FOODS` index. */
export function isMaximumTomato(food: FeedFood): boolean {
	return food.name === "Maximum Tomato" && food.emoji === "\uD83C\uDF45";
}

/** Exactly two Maximum Tomatoes — the only pair that shouts. */
export function isMaximumTomatoPair(foods: readonly FeedFood[]): boolean {
	return foods.length === 2 && foods.every(isMaximumTomato);
}

/**
 * Bubble line for a two-feed combo. Exactly two Maximum Tomatoes
 * shout `MAXIMUM TOMATO MAXIMUM (Kirby)`; any other pair uses the
 * generic double-snack template listing both foods' emojis
 * and names.
 */
export function feedComboLine(foods: readonly FeedFood[], energy?: number): string {
	const emojis = foods.map((food) => food.emoji).join("");
	const flourish = (line: string): string =>
		energy !== undefined && clampEnergy(energy) > ENERGY_BASE
			? `${line} \u26A1\u26A1 FULL POWER++!`
			: energy !== undefined && clampEnergy(energy) >= ENERGY_BASE
				? `${line} \u26A1 FULL POWER!`
				: line;
	if (isMaximumTomatoPair(foods)) return flourish(`${emojis} MAXIMUM TOMATO MAXIMUM (Kirby) \u2728\u2728\u2728`);
	const names = foods.map((food) => food.name).join(" + ");
	return flourish(`${emojis} double snack! ${names}`);
}

/**
 * One-line combo notify: both foods, combined energy from
 * `result.amount` (the sum of both feeds' applied amounts, which
 * may differ from the foods' nominal amounts for explicit
 * `/pet feed <n>` calls), and the before \u2192 after energy bar.
 * Exactly two Maximum Tomatoes read `MAXIMUM TOMATO MAXIMUM
 * (Kirby)`.
 */
export function feedComboNotify(name: string, result: FeedResultLike, foods: readonly FeedFood[]): string {
	const amount = Math.round(result.amount);
	const before = Math.round(clampEnergy(result.before));
	const energy = Math.round(clampEnergy(result.energy));
	const display = name.trim() || "Your pet";
	const emojis = foods.map((food) => food.emoji).join("");
	if (isMaximumTomatoPair(foods)) {
		return `${emojis} ${display} devoured MAXIMUM TOMATO MAXIMUM (Kirby)! (+${amount} energy) \u00B7 ${feedEnergyEmoji(energy)} ${before} \u2192 ${energy} ${feedEnergyBar(energy)} \u00B7 Kirby's legendary snack`;
	}
	const names = foods.map((food) => food.name).join(" + ");
	return `${emojis} ${display} devoured ${names}! (+${amount} energy) \u00B7 ${feedEnergyEmoji(energy)} ${before} \u2192 ${energy} ${feedEnergyBar(energy)}`;
}

/** Non-empty pack lines win; empty arrays fall through to generic. */
const nonEmpty = (lines: string[] | undefined): lines is string[] => !!lines && lines.length > 0;

/** Mood lines for a pack, falling back per mood to the generic table. */
export function moodLines(mood: Mood, pack?: PetMessagePack): string[] {
	const lines = pack?.mood && Object.hasOwn(pack.mood, mood) ? pack.mood[mood] : undefined;
	return nonEmpty(lines) ? [...lines] : MESSAGES[mood];
}

export type WorkingPhase =
	| "agent"
	| "thinking"
	| "working"
	| "search"
	| "tool"
	| "file"
	| "subagent"
	| "mcp"
	| "review";

const WORKING_BASE: Record<WorkingPhase, string[]> = {
	agent: [
		"booting the tiny brain",
		"checking the map before we move",
		"settling into the problem space",
		"gathering the threads",
	],
	thinking: [
		"testing the hypothesis",
		"holding the shape of the argument",
		"reading the code like a long proof",
		"looking for the invariant",
	],
	working: ["moving pieces into place", "tightening the screws", "closing the loop", "shaping the next pass"],
	search: [
		"following the breadcrumbs",
		"cross-checking the evidence",
		"walking the repo trail",
		"listening for the bug's footprint",
	],
	tool: [
		"consulting the tools",
		"letting the machine answer back",
		"asking the outside world a careful question",
		"running the experiment",
	],
	file: [
		"editing with a careful hand",
		"writing the next sentence of the codebase",
		"nudging the file toward the truth",
		"rewiring the local story",
	],
	subagent: [
		"splitting into parallel thoughts",
		"sending a scout down another branch",
		"delegating to a smaller brain",
		"forking the reasoning stream",
	],
	mcp: [
		"consulting the wider ecosystem",
		"asking the network for receipts",
		"cross-checking against remote facts",
		"talking to the world beyond the repo",
	],
	review: [
		"reading with a reviewer’s eye",
		"checking for edge cases and missing seams",
		"pulling the logic apart before it pulls us apart",
		"looking for the hidden regression",
	],
};

const WORKING_VOICES: Record<string, string[]> = {
	pikachu: [
		"zapping the rough edges clean",
		"charging straight at the edge case",
		"debugging at lightning speed",
		"poking the circuit until it sings",
	],
	charmander: [
		"warming up the code path",
		"fanning the ember into a feature",
		"keeping the flame of the plan alive",
		"making the hot path behave",
	],
	squirtle: [
		"cooling the hot path",
		"flowing through the stack without panic",
		"keeping the shape of the system calm",
		"washing the dust off the logic",
	],
	bulbasaur: [
		"growing the idea leaf by leaf",
		"rooting through the structure",
		"letting the fix take root",
		"tending the code garden",
	],
	eevee: [
		"choosing the best evolution for the idea",
		"holding a few possible futures in mind",
		"adapting to the shape of the repo",
		"keeping the options open until the last mile",
	],
	jigglypuff: [
		"turning the bug report into a lullaby",
		"humming the rough patch into harmony",
		"softening the rough edges with a tune",
		"keeping the rhythm while the code settles",
	],
	psyduck: [
		"staring at the bug until it confesses",
		"wandering through the fog but still finding the clue",
		"accidentally brilliant, probably on purpose",
		"holding its head and solving the mystery anyway",
	],
};

const workingPoolCache = new Map<string, string[]>();
const WORKING_POOL_CACHE_MAX = 128;
function workingPool(monKey: string, phase: WorkingPhase, pack?: PetMessagePack): string[] {
	// Memoised by slug + phase + bounded pack voices; empty falls through.
	// Bounded cache: evict the oldest entry at the cap.
	const bounded = nonEmpty(pack?.workingVoices) ? pack.workingVoices.slice(0, MAX_MESSAGES_PER_BUCKET) : undefined;
	const key = JSON.stringify([monKey, phase, bounded ?? null]);
	const cached = workingPoolCache.get(key);
	if (cached) return cached;
	const pool = [
		...(WORKING_BASE[phase] ?? WORKING_BASE.working),
		...(bounded ?? (Object.hasOwn(WORKING_VOICES, monKey) ? WORKING_VOICES[monKey] : WORKING_VOICES.pikachu)),
	];
	if (workingPoolCache.size >= WORKING_POOL_CACHE_MAX) workingPoolCache.delete(workingPoolCache.keys().next().value!);
	workingPoolCache.set(key, pool);
	return pool;
}

export function workingMessage(monKey: string, phase: WorkingPhase, detail?: string, pack?: PetMessagePack): string {
	const pool = workingPool(monKey, phase, pack);
	const pickIndex = Math.floor(Math.random() * pool.length);
	const line = pool[pickIndex] ?? WORKING_BASE.working[0]!;
	return detail ? `${line} · ${detail}` : line;
}

export const TIME_LINES: Record<string, string[]> = {
	morning: ["morning! coffee first?", "fresh start ✦", "sunrise coding hits different"],
	afternoon: ["afternoon grind~", "post-lunch focus", "halfway there!"],
	evening: ["golden hour shipping", "evening flow ✦", "winding up or down?"],
	latenight: ["the world's asleep... except us", "late-night legend", "one more commit, then bed?"],
	weekend: ["coding on a weekend? dedication ✦", "weekend warrior!"],
};

/** Time-bucket lines for a pack, falling back to the generic table. */
export function timeLines(bucket: string, pack?: PetMessagePack): string[] {
	const lines = pack?.time && Object.hasOwn(pack.time, bucket) ? pack.time[bucket] : undefined;
	return nonEmpty(lines) ? [...lines] : (TIME_LINES[bucket] ?? []);
}

export const FILE_REACT: Record<string, string[]> = {
	test: ["writing tests? *proud*", "coverage ++ ✦"],
	docs: ["documenting! future-you thanks you", "words words words ✎"],
	styles: ["making it pretty ✦", "pixel-perfect vibes"],
	config: ["tweaking the knobs...", "config wizardry"],
	code: ["shipping logic ✎", "*watches you type*"],
};

export type Intent =
	| "test"
	| "commit"
	| "push"
	| "pull"
	| "merge"
	| "rebase"
	| "stash"
	| "checkout"
	| "build"
	| "lint"
	| "install"
	| "server"
	| "docker"
	| "network"
	| "search"
	| "pr"
	| "prmerge"
	| "review"
	| "dangerous";

/** Intents worth a celebration on success. */
export const CELEBRATORY: ReadonlySet<Intent> = new Set<Intent>([
	"test",
	"commit",
	"push",
	"pull",
	"merge",
	"rebase",
	"build",
	"lint",
	"install",
	"server",
	"pr",
	"prmerge",
	"review",
]);

export const INTENT_RUN: Record<Intent, string> = {
	test: "running tests...",
	commit: "saving a checkpoint...",
	push: "shipping it...",
	pull: "fetching upstream...",
	merge: "merging branches...",
	rebase: "rewriting history...",
	stash: "tucking changes away...",
	checkout: "switching branches...",
	build: "building...",
	lint: "tidying up...",
	install: "fetching packages...",
	server: "starting the server...",
	docker: "wrangling containers...",
	network: "poking the network...",
	search: "*sniffs around*",
	pr: "opening a PR...",
	prmerge: "merging the PR...",
	review: "reviewing... *adjusts visor*",
	dangerous: "ooh... careful",
};

export const INTENT_OK: Record<Intent, string[]> = {
	test: ["ALL GREEN! ✦", "tests pass! *happy dance*"],
	commit: ["checkpoint saved! *relief*", "committed! ✦"],
	push: ["go forth, little commits!", "pushed it! ✦"],
	pull: ["fresh code, who dis", "synced up! ✦"],
	merge: ["branches united! ✦", "merged clean!"],
	rebase: ["history, rewritten ✦", "linear and lovely"],
	stash: ["safely stashed", "tucked away ✦"],
	checkout: ["new branch, new vibes", "switched! ✦"],
	build: ["clean build! *sparkles*", "it compiles! ✦"],
	lint: ["squeaky clean!", "all tidy ✦"],
	install: ["packages in! *nom*", "deps ready!"],
	server: ["server's up! ✦", "we're live (locally)"],
	docker: ["containers go brrr", "whale yes! ✦"],
	network: ["pong! ✦", "network's friendly today"],
	search: ["found it!", "*aha*"],
	pr: ["PR opened! ship it 🚀", "pull request away! ✦"],
	prmerge: ["PR merged! evolution complete ✦", "merged! 🎉"],
	review: ["looks good to me! ✦", "approved! *nods*"],
	dangerous: ["...we survived", "*exhales* okay, okay"],
};

export const INTENT_FAIL: Record<Intent, string[]> = {
	test: ["tests tripped... you got this!", "red, but we'll fix it"],
	commit: ["commit hiccup...", "let's try that again"],
	push: ["push bounced back...", "remote said no... for now"],
	pull: ["pull had conflicts...", "upstream's feisty"],
	merge: ["merge conflict! *rolls up sleeves*", "tangled branches..."],
	rebase: ["rebase snagged...", "conflicts ahead"],
	stash: ["stash hiccup...", "couldn't tuck that"],
	checkout: ["checkout blocked...", "stash first, maybe?"],
	build: ["build broke... *deep breath*", "compiler's grumpy"],
	lint: ["lint found some lint", "a few nits to pick"],
	install: ["install snagged...", "dependency drama"],
	server: ["server faceplanted...", "port already taken?"],
	docker: ["container capsized...", "whale, that failed"],
	network: ["network ghosted us...", "timeout :("],
	search: ["nothing here...", "*shrugs*"],
	pr: ["PR didn't open...", "push the branch first?"],
	prmerge: ["merge blocked...", "checks still red?"],
	review: ["found some notes...", "needs another pass"],
	dangerous: ["that was spicy...", "*hides* not that one"],
};

/** Intent `run` line for a pack, falling back to the generic table. */
export function intentRun(intent: Intent, pack?: PetMessagePack): string {
	const bucket = pack?.intent && Object.hasOwn(pack.intent, intent) ? pack.intent[intent] : undefined;
	const lines = bucket && Object.hasOwn(bucket, "run") ? bucket.run : undefined;
	return nonEmpty(lines) ? lines[0]! : INTENT_RUN[intent];
}

/** Intent `ok` lines for a pack, falling back to the generic table. */
export function intentOk(intent: Intent, pack?: PetMessagePack): string[] {
	const bucket = pack?.intent && Object.hasOwn(pack.intent, intent) ? pack.intent[intent] : undefined;
	const lines = bucket && Object.hasOwn(bucket, "ok") ? bucket.ok : undefined;
	return nonEmpty(lines) ? [...lines] : INTENT_OK[intent];
}

/** Intent `fail` lines for a pack, falling back to the generic table. */
export function intentFail(intent: Intent, pack?: PetMessagePack): string[] {
	const bucket = pack?.intent && Object.hasOwn(pack.intent, intent) ? pack.intent[intent] : undefined;
	const lines = bucket && Object.hasOwn(bucket, "fail") ? bucket.fail : undefined;
	return nonEmpty(lines) ? [...lines] : INTENT_FAIL[intent];
}

/** Categorize an edited file path for a flavored reaction. */
export function fileCategory(path: string): keyof typeof FILE_REACT {
	const p = path.toLowerCase().replace(/\\/g, "/");
	if (/\.(test|spec)\.[a-z]+$|_test\.[a-z]+$|\/tests?\//.test(p)) return "test";
	if (/\.(md|mdx|txt|rst|adoc)$/.test(p)) return "docs";
	if (/\.(css|scss|sass|less|styl)$/.test(p)) return "styles";
	if (/\.(json|ya?ml|toml|ini|env|lock)$|\.config\.[a-z]+$/.test(p)) return "config";
	return "code";
}

/** Cheap `includes()` pre-check: a superset of the regex it guards. */
function hasAny(x: string, needles: readonly string[]): boolean {
	return needles.some((n) => x.includes(n));
}

/** Bounded result cache: re-lowering/re-scanning a repeated command is free. */
const intentCache = new Map<string, Intent | undefined>();
const INTENT_CACHE_MAX = 128;

/** Detect a high-level intent from a lower-cased bash command string. */
function detectIntentLower(x: string): Intent | undefined {
	if (
		hasAny(x, ["rm", "sudo", "drop", "mkfs", "/dev/sd", "()"]) &&
		/\brm\s+-rf|sudo\b|drop\s+table|:\(\)\s*\{|\bmkfs\b|>\s*\/dev\/sd/.test(x)
	)
		return "dangerous";
	if (x.includes("gh") && x.includes("pr")) {
		if (/gh\s+pr\s+merge/.test(x)) return "prmerge";
		if (/gh\s+pr\s+create/.test(x)) return "pr";
		if (/gh\s+pr\s+(review|diff|view|checks|checkout)/.test(x)) return "review";
	}
	if (x.includes("git") && /git\s+request-pull/.test(x)) return "review";
	if (
		(hasAny(x, ["vitest", "jest", "pytest", "go test", "cargo test", "rspec", "phpunit"]) ||
			(hasAny(x, ["npm", "yarn", "pnpm", "bun"]) && x.includes("test"))) &&
		/\b(vitest|jest|pytest|go test|cargo test|rspec|phpunit)\b|(npm|yarn|pnpm|bun)\s+(run\s+)?test/.test(x)
	)
		return "test";
	// First-token dispatch: an anchored match reads at most three tokens,
	// so common `git` / package-manager commands never scan the whole string.
	const compound = /&&|\||;/.test(x);
	const head = /^\s*(\S+)(?:\s+(\S+))?(?:\s+(\S+))?/.exec(x);
	const first = head?.[1];
	const second = head?.[2];
	const third = head?.[3];
	if (!compound && first === "git" && second) {
		switch (second) {
			case "commit":
				return "commit";
			case "push":
				return "push";
			case "pull":
			case "fetch":
				return "pull";
			case "merge":
				return "merge";
			case "rebase":
				return "rebase";
			case "stash":
				return "stash";
			case "checkout":
			case "switch":
				return "checkout";
			case "request-pull":
				return "review";
		}
	}
	if (!compound && (first === "npm" || first === "yarn" || first === "pnpm" || first === "bun") && second) {
		const sub = second === "run" ? third : second;
		if (sub === "test") return "test";
		if (sub === "build") return "build";
		if (sub === "lint" || sub === "format") return "lint";
		if (sub === "dev" || sub === "start" || sub === "serve") return "server";
		if (sub === "install" || sub === "add" || sub === "i") return "install";
	}
	if (hasAny(x, ["npm", "yarn", "pnpm", "bun"]) && /\btest\b/.test(x)) return "test";
	// Fallback scan for commands that do not start with the matched tool:
	// each regex only runs when a cheap `includes()` pre-check passes.
	if (x.includes("git") && x.includes("commit") && /git\s+commit/.test(x)) return "commit";
	if (x.includes("git") && x.includes("push") && /git\s+push/.test(x)) return "push";
	if (x.includes("git") && (x.includes("pull") || x.includes("fetch")) && /git\s+pull|git\s+fetch/.test(x))
		return "pull";
	if (x.includes("git") && x.includes("merge") && /git\s+merge/.test(x)) return "merge";
	if (x.includes("git") && x.includes("rebase") && /git\s+rebase/.test(x)) return "rebase";
	if (x.includes("git") && x.includes("stash") && /git\s+stash/.test(x)) return "stash";
	if (x.includes("git") && (x.includes("checkout") || x.includes("switch")) && /git\s+(checkout|switch)/.test(x))
		return "checkout";
	if (
		hasAny(x, ["docker", "docker-compose", "kubectl", "helm", "podman"]) &&
		/\b(docker|docker-compose|kubectl|helm|podman)\b/.test(x)
	)
		return "docker";
	if (
		((hasAny(x, ["npm", "yarn", "pnpm", "bun"]) && hasAny(x, ["dev", "start", "serve"])) ||
			hasAny(x, ["next", "vite", "nodemon", "uvicorn", "flask", "rails"])) &&
		/(npm|yarn|pnpm|bun)\s+(run\s+)?(dev|start|serve)|next\s+dev|vite\b|nodemon|uvicorn|flask run|rails s/.test(x)
	)
		return "server";
	if (
		(hasAny(x, ["tsc", "webpack", "rollup", "esbuild", "make"]) ||
			(hasAny(x, ["npm", "yarn", "pnpm", "bun"]) && x.includes("build"))) &&
		/\b(tsc|webpack|rollup|esbuild|make)\b|(npm|yarn|pnpm|bun)\s+(run\s+)?build/.test(x)
	)
		return "build";
	if (
		(hasAny(x, ["biome", "eslint", "prettier", "ruff", "black", "gofmt", "clippy"]) ||
			(hasAny(x, ["npm", "yarn", "pnpm", "bun"]) && hasAny(x, ["lint", "format"]))) &&
		/\b(biome|eslint|prettier|ruff|black|gofmt|clippy)\b|(npm|yarn|pnpm|bun)\s+(run\s+)?(lint|format)/.test(x)
	)
		return "lint";
	if (
		((hasAny(x, ["npm", "yarn", "pnpm", "bun"]) &&
			(hasAny(x, ["install", "add"]) || x.includes(" i ") || x.endsWith(" i"))) ||
			hasAny(x, ["pip", "cargo", "go"])) &&
		/(npm|yarn|pnpm|bun)\s+(install|add|i)\b|pip\s+install|cargo\s+add|go\s+get/.test(x)
	)
		return "install";
	if (hasAny(x, ["curl", "wget", "http", "ping", "nc"]) && /\b(curl|wget|http|ping|nc)\b/.test(x)) return "network";
	if (
		hasAny(x, ["grep", "rg", "ag", "find", "fd", "ls", "cat", "less", "tail", "head"]) &&
		/\b(grep|rg|ag|find|fd|ls|cat|less|tail|head)\b/.test(x)
	)
		return "search";
	return undefined;
}

/** Detect a high-level intent from a bash command string. */
export function detectIntent(cmd: string): Intent | undefined {
	const key = cmd.toLowerCase();
	if (intentCache.has(key)) return intentCache.get(key);
	if (intentCache.size >= INTENT_CACHE_MAX) intentCache.delete(intentCache.keys().next().value!);
	const intent = detectIntentLower(key);
	intentCache.set(key, intent);
	return intent;
}

/** Known MCP server name prefixes (pi exposes MCP tools as `<server>_<tool>`). */
const MCP_PREFIXES = [
	"firecrawl",
	"linear",
	"context7",
	"github",
	"gitlab",
	"playwright",
	"puppeteer",
	"notion",
	"slack",
	"obsidian",
	"sentry",
	"stripe",
	"supabase",
	"figma",
	"atlassian",
	"postgres",
	"sqlite",
	"filesystem",
	"memory",
	"fetch",
	"brave",
	"exa",
];

/** Detect whether a tool call is going through an MCP server / gateway. */
export function isMcpTool(tool: string): boolean {
	if (!tool) return false;
	if (tool === "mcp") return true; // the generic MCP gateway tool
	if (/(^|[_-])mcp([_-]|$)/i.test(tool)) return true;
	const lead = tool.toLowerCase().split(/[_-]/)[0] ?? "";
	return MCP_PREFIXES.includes(lead);
}

/** Lines for when the pet reaches out through an MCP tool. */
export const MCP_LINES = [
	"chatting with a tool-spirit... ✦",
	"MCP magic incoming~",
	"*pings an external power*",
	"reaching beyond the editor~",
	"summoning a tool spirit",
];

/** Lines for when a subagent / autonomous helper is dispatched. */
export const SUBAGENT_LINES = [
	"go, partner! (subagent on it)",
	"sending in backup! ✦",
	"*deploys a teammate*",
	"divide and conquer!",
];

/** Bucket the current time for time-aware idle lines. */
export function timeBucket(): keyof typeof TIME_LINES {
	const d = new Date();
	if (d.getDay() === 0 || d.getDay() === 6) return "weekend";
	const h = d.getHours();
	if (h >= 22 || h < 5) return "latenight";
	if (h < 12) return "morning";
	if (h < 17) return "afternoon";
	return "evening";
}
