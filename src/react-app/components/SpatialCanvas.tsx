import {
	forwardRef,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from "react";
import type { QueryResult, SpatialConfig } from "../types/telemetry";
import {
	buildLegendGradient,
	computeScaleBounds,
	interpolateScale,
	normalizeValue,
} from "../utils/colorScales";

export interface SpatialCanvasHandle {
	setHoverIndex: (index: number | null) => void;
}

interface SpatialCanvasProps {
	config: SpatialConfig;
	xColumn: string;
	xUnit: string;
	accentColor: string;
	queryResult: QueryResult | null;
	isLoading?: boolean;
}

interface ProjectionTransform {
	minX: number;
	minY: number;
	scale: number;
	offsetX: number;
	offsetY: number;
	width: number;
	height: number;
}

function projectPoint(
	x: number,
	y: number,
	t: ProjectionTransform,
): { px: number; py: number } {
	return {
		px: t.offsetX + (x - t.minX) * t.scale,
		py: t.height - (t.offsetY + (y - t.minY) * t.scale),
	};
}

export const SpatialCanvas = forwardRef<SpatialCanvasHandle, SpatialCanvasProps>(
	function SpatialCanvas(
		{ config, xColumn, xUnit, accentColor, queryResult, isLoading = false },
		ref,
	) {
		const containerRef = useRef<HTMLDivElement | null>(null);
		const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
		const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
		const hudRef = useRef<HTMLDivElement | null>(null);
		const transformRef = useRef<ProjectionTransform | null>(null);
		const lastHoverIdxRef = useRef<number | null>(null);

		const [selectedColorCol, setSelectedColorCol] = useState(
			config.defaultColorColumn,
		);
		const [size, setSize] = useState({ width: 0, height: 0 });

		const activeColorOption = useMemo(() => {
			return (
				config.colorOptions.find((o) => o.column === selectedColorCol) ??
				config.colorOptions.find(
					(o) => o.column === config.defaultColorColumn,
				) ??
				config.colorOptions[0]
			);
		}, [config.colorOptions, config.defaultColorColumn, selectedColorCol]);

		// Measure container cleanly with ResizeObserver
		useEffect(() => {
			const el = containerRef.current;
			if (!el) return;

			const observer = new ResizeObserver((entries) => {
				for (const entry of entries) {
					const { width, height } = entry.contentRect;
					setSize({
						width: Math.floor(width),
						height: Math.floor(height),
					});
				}
			});
			observer.observe(el);
			return () => observer.disconnect();
		}, []);

		const scaleBounds = useMemo(() => {
			if (!queryResult || !activeColorOption) {
				return { min: 0, max: 1 };
			}
			const col = queryResult.columnData[activeColorOption.column];
			if (!col) return { min: 0, max: 1 };
			return computeScaleBounds(col, activeColorOption.scale);
		}, [queryResult, activeColorOption]);

		const flaggedCount = useMemo(() => {
			if (!queryResult || !config.flagColumn) return 0;
			const flags = queryResult.columnData[config.flagColumn];
			if (!flags) return 0;
			let count = 0;
			for (let i = 0; i < flags.length; i++) {
				if (Number(flags[i]) >= 1) count++;
			}
			return count;
		}, [queryResult, config.flagColumn]);

		// Draw static spatial trajectory layer when data, color column, or size changes
		useEffect(() => {
			const canvas = baseCanvasRef.current;
			const overlay = overlayCanvasRef.current;
			if (!canvas || !overlay || size.width <= 0 || size.height <= 0) return;

			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			for (const c of [canvas, overlay]) {
				c.width = Math.floor(size.width * dpr);
				c.height = Math.floor(size.height * dpr);
			}

			const ctx = canvas.getContext("2d");
			const overlayCtx = overlay.getContext("2d");
			if (!ctx || !overlayCtx) return;

			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, size.width, size.height);
			overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
			overlayCtx.clearRect(0, 0, size.width, size.height);

			if (!queryResult || queryResult.rowCount === 0) {
				transformRef.current = null;
				return;
			}

			const xArr = queryResult.columnData[config.xColumn];
			const yArr = queryResult.columnData[config.yColumn];
			if (!xArr || !yArr) {
				transformRef.current = null;
				return;
			}

			const colorArr = activeColorOption
				? queryResult.columnData[activeColorOption.column]
				: undefined;
			const flagArr = config.flagColumn
				? queryResult.columnData[config.flagColumn]
				: undefined;

			let minX = Number.POSITIVE_INFINITY;
			let maxX = Number.NEGATIVE_INFINITY;
			let minY = Number.POSITIVE_INFINITY;
			let maxY = Number.NEGATIVE_INFINITY;

			const n = queryResult.rowCount;
			for (let i = 0; i < n; i++) {
				const vx = Number(xArr[i]);
				const vy = Number(yArr[i]);
				if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
				if (vx < minX) minX = vx;
				if (vx > maxX) maxX = vx;
				if (vy < minY) minY = vy;
				if (vy > maxY) maxY = vy;
			}

			if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
				transformRef.current = null;
				return;
			}

			const pad = 32;
			const spanX = Math.max(maxX - minX, 1e-6);
			const spanY = Math.max(maxY - minY, 1e-6);
			const usableW = Math.max(size.width - pad * 2, 1);
			const usableH = Math.max(size.height - pad * 2, 1);
			const scale = Math.min(usableW / spanX, usableH / spanY);
			const offsetX = (size.width - spanX * scale) / 2;
			const offsetY = (size.height - spanY * scale) / 2;

			const transform: ProjectionTransform = {
				minX,
				minY,
				scale,
				offsetX,
				offsetY,
				width: size.width,
				height: size.height,
			};
			transformRef.current = transform;

			// Decimate drawing stride lightly only when path is massive (>15k points)
			const stride = n > 16000 ? Math.ceil(n / 10000) : 1;

			// Base hairline track outline
			ctx.save();
			ctx.beginPath();
			let started = false;
			for (let i = 0; i < n; i += stride) {
				const vx = Number(xArr[i]);
				const vy = Number(yArr[i]);
				if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
				const pt = projectPoint(vx, vy, transform);
				if (!started) {
					ctx.moveTo(pt.px, pt.py);
					started = true;
				} else {
					ctx.lineTo(pt.px, pt.py);
				}
			}
			if (config.closedLoop && started && n > 2) {
				const dxClose = Number(xArr[n - 1]) - Number(xArr[0]);
				const dyClose = Number(yArr[n - 1]) - Number(yArr[0]);
				const gap = Math.hypot(dxClose, dyClose);
				if (gap < Math.max(spanX, spanY) * 0.08) {
					ctx.closePath();
				}
			}
			ctx.strokeStyle = "rgba(30, 41, 59, 0.7)";
			ctx.lineWidth = 6;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			ctx.stroke();

			// Colored segments
			ctx.lineWidth = 2.5;
			ctx.lineCap = "round";
			const kind = activeColorOption?.scale ?? "sequential";

			let prevPt: { px: number; py: number } | null = null;
			for (let i = 0; i < n; i += stride) {
				const vx = Number(xArr[i]);
				const vy = Number(yArr[i]);
				if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
					prevPt = null;
					continue;
				}
				const pt = projectPoint(vx, vy, transform);
				if (prevPt) {
					const rawC = colorArr ? Number(colorArr[i]) : 0.5;
					const norm = normalizeValue(rawC, scaleBounds.min, scaleBounds.max);
					ctx.strokeStyle = interpolateScale(norm, kind);
					ctx.beginPath();
					ctx.moveTo(prevPt.px, prevPt.py);
					ctx.lineTo(pt.px, pt.py);
					ctx.stroke();
				}
				prevPt = pt;
			}

			// Flagged markers (braking zones / anomalies / thermal hotspots)
			if (flagArr) {
				ctx.fillStyle = config.flagColor ?? "#f43f5e";
				const flagStep = Math.max(1, Math.floor(n / 2500));
				for (let i = 0; i < n; i += flagStep) {
					if (Number(flagArr[i]) < 1) continue;
					const vx = Number(xArr[i]);
					const vy = Number(yArr[i]);
					if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
					const pt = projectPoint(vx, vy, transform);
					ctx.beginPath();
					ctx.arc(pt.px, pt.py, 2.2, 0, Math.PI * 2);
					ctx.fill();
				}
			}

			// Start anchor dot
			const startX = Number(xArr[0]);
			const startY = Number(yArr[0]);
			if (Number.isFinite(startX) && Number.isFinite(startY)) {
				const startPt = projectPoint(startX, startY, transform);
				ctx.fillStyle = "#f8fafc";
				ctx.beginPath();
				ctx.arc(startPt.px, startPt.py, 3.5, 0, Math.PI * 2);
				ctx.fill();
			}

			ctx.restore();
		}, [
			queryResult,
			size,
			config.xColumn,
			config.yColumn,
			config.closedLoop,
			config.flagColumn,
			config.flagColor,
			activeColorOption,
			scaleBounds,
		]);

		// Imperative 60fps hover overlay updates without React re-renders
		useImperativeHandle(
			ref,
			() => ({
				setHoverIndex(index: number | null) {
					if (index === lastHoverIdxRef.current) return;
					lastHoverIdxRef.current = index;

					const overlay = overlayCanvasRef.current;
					const hud = hudRef.current;
					const transform = transformRef.current;
					if (!overlay || !transform) return;

					const ctx = overlay.getContext("2d");
					if (!ctx) return;

					const dpr = Math.min(window.devicePixelRatio || 1, 2);
					ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
					ctx.clearRect(0, 0, transform.width, transform.height);

					if (
						index === null ||
						!queryResult ||
						index < 0 ||
						index >= queryResult.rowCount
					) {
						if (hud) {
							hud.style.opacity = "0";
						}
						return;
					}

					const xArr = queryResult.columnData[config.xColumn];
					const yArr = queryResult.columnData[config.yColumn];
					if (!xArr || !yArr) return;

					const vx = Number(xArr[index]);
					const vy = Number(yArr[index]);
					if (!Number.isFinite(vx) || !Number.isFinite(vy)) return;

					const pt = projectPoint(vx, vy, transform);

					// Crisp outer halo + inner target dot
					ctx.save();
					ctx.fillStyle = "rgba(248, 250, 252, 0.16)";
					ctx.beginPath();
					ctx.arc(pt.px, pt.py, 10, 0, Math.PI * 2);
					ctx.fill();

					ctx.strokeStyle = accentColor;
					ctx.lineWidth = 2;
					ctx.beginPath();
					ctx.arc(pt.px, pt.py, 5.5, 0, Math.PI * 2);
					ctx.stroke();

					ctx.fillStyle = "#f8fafc";
					ctx.beginPath();
					ctx.arc(pt.px, pt.py, 2.5, 0, Math.PI * 2);
					ctx.fill();
					ctx.restore();

					if (hud) {
						const axisVal = queryResult.columnData[xColumn]?.[index];
						const metricVal = activeColorOption
							? queryResult.columnData[activeColorOption.column]?.[index]
							: undefined;
						const axisNum = Number(axisVal);
						const metricNum = Number(metricVal);
						const axisLabel = Number.isFinite(axisNum)
							? `${axisNum.toFixed(1)} ${xUnit}`
							: "";
						const metricLabel =
							activeColorOption && Number.isFinite(metricNum)
								? `${activeColorOption.label}: ${metricNum.toFixed(2)} ${activeColorOption.unit}`
								: "";
						hud.textContent = metricLabel
							? `${axisLabel} · ${metricLabel}`
							: axisLabel;
						hud.style.opacity = "1";
					}
				},
			}),
			[
				queryResult,
				config.xColumn,
				config.yColumn,
				xColumn,
				xUnit,
				accentColor,
				activeColorOption,
			],
		);

		return (
			<div className="flex-1 min-h-0 flex flex-col rounded-lg border border-slate-800/80 bg-slate-900/25 overflow-hidden">
				{/* Panel Header */}
				<div className="h-10 shrink-0 border-b border-slate-800/80 px-3.5 flex items-center justify-between gap-2">
					<div className="flex items-center gap-2 min-w-0">
						<h2 className="text-xs font-medium tracking-wide text-slate-300 truncate">
							{config.title}
						</h2>
						{config.flagLabel && flaggedCount > 0 && (
							<span className="inline-flex items-center gap-1 rounded border border-rose-500/25 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-rose-300">
								<span
									className="h-1.5 w-1.5 rounded-full"
									style={{ backgroundColor: config.flagColor ?? "#f43f5e" }}
								/>
								{flaggedCount.toLocaleString()} {config.flagLabel}
							</span>
						)}
					</div>

					<label className="flex items-center gap-1.5 text-[11px] text-slate-400">
						<span>Color</span>
						<select
							value={activeColorOption?.column ?? ""}
							onChange={(e) => setSelectedColorCol(e.target.value)}
							className="rounded border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] font-mono text-slate-200 focus:border-slate-600 focus:outline-none cursor-pointer"
						>
							{config.colorOptions.map((opt) => (
								<option key={opt.column} value={opt.column}>
									{opt.label}
								</option>
							))}
						</select>
					</label>
				</div>

				{/* Canvas Body */}
				<div ref={containerRef} className="relative flex-1 min-h-0">
					<canvas
						ref={baseCanvasRef}
						className="absolute inset-0 h-full w-full block"
					/>
					<canvas
						ref={overlayCanvasRef}
						className="absolute inset-0 h-full w-full block pointer-events-none"
					/>

					{/* Live Scrub Readout HUD */}
					<div
						ref={hudRef}
						style={{ opacity: 0 }}
						className="pointer-events-none absolute top-2.5 right-2.5 rounded border border-slate-800/90 bg-slate-950/90 px-2 py-1 text-[11px] font-mono tabular-nums text-slate-200 transition-opacity duration-100"
					/>

					{/* Color Scale Legend */}
					{activeColorOption && queryResult && queryResult.rowCount > 0 && (
						<div className="pointer-events-none absolute bottom-2.5 left-3 flex items-center gap-2 rounded border border-slate-800/80 bg-slate-950/85 px-2.5 py-1 text-[10px] font-mono tabular-nums text-slate-400">
							<span>{scaleBounds.min.toFixed(1)}</span>
							<div
								className="h-1.5 w-20 rounded-full"
								style={{
									background: buildLegendGradient(activeColorOption.scale),
								}}
							/>
							<span>
								{scaleBounds.max.toFixed(1)} {activeColorOption.unit}
							</span>
						</div>
					)}

					{/* Empty / Loading Overlay */}
					{(!queryResult || queryResult.rowCount === 0 || isLoading) && (
						<div className="pointer-events-none absolute inset-0 flex items-center justify-center">
							<span className="text-xs font-mono text-slate-500">
								{isLoading ? "Running DuckDB query..." : "No spatial rows"}
							</span>
						</div>
					)}
				</div>
			</div>
		);
	},
);
