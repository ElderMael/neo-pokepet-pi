/**
 * neo-pokepet-pi - a reactive pet companion for the pi coding agent.
 *
 * Wiring only: pi.on()/registerCommand() dispatch to pet-controller.ts,
 * commands.ts and render.ts. Behaviour lives in those modules.
 */

import { basename } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { stopAwake } from "./awake.ts";
import { getPetArgumentCompletions, handlePetCommand, PET_COMMAND_DESCRIPTION } from "./commands.ts";
import {
	CELEBRATORY,
	detectIntent,
	FILE_REACT,
	fileCategory,
	isMcpTool,
	MCP_LINES,
	MESSAGES,
	SUBAGENT_LINES,
} from "./content.ts";
import { setElectronHooks, startElectronManager, stopElectronManager } from "./electron-manager.ts";
import { pollLimits, resetLimits, startLimitsPolling, stopLimitsPolling } from "./limits.ts";
import { MON } from "./mons.ts";
import {
	addEnergy,
	clearWorkingLine,
	ensureImageReady,
	intentFailLines,
	intentOkLines,
	intentRunLine,
	noteEdit,
	setMood,
	setWorkingLine,
	tick,
	tickIntervalMs,
} from "./pet-controller.ts";
import { render } from "./render.ts";
import { setRenderHook } from "./render-hook.ts";
import { asciiMon, BALL, pick, runtime } from "./runtime.ts";
import { applySavedState, greeting, loadSaved, logEvent, saveState, state, tierOf } from "./state.ts";
import { prepareTerminalSprite } from "./terminal-sprite.ts";

export { isValidKillPid, resolveUninstallTargetDir } from "./pet-controller.ts";

