import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	type PointerEvent,
} from "react";
import type {
	QueryResult,
	ScatterConfig,
	ThemeMode,
} from "../types/telemetry";
import { computeScaleBounds, type ColormapPreset } from "../utils/colorScales";
import {
	getAxisBounds,
	isSliceActive,
	sliceWindowToRange,
	type SliceWindow,
} from "../utils/slice";
import {
	computeBounds2D,
	drawColoredTrack,
	drawGrid2D,
	drawReticle,
	findNearestPoint2D,
	resetCanvasCtx,
	sizeCanvasPair,
	useElementSize,
	useRafSchedule,
} from "./uiHelpers";

export interface PhaseSpaceCanvasHandle {
	setHoverIndex: (index: number | null) => void;
}

interface PhaseSpaceCanvasProps {
	config: ScatterConfig;
	xColumn: string;
	accentColor: string;
	queryResult: QueryResult | null;
	sliceWindow?: SliceWindow;
	params?: Record<string, number>;
	colormap?: ColormapPreset;
	theme?: ThemeMode;
	isPlaying?: boolean;
	isOpen?: boolean;
	onHoverIndex?: (index: number | null) => void;
}

interface ScatterProjection {
	minX: number;
	maxX: number;
	minY: number;
	maxY: number;
	plotLeft: number;
	plotTop: number;
	plotWidth: number;
	plotHeight: number;
	width: number;
	height: number;
}

const PAD = { left: 48, right: 16, top: 24, bottom: 32 } as const;

function projectScatter(
	vx: number,
	vy: number,
	p: ScatterProjection,
): { px: number; py: number } {
	const nx = (vx - p.minX) / Math.max(p.maxX - p.minX, 1e-6);
	const ny = (vy - p.minY) / Math.max(p.maxY - p.minY, 1e-6);
	return {
		px: p.plotLeft + nx * p.plotWidth,
		py: p.plotTop + (1 - ny) * p.plotHeight,
	};
}

function formatAxisTick(v: number, span: number): string {
	if (span >= 50 || Math.abs(v) >= 100) return Math.round(v).toString();
	if (span >= 5) return v.toFixed(1);
	return v.toFixed(2);
}

