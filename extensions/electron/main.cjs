const { app, BrowserWindow, screen, ipcMain } = require("electron");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const isLinux = process.platform === "linux";
const isMac = process.platform === "darwin";
const isWindows = process.platform === "win32";

// --- Linux launch reliability (must be set before app 'ready') ---
if (isLinux) {
	// Force the X11 (XWayland) backend, even in a Wayland session. Native Wayland
	// has NO protocol for a client to stay always-on-top or position itself, so a
	// floating pet widget simply cannot work there (setAlwaysOnTop is a silent
	// no-op and we can't anchor it bottom-right). Under XWayland, Mutter/KWin honor
	// _NET_WM_STATE_ABOVE and client-set geometry, which is what this widget needs.
	// Overrides ELECTRON_OZONE_PLATFORM_HINT=auto/wayland that GNOME/Ubuntu set.
	// Only when an X server is reachable (DISPLAY set); otherwise we'd leave
	// Electron with no usable backend on a pure-Wayland/no-XWayland session.
	if (process.env.DISPLAY) {
		app.commandLine.appendSwitch("ozone-platform", "x11");
	}
	// The chrome-sandbox helper is fixed to setuid-root by electron-manager
	// before spawn; --no-sandbox is passed as a launch switch only when that
	// fix fails, so the renderer runs sandboxed whenever possible.
	// Transparent, frameless windows on X11 need this switch applied before the
	// GPU process starts, otherwise the window paints opaque-black or invisible.
	app.commandLine.appendSwitch("enable-transparent-visuals");
}

// Handle window close request from renderer
ipcMain.on("close-window", () => {
	app.quit();
});

ipcMain.handle("get-port", () => port);

ipcMain.handle("get-token", () => launchToken);

// Hide dock icon on macOS to run completely in the background as a widget
if (isMac) {
	app.dock.hide();
}

let mainWindow = null;
let port = 0;
let launchToken = "";
let onTopTimer = null;

// The strongest practical stacking level on each platform.
const TOP_LEVEL = "screen-saver";

// Re-assert always-on-top. Many Linux WMs (Mutter/KWin/etc.) silently drop the
// hint after focus changes or when another window goes fullscreen, so a single
// setAlwaysOnTop() at creation isn't enough — we nudge it back periodically.
function reassertAlwaysOnTop() {
	if (!mainWindow || mainWindow.isDestroyed()) return;
	mainWindow.setAlwaysOnTop(true, TOP_LEVEL);
	// Span workspaces/spaces: supported on macOS & Linux, a no-op on Windows.
	if (!isWindows) {
		mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
	}
	// Only Linux WMs drop the stacking hint and need a forced raise; macOS and
	// Windows honor always-on-top natively, so we never churn them.
	if (isLinux) {
		mainWindow.moveTop();
	}
}

function startAlwaysOnTopGuard() {
	if (onTopTimer) return;
	// Only Linux needs continuous re-assertion; macOS/Windows honor it natively.
	if (!isLinux) return;
	onTopTimer = setInterval(reassertAlwaysOnTop, 1500);
}

function stopAlwaysOnTopGuard() {
	if (onTopTimer) {
		clearInterval(onTopTimer);
		onTopTimer = null;
	}
}

// Parse port/token strictly: digits only, port 1-65535 (`123abc` is 0).
function parseStrictPort(value) {
	if (!/^\d+$/.test(value)) return 0;
	const parsed = parseInt(value, 10);
	return parsed >= 1 && parsed <= 65535 ? parsed : 0;
}
if (process.env.PI_POKEPET_LAUNCH_TOKEN) launchToken = process.env.PI_POKEPET_LAUNCH_TOKEN;
for (const arg of process.argv) {
	if (arg.startsWith("--port=")) {
		port = parseStrictPort(arg.slice("--port=".length));
	} else if (arg.startsWith("--token=")) {
		launchToken = arg.slice("--token=".length);
	}
}

