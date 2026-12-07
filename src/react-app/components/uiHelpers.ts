import { useEffect, useState, type RefObject } from "react";
import type { InsightSeverity, TelemetryColumn } from "../types/telemetry";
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
		badgeClass:
			"border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300",
		barColor: "#f43f5e",
		Icon: ShieldAlert,
	},
	warning: {
		label: "Warning",
		badgeClass:
			"border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300",
		barColor: "#f59e0b",
		Icon: AlertTriangle,
	},
	info: {
		label: "Info",
		badgeClass:
			"border-cyan-500/35 bg-cyan-500/12 text-cyan-700 dark:text-cyan-300",
		barColor: "#22d3ee",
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
			if (ref.current && !ref.current.contains(e.target as Node)) {
				onClose();
			}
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
				const { width, height } = entry.contentRect;
				setSize({ width: Math.floor(width), height: Math.floor(height) });
			}
		});
		observer.observe(el);
		return () => observer.disconnect();
	}, [ref, enabled]);
	return size;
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
	let left =
		opts.align === "center"
			? x - w / 2
			: opts.align === "right"
				? x - w
				: x;
	if (opts.clampMinX !== undefined && opts.clampMaxX !== undefined) {
		left = Math.min(Math.max(left, opts.clampMinX), Math.max(opts.clampMinX, opts.clampMaxX - w));
	}

	ctx.fillStyle = opts.fill;
	ctx.strokeStyle = opts.stroke;
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.roundRect(left, y, w, h, 4);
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

export function lowerBoundX(
	arr: TelemetryColumn,
	target: number,
	n: number,
): number {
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
		if (
			idx > 0 &&
			Math.abs(Number(arr[idx - 1]) - target) <
				Math.abs(Number(arr[idx]) - target)
		) {
			return idx - 1;
		}
		return idx;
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