export const PhaseSpaceCanvas = forwardRef<PhaseSpaceCanvasHandle, PhaseSpaceCanvasProps>(
	function PhaseSpaceCanvas(
		{
			config,
			xColumn,
			accentColor,
			queryResult,
			sliceWindow,
			params,
			colormap = "mission",
			theme = "dark",
			isPlaying = false,
			isOpen = true,
			onHoverIndex,
		},
		ref,
	) {
		const containerRef = useRef<HTMLDivElement | null>(null);
		const baseRef = useRef<HTMLCanvasElement | null>(null);
		const overlayRef = useRef<HTMLCanvasElement | null>(null);
		const hudRef = useRef<HTMLDivElement | null>(null);
		const projRef = useRef<ScatterProjection | null>(null);
		const lastHoverRef = useRef<number | null>(null);
		const rafHover = useRafSchedule();
		const size = useElementSize(containerRef, isOpen);

		const sliceInfo = useMemo(() => {
			const sliced = isSliceActive(sliceWindow);
			if (!queryResult || queryResult.rowCount === 0) {
				return { isSliced: false, startVal: 0, endVal: 0 };
			}
			const { xMin, xMax } = getAxisBounds(queryResult.columnData[xColumn], queryResult.rowCount);
			return { isSliced: sliced, ...sliceWindowToRange(sliceWindow, xMin, xMax) };
		}, [queryResult, xColumn, sliceWindow]);

		const colorBounds = useMemo(() => {
			const col = queryResult?.columnData[config.colorColumn];
			return col ? computeScaleBounds(col, config.colorScale) : { min: 0, max: 1 };
		}, [queryResult, config.colorColumn, config.colorScale]);

		const renderOverlay = useCallback(
			(hoverIdx: number | null) => {
				const proj = projRef.current;
				const hud = hudRef.current;
				if (!proj) return;
				const ctx = resetCanvasCtx(overlayRef.current, proj.width, proj.height);
				if (!ctx) return;

				const sxArr = queryResult?.columnData[config.xColumn];
				const syArr = queryResult?.columnData[config.yColumn];
				if (
					hoverIdx === null ||
					!queryResult ||
					!sxArr ||
					!syArr ||
					hoverIdx < 0 ||
					hoverIdx >= queryResult.rowCount
				) {
					if (hud) hud.textContent = config.title;
					return;
				}

				const vx = Number(sxArr[hoverIdx]);
				const vy = Number(syArr[hoverIdx]);
				if (!Number.isFinite(vx) || !Number.isFinite(vy)) return;

				const isDark = theme === "dark";
				const pt = projectScatter(vx, vy, proj);

				ctx.save();
				ctx.beginPath();
				ctx.rect(proj.plotLeft, proj.plotTop, proj.plotWidth, proj.plotHeight);
				ctx.clip();

				// Fading 60-sample comet tail behind playhead/hover cursor.
				const tailStart = Math.max(0, hoverIdx - 60);
				if (hoverIdx > tailStart) {
					for (let i = tailStart + 1; i <= hoverIdx; i++) {
						const ax = Number(sxArr[i - 1]);
						const ay = Number(syArr[i - 1]);
						const bx = Number(sxArr[i]);
						const by = Number(syArr[i]);
						if (!Number.isFinite(ax) || !Number.isFinite(ay) || !Number.isFinite(bx) || !Number.isFinite(by)) continue;
						const p1 = projectScatter(ax, ay, proj);
						const p2 = projectScatter(bx, by, proj);
						const frac = (i - tailStart) / Math.max(1, hoverIdx - tailStart);
						ctx.strokeStyle = accentColor;
						ctx.globalAlpha = frac * 0.85;
						ctx.lineWidth = 1 + frac * 2.5;
						ctx.beginPath();
						ctx.moveTo(p1.px, p1.py);
						ctx.lineTo(p2.px, p2.py);
						ctx.stroke();
					}
					ctx.globalAlpha = 1;
				}

				// Crosshair hairlines + reticle.
				ctx.strokeStyle = isDark ? "rgba(255,255,255,0.22)" : "rgba(9,13,20,0.22)";
				ctx.setLineDash([3, 3]);
				ctx.lineWidth = 1;
				ctx.beginPath();
				ctx.moveTo(proj.plotLeft, pt.py);
				ctx.lineTo(proj.plotLeft + proj.plotWidth, pt.py);
				ctx.moveTo(pt.px, proj.plotTop);
				ctx.lineTo(pt.px, proj.plotTop + proj.plotHeight);
				ctx.stroke();
				ctx.setLineDash([]);
				drawReticle(ctx, pt.px, pt.py, accentColor, isDark);
				ctx.restore();

				if (hud) {
					hud.textContent = `${config.xLabel}: ${vx.toFixed(1)} ${config.xUnit} · ${config.yLabel}: ${vy.toFixed(2)} ${config.yUnit}`;
				}
			},
			[queryResult, config, accentColor, theme],
		);

		const renderOverlayRef = useRef(renderOverlay);

		useEffect(() => {
			if (!isOpen) return;
			const base = baseRef.current;
			const overlay = overlayRef.current;
			if (!base || !overlay || size.width <= 0 || size.height <= 0) return;

			const dpr = sizeCanvasPair(base, overlay, size.width, size.height);
			const ctx = base.getContext("2d");
			if (!ctx) return;
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, size.width, size.height);

			const isDark = theme === "dark";
			drawGrid2D(ctx, size.width, size.height, isDark);

			const sxArr = queryResult?.columnData[config.xColumn];
			const syArr = queryResult?.columnData[config.yColumn];
			const axisArr = queryResult?.columnData[xColumn];
			if (!queryResult || queryResult.rowCount === 0 || !sxArr || !syArr) {
				projRef.current = null;
				return;
			}

			const n = queryResult.rowCount;
			const raw = computeBounds2D(sxArr, syArr, n);
			if (!raw) {
				projRef.current = null;
				return;
			}

			const padX = (raw.maxX - raw.minX || 1) * 0.06;
			const padY = (raw.maxY - raw.minY || 1) * 0.06;
			let minX = config.xMin ?? raw.minX - padX;
			let maxX = config.xMax ?? raw.maxX + padX;
			let minY = config.yMin ?? raw.minY - padY;
			let maxY = config.yMax ?? raw.maxY + padY;

			let plotLeft = PAD.left;
			let plotTop = PAD.top;
			let plotWidth = Math.max(20, size.width - PAD.left - PAD.right);
			let plotHeight = Math.max(20, size.height - PAD.top - PAD.bottom);

			if (config.equalAspect) {
				const side = Math.min(plotWidth, plotHeight);
				plotLeft += (plotWidth - side) / 2;
				plotTop += (plotHeight - side) / 2;
				plotWidth = side;
				plotHeight = side;
				const half = Math.max(maxX - minX, maxY - minY) / 2;
				const cx = (minX + maxX) / 2;
				const cy = (minY + maxY) / 2;
				minX = cx - half;
				maxX = cx + half;
				minY = cy - half;
				maxY = cy + half;
			}

			const proj: ScatterProjection = {
				minX,
				maxX,
				minY,
				maxY,
				plotLeft,
				plotTop,
				plotWidth,
				plotHeight,
				width: size.width,
				height: size.height,
			};
			projRef.current = proj;
			const toPx = (vx: number, vy: number) => projectScatter(vx, vy, proj);

			// Plot frame & ticks.
			ctx.save();
			ctx.strokeStyle = isDark ? "rgba(148,163,184,0.24)" : "rgba(9,13,20,0.16)";
			ctx.lineWidth = 1;
			ctx.strokeRect(plotLeft + 0.5, plotTop + 0.5, plotWidth, plotHeight);

			ctx.fillStyle = isDark ? "#8b9cb5" : "#5a667a";
			ctx.font = "10px ui-monospace, monospace";
			const ticks = 4;
			for (let t = 0; t <= ticks; t++) {
				const f = t / ticks;
				const gy = plotTop + (1 - f) * plotHeight;
				ctx.textAlign = "right";
				ctx.textBaseline = "middle";
				ctx.fillText(formatAxisTick(minY + f * (maxY - minY), maxY - minY), plotLeft - 6, gy);
				const gx = plotLeft + f * plotWidth;
				ctx.textAlign = "center";
				ctx.textBaseline = "top";
				ctx.fillText(formatAxisTick(minX + f * (maxX - minX), maxX - minX), gx, plotTop + plotHeight + 4);
			}
			ctx.fillStyle = isDark ? "#a0b0c6" : "#475366";
			ctx.textAlign = "center";
			ctx.fillText(`${config.xLabel} (${config.xUnit})`, plotLeft + plotWidth / 2, plotTop + plotHeight + 17);
			ctx.textAlign = "left";
			ctx.textBaseline = "bottom";
			ctx.fillText(`${config.yLabel} (${config.yUnit})`, plotLeft, plotTop - 6);

			// Clipped plot region.
			ctx.beginPath();
			ctx.rect(plotLeft, plotTop, plotWidth, plotHeight);
			ctx.clip();

			// Reference envelopes/guides.
			for (const shape of config.referenceShapes ?? []) {
				const stroke = shape.color ?? (isDark ? "#475569" : "#94a3b8");
				ctx.strokeStyle = stroke;
				ctx.fillStyle = stroke;
				ctx.lineWidth = 1;
				ctx.setLineDash([4, 4]);
				if (shape.kind === "circle") {
					const c = toPx(shape.cx, shape.cy);
					const rx = (shape.r / Math.max(maxX - minX, 1e-6)) * plotWidth;
					const ry = (shape.r / Math.max(maxY - minY, 1e-6)) * plotHeight;
					ctx.beginPath();
					ctx.ellipse(c.px, c.py, rx, ry, 0, 0, Math.PI * 2);
					ctx.stroke();
					if (shape.label) {
						ctx.setLineDash([]);
						ctx.font = "9px ui-monospace, monospace";
						ctx.textAlign = "left";
						ctx.fillText(shape.label, c.px + rx * 0.72, c.py - ry * 0.72);
					}
				} else if (shape.kind === "hline") {
					const rawVal = shape.paramId && params?.[shape.paramId] !== undefined ? params[shape.paramId] : shape.y;
					const ys = shape.symmetricAround !== undefined
						? [rawVal, shape.symmetricAround - (rawVal - shape.symmetricAround)]
						: [rawVal];
					for (const yv of ys) {
						const { py } = toPx(minX, yv);
						ctx.beginPath();
						ctx.moveTo(plotLeft, py + 0.5);
						ctx.lineTo(plotLeft + plotWidth, py + 0.5);
						ctx.stroke();
						if (shape.label) {
							ctx.setLineDash([]);
							ctx.font = "9px ui-monospace, monospace";
							ctx.textAlign = "right";
							ctx.textBaseline = "bottom";
							ctx.fillText(`${shape.label} (${yv.toFixed(yv >= 10 ? 0 : 2)})`, plotLeft + plotWidth - 4, py - 2);
							ctx.setLineDash([4, 4]);
						}
					}
				} else if (shape.kind === "vline") {
					const { px } = toPx(shape.x, minY);
					ctx.beginPath();
					ctx.moveTo(px + 0.5, plotTop);
					ctx.lineTo(px + 0.5, plotTop + plotHeight);
					ctx.stroke();
					if (shape.label) {
						ctx.setLineDash([]);
						ctx.font = "9px ui-monospace, monospace";
						ctx.textAlign = "left";
						ctx.textBaseline = "top";
						ctx.fillText(shape.label, px + 4, plotTop + 4);
					}
				} else if (shape.kind === "polyline" && shape.points.length >= 2) {
					ctx.beginPath();
					shape.points.forEach(([px0, py0], idx) => {
						const p = toPx(px0, py0);
						if (idx === 0) ctx.moveTo(p.px, p.py);
						else ctx.lineTo(p.px, p.py);
					});
					ctx.stroke();
					if (shape.label) {
						const last = toPx(shape.points[shape.points.length - 1][0], shape.points[shape.points.length - 1][1]);
						ctx.setLineDash([]);
						ctx.font = "9px ui-monospace, monospace";
						ctx.textAlign = "right";
						ctx.fillText(shape.label, last.px - 4, last.py - 4);
					}
				}
				ctx.setLineDash([]);
			}

			const stride = n > 10000 ? Math.ceil(n / 6000) : 1;
			const isInSlice = (i: number) => {
				if (!sliceInfo.isSliced || !axisArr) return true;
				const xv = Number(axisArr[i]);
				return xv >= sliceInfo.startVal && xv <= sliceInfo.endVal;
			};

			// Muted full-run ghost context when sliced.
			if (sliceInfo.isSliced) {
				ctx.strokeStyle = isDark ? "rgba(148,163,184,0.16)" : "rgba(100,116,139,0.22)";
				ctx.lineWidth = 1.25;
				ctx.beginPath();
				let started = false;
				for (let i = 0; i < n; i += stride) {
					const vx = Number(sxArr[i]);
					const vy = Number(syArr[i]);
					if (!Number.isFinite(vx) || !Number.isFinite(vy)) { started = false; continue; }
					const pt = toPx(vx, vy);
					if (!started) { ctx.moveTo(pt.px, pt.py); started = true; }
					else ctx.lineTo(pt.px, pt.py);
				}
				ctx.stroke();
			}

			drawColoredTrack(ctx, sxArr, syArr, queryResult.columnData[config.colorColumn], n, stride, toPx, {
				min: colorBounds.min,
				max: colorBounds.max,
				kind: config.colorScale,
				colormap,
				lineWidth: sliceInfo.isSliced ? 2.25 : 1.75,
				include: isInSlice,
			});

			ctx.restore();
			renderOverlayRef.current(lastHoverRef.current);
		}, [queryResult, size, config, xColumn, sliceInfo, colorBounds, params, colormap, theme, isOpen]);

		useEffect(() => {
			renderOverlayRef.current = renderOverlay;
			renderOverlay(lastHoverRef.current);
		}, [renderOverlay]);

		useImperativeHandle(
			ref,
			() => ({
				setHoverIndex(index: number | null) {
					if (index === lastHoverRef.current) return;
					lastHoverRef.current = index;
					renderOverlay(index);
				},
			}),
			[renderOverlay],
		);

		const handlePointerMove = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
				if (isPlaying || !queryResult || !containerRef.current) return;
				const rect = containerRef.current.getBoundingClientRect();
				const px = e.clientX - rect.left;
				const py = e.clientY - rect.top;
				rafHover.schedule(() => {
					const proj = projRef.current;
					const sxArr = queryResult.columnData[config.xColumn];
					const syArr = queryResult.columnData[config.yColumn];
					if (!proj || !sxArr || !syArr) return;
					const stride = queryResult.rowCount > 12000 ? Math.ceil(queryResult.rowCount / 6000) : 1;
					const idx = findNearestPoint2D(sxArr, syArr, queryResult.rowCount, px, py, (vx, vy) => projectScatter(vx, vy, proj), 28, stride);
					if (idx !== lastHoverRef.current) {
						lastHoverRef.current = idx;
						renderOverlay(idx);
						onHoverIndex?.(idx);
					}
				});
			},
			[isPlaying, queryResult, config.xColumn, config.yColumn, rafHover, renderOverlay, onHoverIndex],
		);

		const handlePointerLeave = useCallback(() => {
			if (isPlaying) return;
			rafHover.cancel();
			lastHoverRef.current = null;
			renderOverlay(null);
			onHoverIndex?.(null);
		}, [isPlaying, rafHover, renderOverlay, onHoverIndex]);

		return (
			<div
				ref={containerRef}
				onPointerMove={handlePointerMove}
				onPointerLeave={handlePointerLeave}
				className="relative flex-1 min-h-0 cursor-crosshair bg-slate-950/60 select-none touch-none"
			>
				<canvas ref={baseRef} className="absolute inset-0 h-full w-full block" />
				<canvas ref={overlayRef} className="absolute inset-0 h-full w-full block pointer-events-none" />
				<div
					ref={hudRef}
					className="pointer-events-none absolute top-1.5 right-2 rounded-xs border border-slate-800 bg-slate-950/85 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-300"
				>
					{config.title}
				</div>
			</div>
		);
	},
);