function envInt(name, fallback, min, max) {
	const raw = process.env[name] ?? "";
	if (!/^\d+$/.test(raw)) return fallback;
	const v = Number.parseInt(raw, 10);
	return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
}
function createWindow() {
	if (mainWindow && !mainWindow.isDestroyed()) return;
	// Configurable via env: PI_POKEPET_WINDOW_WIDTH/HEIGHT, _DISPLAY (index),
	// _POSITION (bottom-right|bottom-left|top-right|top-left).
	const displays = screen.getAllDisplays();
	const display =
		displays[envInt("PI_POKEPET_WINDOW_DISPLAY", 0, 0, Math.max(0, displays.length - 1))] ?? screen.getPrimaryDisplay();
	const { workArea } = display;
	const windowWidth = envInt("PI_POKEPET_WINDOW_WIDTH", 200, 120, 600);
	const windowHeight = envInt("PI_POKEPET_WINDOW_HEIGHT", 200, 120, 600);
	const position = process.env.PI_POKEPET_WINDOW_POSITION ?? "bottom-right";
	const margin = 20;
	const x = position.includes("left") ? workArea.x + margin : workArea.x + workArea.width - windowWidth - margin;
	const y = position.startsWith("top") ? workArea.y + margin : workArea.y + workArea.height - windowHeight - margin;

	mainWindow = new BrowserWindow({
		width: windowWidth,
		height: windowHeight,
		x: x,
		y: y,
		frame: false,
		transparent: true,
		alwaysOnTop: true,
		resizable: false,
		skipTaskbar: true,
		hasShadow: false,
		// Defer the first paint to avoid a transparent-black flash on Linux.
		show: false,
		// `type: "panel"` is a macOS concept. On Linux/X11 it can stop the
		// window manager from mapping the window at all, so scope it to macOS.
		...(isMac ? { type: "panel" } : {}),
		webPreferences: {
			nodeIntegration: false,
			contextIsolation: true,
			sandbox: true,
			webSecurity: true,
			allowRunningInsecureContent: false,
			preload: path.join(__dirname, "preload.cjs"), // Preload script if needed, or we can use empty
		},
	});

	// Only this index.html may navigate (top or subframe) or open new windows.
	const indexFileUrl = pathToFileURL(path.join(__dirname, "index.html")).href;
	const onlyIndex = (event, url) => {
		if (url !== indexFileUrl) event.preventDefault();
	};
	mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
	mainWindow.webContents.on("will-navigate", onlyIndex);
	mainWindow.webContents.on("will-frame-navigate", (event, _frame, _isMainFrame, url) => {
		if (url !== indexFileUrl) event.preventDefault();
	});
	mainWindow.webContents.on("will-attach-webview", (event) => event.preventDefault());

	// Enable transparent click-through or normal behavior.
	// We want normal behavior so the user can hover and click buttons,
	// but transparent background itself is transparent.
	mainWindow.setIgnoreMouseEvents(false);

	// Show only once the content is ready so the transparent surface is painted.
	mainWindow.once("ready-to-show", () => {
		mainWindow.show();
		reassertAlwaysOnTop();
		startAlwaysOnTopGuard();
	});

	// Linux WMs often steal the top spot on blur — re-claim it. macOS/Windows
	// don't need this, so we leave their native behavior untouched.
	if (isLinux) {
		mainWindow.on("blur", reassertAlwaysOnTop);
	}

	// Surface renderer crashes instead of silently spawning an invisible window.
	mainWindow.webContents.on("render-process-gone", (_event, details) => {
		console.error(`[neo-pokepet-pi] Electron renderer exited: ${details.reason}`);
	});

	// Load index.html with the port query parameter
	mainWindow.loadFile(path.join(__dirname, "index.html"), {
		query: {
			port: String(port),
			token: launchToken,
			reducedMotion:
				process.env.PI_POKEPET_REDUCED_MOTION === "1" || process.env.PI_POKEPET_REDUCED_MOTION === "true" ? "1" : "0",
		},
	});

	mainWindow.on("closed", () => {
		stopAlwaysOnTopGuard();
		mainWindow = null;
	});
}

// On macOS panels require some settings to behave like desktop widgets
app.on("ready", () => {
	// On Linux, transparency needs a tick after 'ready' for the visual to apply.
	if (isLinux) {
		setTimeout(createWindow, 60);
		return;
	}

	createWindow();

	// macOS desktop-widget behavior (unchanged from upstream): float above
	// full-screen spaces. Windows honors alwaysOnTop from the constructor.
	if (mainWindow && isMac) {
		mainWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
		mainWindow.setAlwaysOnTop(true, TOP_LEVEL);
	}
});

app.on("window-all-closed", () => {
	if (!isMac) {
		app.quit();
	}
});

app.on("activate", () => {
	if (mainWindow === null) {
		createWindow();
	}
});
