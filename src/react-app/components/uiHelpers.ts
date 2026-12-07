import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { InsightSeverity, TelemetryColumn } from "../types/telemetry";
import {
	interpolateScale,
	normalizeValue,
	type ColorScaleKind,
	type ColormapPreset,
} from "../utils/colorScales";
import { AlertTriangle, Info, ShieldAlert, type IconComponent } from "./icons";

export const SEVERITY_META: Record<
	InsightSeverity,
	{
		label: string;
		badgeClass: string;
		barColor: string;
		Icon: IconComponent;
	}
> = {
	critical: {
		label: "Critical",
		badgeClass: "border-rose-500/40 bg-rose-500/12 text-rose-700 dark:text-rose-300",
		barColor: "#ef4444",
		Icon: ShieldAlert,
	},
	warning: {
		label: "Warning",
		badgeClass: "border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300",
		barColor: "#f59e0b",
		Icon: AlertTriangle,
	},
	info: {
		label: "Info",
		badgeClass: "border-sky-500/40 bg-sky-500/12 text-sky-700 dark:text-sky-300",
		barColor: "#38bdf8",
		Icon: Info,
	},
};

export function useEscapeKey(active: boolean, onEscape: () => void): void {
	useEffect(() => {
		if (!active) return;
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape") onEscape();
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [active, onEscape]);
}

export function useDismissible(
	isOpen: boolean,
	ref: RefObject<HTMLElement | null>,
	onClose: () => void,
): void {
	useEscapeKey(isOpen, onClose);
	useEffect(() => {
		if (!isOpen) return;
		const onPointerDown = (e: PointerEvent) => {
			if (ref.current && !ref.current.contains(e.target as Node)) onClose();
		};
		document.addEventListener("pointerdown", onPointerDown);
		return () => document.removeEventListener("pointerdown", onPointerDown);
	}, [isOpen, ref, onClose]);
}

export function useElementSize(
	ref: RefObject<HTMLElement | null>,
	enabled: boolean,
): { width: number; height: number } {
	const [size, setSize] = useState({ width: 0, height: 0 });
	useEffect(() => {
		if (!enabled) return;
		const el = ref.current;
		if (!el) return;
		const observer = new ResizeObserver((entries) => {
			for (const entry of entries) {
				setSize({
					width: Math.floor(entry.contentRect.width),
					height: Math.floor(entry.contentRect.height),
				});
			}
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, [ref, enabled]);
	return size;
}

/** rAF-throttled callback scheduler with automatic unmount cleanup. */
export function useRafSchedule(): {
	schedule: (fn: () => void) => void;
	cancel: () => void;
} {
	const rafRef = useRef<number | null>(null);
	const cancel = useCallback(() => {
		if (rafRef.current !== null) {
			window.cancelAnimationFrame(rafRef.current);
			rafRef.current = null;
		}
	}, []);
	const schedule = useCallback(
		(fn: () => void) => {
			cancel();
			rafRef.current = window.requestAnimationFrame(() => {
				rafRef.current = null;
				fn();
			});
		},
		[cancel],
	);
	useEffect(() => cancel, [cancel]);
	return { schedule, cancel };
}

export function sizeCanvasPair(
	base: HTMLCanvasElement,
	overlay: HTMLCanvasElement,
	width: number,
	height: number,
): number {
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	const w = Math.floor(width * dpr);
	const h = Math.floor(height * dpr);
	base.width = w;
	base.height = h;
	overlay.width = w;
	overlay.height = h;
	return dpr;
}

export function resetCanvasCtx(
	canvas: HTMLCanvasElement | null,
	width: number,
	height: number,
): CanvasRenderingContext2D | null {
	if (!canvas) return null;
	const ctx = canvas.getContext("2d");
	if (!ctx) return null;
	const dpr = Math.min(window.devicePixelRatio || 1, 2);
	ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
	ctx.clearRect(0, 0, width, height);
	return ctx;
}

export function drawCircle(
	ctx: CanvasRenderingContext2D,
	px: number,
	py: number,
	r: number,
	fill?: string,
	stroke?: string,
	lineWidth = 1,
): void {
	ctx.beginPath();
	ctx.arc(px, py, r, 0, Math.PI * 2);
	if (fill) {
		ctx.fillStyle = fill;
		ctx.fill();
	}
	if (stroke) {
		ctx.strokeStyle = stroke;
		ctx.lineWidth = lineWidth;
		ctx.stroke();
	}
}

export function drawReticle(
	ctx: CanvasRenderingContext2D,
	px: number,
	py: number,
	accentColor: string,
	isDark: boolean,
): void {
	drawCircle(ctx, px, py, 11, isDark ? "rgba(248, 250, 252, 0.14)" : "rgba(15, 23, 42, 0.10)");
	drawCircle(ctx, px, py, 6, undefined, accentColor, 2);
	drawCircle(ctx, px, py, 2.5, isDark ? "#ffffff" : "#090d14");
}

export function drawGrid2D(
	ctx: CanvasRenderingContext2D,
	width: number,
	height: number,
	isDark: boolean,
	step = 48,
): void {
	ctx.save();
	ctx.strokeStyle = isDark ? "rgba(255, 255, 255, 0.045)" : "rgba(9, 13, 20, 0.055)";
	ctx.lineWidth = 1;
	ctx.beginPath();
	for (let gx = step; gx < width; gx += step) {
		ctx.moveTo(gx + 0.5, 0);
		ctx.lineTo(gx + 0.5, height);
	}
	for (let gy = step; gy < height; gy += step) {
		ctx.moveTo(0, gy + 0.5);
		ctx.lineTo(width, gy + 0.5);
	}
	ctx.stroke();
	ctx.restore();
}

export function computeBounds2D(
	xArr: TelemetryColumn,
	yArr: TelemetryColumn,
	n: number,
	include?: (i: number) => boolean,
): { minX: number; maxX: number; minY: number; maxY: number } | null {
	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < n; i++) {
		if (include && !include(i)) continue;
		const vx = Number(xArr[i]);
		const vy = Number(yArr[i]);
		if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
		if (vx < minX) minX = vx;
		if (vx > maxX) maxX = vx;
		if (vy < minY) minY = vy;
		if (vy > maxY) maxY = vy;
	}
	return Number.isFinite(minX) && Number.isFinite(minY)
		? { minX, maxX, minY, maxY }
		: null;
}

export function drawColoredTrack(
	ctx: CanvasRenderingContext2D,
	xArr: TelemetryColumn,
	yArr: TelemetryColumn,
	colorArr: TelemetryColumn | undefined,
	n: number,
	stride: number,
	project: (vx: number, vy: number) => { px: number; py: number },
	opts: {
		min: number;
		max: number;
		kind: ColorScaleKind;
		colormap: ColormapPreset;
		lineWidth: number;
		include?: (i: number) => boolean;
	},
): void {
	ctx.lineWidth = opts.lineWidth;
	ctx.lineCap = "round";
	let prev: { px: number; py: number } | null = null;
	let batchColor = "";
	let open = false;
	const flush = () => {
		if (open) {
			ctx.strokeStyle = batchColor;
			ctx.stroke();
			open = false;
		}
	};

	for (let i = 0; i < n; i += stride) {
		if (opts.include && !opts.include(i)) {
			flush();
			prev = null;
			continue;
		}
		const vx = Number(xArr[i]);
		const vy = Number(yArr[i]);
		if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
			flush();
			prev = null;
			continue;
		}
		const pt = project(vx, vy);
		if (prev) {
			const norm = normalizeValue(colorArr ? Number(colorArr[i]) : 0.5, opts.min, opts.max);
			const segColor = interpolateScale(norm, opts.kind, opts.colormap);
			if (segColor !== batchColor) {
				flush();
				batchColor = segColor;
				ctx.beginPath();
				ctx.moveTo(prev.px, prev.py);
				open = true;
			}
			ctx.lineTo(pt.px, pt.py);
		}
		prev = pt;
	}
	flush();
}

export function findNearestPoint2D(
	xArr: TelemetryColumn,
	yArr: TelemetryColumn,
	n: number,
	px: number,
	py: number,
	project: (vx: number, vy: number) => { px: number; py: number },
	maxDistPx = 30,
	stride = 1,
): number | null {
	let bestIdx = -1;
	let bestDistSq = maxDistPx * maxDistPx;
	for (let i = 0; i < n; i += stride) {
		const vx = Number(xArr[i]);
		const vy = Number(yArr[i]);
		if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
		const pt = project(vx, vy);
		const dSq = (pt.px - px) ** 2 + (pt.py - py) ** 2;
		if (dSq <= bestDistSq) {
			bestDistSq = dSq;
			bestIdx = i;
		}
	}
	return bestIdx >= 0 ? bestIdx : null;
}

export function drawCanvasPill(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	text: string,
	opts: {
		fill: string;
		stroke: string;
		textColor: string;
		align?: "left" | "center" | "right";
		clampMinX?: number;
		clampMaxX?: number;
	},
): void {
	ctx.font = "600 10px ui-monospace, monospace";
	const w = ctx.measureText(text).width + 10;
	const h = 15;
	let left = opts.align === "center" ? x - w / 2 : opts.align === "right" ? x - w : x;
	if (opts.clampMinX !== undefined && opts.clampMaxX !== undefined) {
		left = Math.min(Math.max(left, opts.clampMinX), Math.max(opts.clampMinX, opts.clampMaxX - w));
	}

	ctx.fillStyle = opts.fill;
	ctx.strokeStyle = opts.stroke;
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.roundRect(left, y, w, h, 2);
	ctx.fill();
	ctx.stroke();

	ctx.fillStyle = opts.textColor;
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillText(text, left + w / 2, y + h / 2);
}

export function isMonotonicAscending(arr: TelemetryColumn, n: number): boolean {
	const len = Math.min(n, arr.length);
	let prev = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < len; i++) {
		const v = Number(arr[i]);
		if (!Number.isFinite(v)) continue;
		if (v < prev) return false;
		prev = v;
	}
	return true;
}

export function lowerBoundX(arr: TelemetryColumn, target: number, n: number): number {
	let lo = 0;
	let hi = n - 1;
	while (lo < hi) {
		const mid = (lo + hi) >> 1;
		if (Number(arr[mid]) < target) lo = mid + 1;
		else hi = mid;
	}
	return lo;
}

export function findNearestXIndex(
	arr: TelemetryColumn,
	target: number,
	n: number,
	isSorted: boolean,
): number {
	const len = Math.min(n, arr.length);
	if (len <= 0) return -1;
	if (isSorted) {
		const idx = lowerBoundX(arr, target, len);
		return idx > 0 && Math.abs(Number(arr[idx - 1]) - target) < Math.abs(Number(arr[idx]) - target)
			? idx - 1
			: idx;
	}
	let bestIdx = -1;
	let bestDist = Number.POSITIVE_INFINITY;
	for (let i = 0; i < len; i++) {
		const v = Number(arr[i]);
		if (!Number.isFinite(v)) continue;
		const dist = Math.abs(v - target);
		if (dist < bestDist) {
			bestDist = dist;
			bestIdx = i;
		}
	}
	return bestIdx;
}
