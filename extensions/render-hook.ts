/** Leaf render hook: breaks the render <-> terminal-sprite / pet-controller cycle.
 * index.ts registers `render` once; other modules call `callRender()`. */
let renderFn: (() => void) | null = null;
export function setRenderHook(fn: () => void): void {
	renderFn = fn;
}
export function callRender(): void {
	renderFn?.();
}