export default function pokepetExtension(pi: ExtensionAPI) {
	setRenderHook(render);
	pi.on("session_start", async (_event, ctx) => {
		runtime.ctxRef = ctx;
		if (!ctx.hasUI) return;
		// L5: last-good is in-memory only and resets on session_start.
		resetLimits();
		startLimitsPolling(ctx.modelRegistry, () => runtime.ctxRef?.model);

		applySavedState(loadSaved(), (key) => Boolean(MON[key]));
		if (state.style === "image" && state.imagePetSlug) {
			try {
				await ensureImageReady();
			} catch (err) {
				state.style = "ascii";
				ctx.ui.notify(
					`${err instanceof Error ? err.message : "Petdex pet failed to load"}; showing ASCII pet.`,
					"error",
				);
			}
		} else if (state.style === "terminal" && state.imagePetSlug) {
			void prepareTerminalSprite();
		}

		setElectronHooks({
			notify: (msg, level) => runtime.ctxRef?.ui.notify(msg, level),
			onReady: () => {
				runtime.lastRendered = "";
				render();
			},
		});
		startElectronManager();
		saveState();
		logEvent("session-start");

		const prev = tierOf(state.sessions - 1);
		const tier = tierOf(state.sessions);
		const tierUp = tier !== prev && state.sessions > 1;
		setMood("hatch", {
			message: tierUp ? `${tier.toUpperCase()} unlocked! ✦` : greeting(tier, state.sessions, asciiMon()),
		});

		ctx.ui.setWorkingIndicator({ frames: BALL, intervalMs: 150 });
		ctx.ui.setWorkingVisible(true);
		// Re-arm the tick when the reduced-motion preference changes, instead
		// of freezing the interval at session start.
		let lastTickMs = tickIntervalMs();
		const armTick = () => {
			if (runtime.animTimer) clearInterval(runtime.animTimer);
			runtime.animTimer = setInterval(tick, lastTickMs);
		};
		if (!runtime.animTimer) {
			armTick();
			if (!runtime.motionWatchdog) {
				runtime.motionWatchdog = setInterval(() => {
					const ms = tickIntervalMs();
					if (ms !== lastTickMs) {
						lastTickMs = ms;
						armTick();
						// Keep polling: a later flip re-arms again.
					}
				}, 1000);
			}
		}
	});

	pi.on("turn_start", async () => {
		setWorkingLine("agent");
		setMood("working");
	});

	pi.on("message_update", async (event: unknown) => {
		const type = (event as { assistantMessageEvent?: { type?: string } })?.assistantMessageEvent?.type ?? "";

		if (/^thinking/.test(type)) {
			if (state.mood !== "thinking") setMood("thinking");
			else state.lastActivity = Date.now();
			setWorkingLine("thinking");
			return;
		}

		if (/^toolcall/.test(type)) {
			if (state.mood !== "working") setMood("working");
			else state.lastActivity = Date.now();
			setWorkingLine("tool");
			return;
		}

		if (state.mood !== "talking") setMood("talking");
		else state.lastActivity = Date.now();
	});

	pi.on("tool_execution_start", async () => {
		state.toolActive = true;
		state.lastActivity = Date.now();
	});
	pi.on("tool_execution_update", async () => {
		state.lastActivity = Date.now();
	});
	pi.on("tool_execution_end", async () => {
		state.toolActive = false;
		state.lastActivity = Date.now();
	});

	pi.on("tool_call", async (event: unknown) => {
		const e = event as { toolName?: string; input?: Record<string, unknown> };
		const tool = e?.toolName ?? "";
		const input = e?.input ?? {};

		if (/^(subagent|task|dispatch_agent|agent_)/i.test(tool)) {
			state.lastIntent = undefined;
			setWorkingLine("subagent");
			return setMood("happy", { message: pick(SUBAGENT_LINES) });
		}

		if (isMcpTool(tool)) {
			state.lastIntent = undefined;
			setWorkingLine("mcp");
			return setMood("working", { message: pick(MCP_LINES) });
		}

		if (/diff|review|pull_request|\bpr_|get_diff/i.test(tool)) {
			state.lastIntent = "review";
			setWorkingLine("review");
			return setMood("thinking", { message: intentRunLine("review") });
		}

		if (/^(write|edit|str_replace|create|apply_patch|multi_edit)/.test(tool)) {
			const path = String(input.path ?? input.file_path ?? input.filename ?? "");
			const inFlow = noteEdit();
			logEvent("edit");
			state.lastIntent = undefined;
			const fname = path ? basename(path) : "";
			setWorkingLine("file", fname || undefined);
			if (inFlow) return setMood("happy", { message: "flow state! beautiful~ ✦" });
			return setMood("working", {
				message: fname ? `✎ ${fname}` : pick(FILE_REACT[path ? fileCategory(path) : "code"]),
			});
		}

		if (tool === "bash") {
			const intent = detectIntent(String(input.command ?? ""));
			state.lastIntent = intent;
			const runLine = intent ? intentRunLine(intent) : undefined;
			setWorkingLine("working", runLine);
			return setMood("running", { message: runLine ?? pick(MESSAGES.working) });
		}

		if (/^(read|grep|glob|ls|find|search)/.test(tool)) {
			state.lastIntent = "search";
			setWorkingLine("search");
			return setMood("working", { message: pick(["*exploring...*", "reading up...", "*sniffs around*"]) });
		}

		state.lastIntent = undefined;
		setWorkingLine("tool");
		setMood("working");
	});

	pi.on("tool_result", async (event: unknown) => {
		const e = event as { isError?: boolean; result?: { isError?: boolean }; error?: unknown };
		const failed = Boolean(e?.isError || e?.result?.isError || e?.error);
		const intent = state.lastIntent;

		if (failed) {
			state.failStreak++;
			if (intent === "test") logEvent("test-fail");
			if (intent === "build") logEvent("build-fail");
			let msg: string;
			if (intent === "build") {
				msg = "Build failed! ❌";
			} else if (intent === "test") {
				msg = "Tests failed! ❌";
			} else {
				msg =
					state.failStreak >= 3
						? "hang in there! *warm hug*"
						: intent
							? pick(intentFailLines(intent))
							: pick(MESSAGES.panic);
			}
			setMood("panic", { message: msg });
		} else {
			const recovered = state.failStreak >= 2;
			state.failStreak = 0;
			if (intent === "test") logEvent("test-pass");
			if (intent === "commit") logEvent("commit");
			if (intent === "pr") logEvent("pr");
			if (intent === "review") logEvent("review");

			if (intent === "build") {
				addEnergy(2);
				setMood("happy", { message: "Build complete! ✦" });
			} else if (intent === "test") {
				addEnergy(2);
				setMood("happy", { message: "Tests passed! 🎉" });
			} else if (recovered) {
				setMood("happy", { message: "redemption arc complete! ✦" });
			} else if (intent && CELEBRATORY.has(intent)) {
				addEnergy(2);
				setMood("happy", { message: pick(intentOkLines(intent)) });
			}
		}
		state.lastIntent = undefined;
	});

	pi.on("turn_end", async () => {
		clearWorkingLine();
		if (state.mood === "working" || state.mood === "talking") setMood("happy");
		else setMood("idle");
		saveState();
	});

	pi.on("agent_start", async () => {
		setWorkingLine("agent");
		setMood("working", { message: pick(MESSAGES.working) });
	});
	pi.on("agent_end", async () => setMood("happy", { message: "all wrapped up! ✦" }));
	pi.on("model_select", async () => {
		setMood("happy", { message: "feeling a new power! (model swap) ✦" });
		if (runtime.ctxRef?.modelRegistry)
			void pollLimits(runtime.ctxRef.model, runtime.ctxRef.modelRegistry, { force: true });
	});
	pi.on("thinking_level_select", async () => {
		setWorkingLine("thinking");
		setMood("working", { message: "powering up... *thinking harder*" });
	});
	pi.on("session_before_fork", async () => setMood("happy", { message: "splitting timelines! (fork)" }));
	pi.on("session_compact", async () => setMood("sleep", { message: "tidying my memory... (compacting)" }));

	pi.on("session_shutdown", async () => {
		saveState();
		clearWorkingLine();
		stopLimitsPolling();
		stopAwake();
		stopElectronManager();
		if (runtime.animTimer) {
			clearInterval(runtime.animTimer);
			runtime.animTimer = null;
		}
		if (runtime.motionWatchdog) {
			clearInterval(runtime.motionWatchdog);
			runtime.motionWatchdog = null;
		}
	});

	pi.registerCommand("pet", {
		description: PET_COMMAND_DESCRIPTION,
		getArgumentCompletions: getPetArgumentCompletions,
		handler: async (args, ctx) => handlePetCommand(args, ctx),
	});
}
