import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
	type MouseEvent,
	type PointerEvent,
} from "react";
import {
	ChevronRight,
	Focus,
	MapPin,
	RotateCcw,
	X,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import type {
	QueryResult,
	SpatialConfig,
	TelemetryColumn,
	ThemeMode,
} from "../types/telemetry";
import {
	buildLegendGradient,
	computeScaleBounds,
	interpolateScale,
	normalizeValue,
	type ColormapPreset,
} from "../utils/colorScales";
import {
	clamp,
	FULL_SLICE,
	getAxisBounds,
	isSliceActive,
	rangeToSliceWindow,
	sliceWindowToRange,
	type SliceWindow,
} from "../utils/slice";
import { CollapsiblePanel } from "./CollapsiblePanel";

export interface SpatialCanvasHandle {
	setHoverIndex: (index: number | null) => void;
}

interface SpatialCanvasProps {
	config: SpatialConfig;
	xColumn: string;
	xLabel: string;
	xUnit: string;
	accentColor: string;
	queryResult: QueryResult | null;
	sliceWindow?: SliceWindow;
	colormap?: ColormapPreset;
	theme?: ThemeMode;
	isOpen: boolean;
	onToggleOpen: () => void;
	onChangeSlice?: (next: SliceWindow) => void;
	onHoverIndex?: (index: number | null) => void;
	onOpenAlerts?: () => void;
	isPlaying?: boolean;
	isLoading?: boolean;
}

interface ProjectionTransform {
	minX: number;
	minY: number;
	baseScale: number;
	baseOffsetX: number;
	baseOffsetY: number;
	zoom: number;
	panX: number;
	panY: number;
	width: number;
	height: number;
}

interface MapViewport {
	zoom: number;
	panX: number;
	panY: number;
}

const DEFAULT_VIEWPORT: MapViewport = { zoom: 1, panX: 0, panY: 0 };

function projectPoint(
	x: number,
	y: number,
	t: ProjectionTransform,
): { px: number; py: number } {
	const bx = t.baseOffsetX + (x - t.minX) * t.baseScale;
	const by = t.height - (t.baseOffsetY + (y - t.minY) * t.baseScale);
	const cx = t.width / 2;
	const cy = t.height / 2;
	return {
		px: cx + (bx - cx) * t.zoom + t.panX,
		py: cy + (by - cy) * t.zoom + t.panY,
	};
}

function unprojectPoint(
	px: number,
	py: number,
	t: ProjectionTransform,
): { worldX: number; worldY: number } {
	const cx = t.width / 2;
	const cy = t.height / 2;
	const bx = cx + (px - t.panX - cx) / t.zoom;
	const by = cy + (py - t.panY - cy) / t.zoom;
	return {
		worldX: t.minX + (bx - t.baseOffsetX) / t.baseScale,
		worldY: t.minY + (t.height - by - t.baseOffsetY) / t.baseScale,
	};
}

function drawCircle(
	ctx: CanvasRenderingContext2D,
	px: number,
	py: number,
	r: number,
	fill?: string,
	stroke?: string,
	lineWidth = 1,
) {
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

function drawPinBadge(
	ctx: CanvasRenderingContext2D,
	px: number,
	py: number,
	label: string,
	color: string,
	isDark: boolean,
) {
	ctx.save();
	drawCircle(ctx, px, py, 7, isDark ? "#020617" : "#ffffff", color, 2);
	drawCircle(ctx, px, py, 3, color);

	ctx.font = "600 10px ui-monospace, monospace";
	const pillW = ctx.measureText(label).width + 10;
	const pillX = px - pillW / 2;
	const pillY = py - 24;

	ctx.fillStyle = isDark ? "rgba(2, 6, 23, 0.92)" : "rgba(255, 255, 255, 0.95)";
	ctx.strokeStyle = color;
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.roundRect(pillX, pillY, pillW, 15, 4);
	ctx.fill();
	ctx.stroke();

	ctx.fillStyle = isDark ? "#f8fafc" : "#0f172a";
	ctx.textAlign = "center";
	ctx.textBaseline = "middle";
	ctx.fillText(label, px, pillY + 7.5);
	ctx.restore();
}

function computeSpatialBounds(
	xArr: TelemetryColumn,
	yArr: TelemetryColumn,
	n: number,
	include?: (i: number) => boolean,
) {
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

function tracePolyline(
	ctx: CanvasRenderingContext2D,
	xArr: TelemetryColumn,
	yArr: TelemetryColumn,
	n: number,
	stride: number,
	t: ProjectionTransform,
	include?: (i: number) => boolean,
): boolean {
	ctx.beginPath();
	let started = false;
	for (let i = 0; i < n; i += stride) {
		if (include && !include(i)) {
			started = false;
			continue;
		}
		const vx = Number(xArr[i]);
		const vy = Number(yArr[i]);
		if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
			started = false;
			continue;
		}
		const pt = projectPoint(vx, vy, t);
		if (!started) {
			ctx.moveTo(pt.px, pt.py);
			started = true;
		} else {
			ctx.lineTo(pt.px, pt.py);
		}
	}
	return started;
}

export const SpatialCanvas = forwardRef<SpatialCanvasHandle, SpatialCanvasProps>(
	function SpatialCanvas(
		{
			config,
			xColumn,
			xLabel,
			xUnit,
			accentColor,
			queryResult,
			sliceWindow,
			colormap = "telemetry",
			theme = "dark",
			isOpen,
			onToggleOpen,
			onChangeSlice,
			onHoverIndex,
			onOpenAlerts,
			isPlaying = false,
			isLoading = false,
		},
		ref,
	) {
		const containerRef = useRef<HTMLDivElement | null>(null);
		const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
		const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
		const hudRef = useRef<HTMLDivElement | null>(null);
		const transformRef = useRef<ProjectionTransform | null>(null);
		const lastHoverIdxRef = useRef<number | null>(null);
		const rafHoverRef = useRef<number | null>(null);
		const mapViewRef = useRef<MapViewport>(DEFAULT_VIEWPORT);
		const panDragRef = useRef<{
			startClientX: number;
			startClientY: number;
			initPanX: number;
			initPanY: number;
			moved: boolean;
		} | null>(null);
		const suppressNextClickRef = useRef(false);

		const [selectedColorCol, setSelectedColorCol] = useState(
			config.defaultColorColumn,
		);
		const [size, setSize] = useState({ width: 0, height: 0 });
		const [mapView, setMapView] = useState<MapViewport>(DEFAULT_VIEWPORT);
		const [fitSlice, setFitSlice] = useState(false);
		const [pendingStartIdx, setPendingStartIdx] = useState<number | null>(null);

		useEffect(() => {
			mapViewRef.current = mapView;
		}, [mapView]);

		const activeColorOption = useMemo(
			() =>
				config.colorOptions.find((o) => o.column === selectedColorCol) ??
				config.colorOptions.find((o) => o.column === config.defaultColorColumn) ??
				config.colorOptions[0],
			[config.colorOptions, config.defaultColorColumn, selectedColorCol],
		);

		useEffect(() => {
			if (!isOpen) return;
			const el = containerRef.current;
			if (!el) return;
			const observer = new ResizeObserver((entries) => {
				for (const entry of entries) {
					const { width, height } = entry.contentRect;
					setSize({ width: Math.floor(width), height: Math.floor(height) });
				}
			});
			observer.observe(el);
			return () => observer.disconnect();
		}, [isOpen]);

		useEffect(
			() => () => {
				if (rafHoverRef.current !== null) {
					window.cancelAnimationFrame(rafHoverRef.current);
				}
			},
			[],
		);

		useEffect(() => {
			if (pendingStartIdx === null) return;
			const onKeyDown = (e: KeyboardEvent) => {
				if (e.key === "Escape") setPendingStartIdx(null);
			};
			window.addEventListener("keydown", onKeyDown);
			return () => window.removeEventListener("keydown", onKeyDown);
		}, [pendingStartIdx]);

		const sliceInfo = useMemo(() => {
			const sliced = isSliceActive(sliceWindow);
			if (!queryResult || queryResult.rowCount === 0) {
				return { isSliced: false, xMin: 0, xMax: 100, startVal: 0, endVal: 0 };
			}
			const { xMin, xMax } = getAxisBounds(
				queryResult.columnData[xColumn],
				queryResult.rowCount,
			);
			const { startVal, endVal } = sliceWindowToRange(sliceWindow, xMin, xMax);
			return { isSliced: sliced, xMin, xMax, startVal, endVal };
		}, [queryResult, xColumn, sliceWindow]);

		const activeFitSlice = fitSlice && sliceInfo.isSliced;

		// Wheel zoom centered on cursor (preventDefault synchronously via mapViewRef).
		useEffect(() => {
			if (!isOpen) return;
			const el = containerRef.current;
			if (!el) return;

			const handleWheel = (e: WheelEvent) => {
				const prev = mapViewRef.current;
				if (e.deltaY > 0 && prev.zoom <= 1.01) return;
				e.preventDefault();

				const rect = el.getBoundingClientRect();
				const mx = e.clientX - rect.left;
				const my = e.clientY - rect.top;
				const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
				const nextZoom = clamp(prev.zoom * factor, 1, 16);
				const next =
					nextZoom <= 1.001
						? DEFAULT_VIEWPORT
						: {
								zoom: nextZoom,
								panX: mx - rect.width / 2 - (mx - rect.width / 2 - prev.panX) * (nextZoom / prev.zoom),
								panY: my - rect.height / 2 - (my - rect.height / 2 - prev.panY) * (nextZoom / prev.zoom),
							};
				mapViewRef.current = next;
				setMapView(next);
			};

			el.addEventListener("wheel", handleWheel, { passive: false });
			return () => el.removeEventListener("wheel", handleWheel);
		}, [isOpen]);

		const scaleBounds = useMemo(() => {
			if (!queryResult || !activeColorOption) return { min: 0, max: 1 };
			const col = queryResult.columnData[activeColorOption.column];
			return col
				? computeScaleBounds(col, activeColorOption.scale)
				: { min: 0, max: 1 };
		}, [queryResult, activeColorOption]);

		const flaggedCount = useMemo(() => {
			if (!queryResult || !config.flagColumn) return 0;
			const flags = queryResult.columnData[config.flagColumn];
			const xArr = queryResult.columnData[xColumn];
			if (!flags) return 0;
			let count = 0;
			for (let i = 0; i < flags.length; i++) {
				if (Number(flags[i]) < 1) continue;
				if (sliceInfo.isSliced && xArr) {
					const xv = Number(xArr[i]);
					if (xv < sliceInfo.startVal || xv > sliceInfo.endVal) continue;
				}
				count++;
			}
			return count;
		}, [queryResult, config.flagColumn, xColumn, sliceInfo]);

		const renderOverlay = useCallback(
			(hoverIdx: number | null) => {
				const overlay = overlayCanvasRef.current;
				const hud = hudRef.current;
				const transform = transformRef.current;
				if (!overlay || !transform) return;
				const ctx = overlay.getContext("2d");
				if (!ctx) return;

				const dpr = Math.min(window.devicePixelRatio || 1, 2);
				ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
				ctx.clearRect(0, 0, transform.width, transform.height);

				const xArr = queryResult?.columnData[config.xColumn];
				const yArr = queryResult?.columnData[config.yColumn];
				const axisArr = queryResult?.columnData[xColumn];
				const isDark = theme === "dark";

				if (
					pendingStartIdx !== null &&
					queryResult &&
					xArr &&
					yArr &&
					pendingStartIdx >= 0 &&
					pendingStartIdx < queryResult.rowCount
				) {
					if (
						hoverIdx !== null &&
						axisArr &&
						hoverIdx >= 0 &&
						hoverIdx < queryResult.rowCount
					) {
						const x1 = Number(axisArr[pendingStartIdx]);
						const x2 = Number(axisArr[hoverIdx]);
						const lo = Math.min(x1, x2);
						const hi = Math.max(x1, x2);
						const stride =
							queryResult.rowCount > 12000
								? Math.ceil(queryResult.rowCount / 6000)
								: 1;
						ctx.save();
						if (
							tracePolyline(ctx, xArr, yArr, queryResult.rowCount, stride, transform, (i) => {
								const ax = Number(axisArr[i]);
								return ax >= lo && ax <= hi;
							})
						) {
							ctx.strokeStyle = "#34d399";
							ctx.lineWidth = 4.5;
							ctx.lineCap = "round";
							ctx.stroke();
						}
						ctx.restore();
					}

					const sx = Number(xArr[pendingStartIdx]);
					const sy = Number(yArr[pendingStartIdx]);
					if (Number.isFinite(sx) && Number.isFinite(sy)) {
						const sPt = projectPoint(sx, sy, transform);
						drawPinBadge(ctx, sPt.px, sPt.py, "START", "#10b981", isDark);
					}
				}

				if (
					hoverIdx === null ||
					!queryResult ||
					!xArr ||
					!yArr ||
					hoverIdx < 0 ||
					hoverIdx >= queryResult.rowCount
				) {
					if (hud) {
						hud.textContent =
							pendingStartIdx !== null && axisArr
								? `Start: ${Number(axisArr[pendingStartIdx]).toFixed(1)} ${xUnit} — click end point`
								: "Click start & end to slice · Drag to pan · Double-click to reset";
						hud.dataset.active = pendingStartIdx !== null ? "true" : "false";
					}
					return;
				}

				const vx = Number(xArr[hoverIdx]);
				const vy = Number(yArr[hoverIdx]);
				if (!Number.isFinite(vx) || !Number.isFinite(vy)) return;

				const pt = projectPoint(vx, vy, transform);
				ctx.save();
				drawCircle(
					ctx,
					pt.px,
					pt.py,
					12,
					isDark ? "rgba(248, 250, 252, 0.18)" : "rgba(15, 23, 42, 0.12)",
				);
				drawCircle(ctx, pt.px, pt.py, 6.5, undefined, accentColor, 2.5);
				drawCircle(ctx, pt.px, pt.py, 3, isDark ? "#f8fafc" : "#0f172a");
				ctx.restore();

				if (hud) {
					const axisNum = Number(axisArr?.[hoverIdx]);
					if (pendingStartIdx !== null && axisArr) {
						const startNum = Number(axisArr[pendingStartIdx]);
						hud.textContent = `Slice preview: ${Math.min(startNum, axisNum).toFixed(1)} – ${Math.max(startNum, axisNum).toFixed(1)} ${xUnit} (click to apply)`;
						hud.dataset.active = "true";
						return;
					}
					const metricNum = Number(
						activeColorOption
							? queryResult.columnData[activeColorOption.column]?.[hoverIdx]
							: undefined,
					);
					const axisLabel = Number.isFinite(axisNum)
						? `${xLabel}: ${axisNum.toFixed(1)} ${xUnit}`
						: "";
					const metricLabel =
						activeColorOption && Number.isFinite(metricNum)
							? `${activeColorOption.label}: ${metricNum.toFixed(2)} ${activeColorOption.unit}`
							: "";
					hud.textContent = metricLabel ? `${axisLabel} · ${metricLabel}` : axisLabel;
					hud.dataset.active = "true";
				}
			},
			[
				queryResult,
				config.xColumn,
				config.yColumn,
				xColumn,
				xLabel,
				xUnit,
				accentColor,
				activeColorOption,
				pendingStartIdx,
				theme,
			],
		);

		useEffect(() => {
			if (!isOpen) return;
			const canvas = baseCanvasRef.current;
			const overlay = overlayCanvasRef.current;
			if (!canvas || !overlay || size.width <= 0 || size.height <= 0) return;

			const dpr = Math.min(window.devicePixelRatio || 1, 2);
			for (const c of [canvas, overlay]) {
				c.width = Math.floor(size.width * dpr);
				c.height = Math.floor(size.height * dpr);
			}

			const ctx = canvas.getContext("2d");
			if (!ctx) return;

			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, size.width, size.height);
			const isDark = theme === "dark";

			ctx.save();
			ctx.strokeStyle = isDark
				? "rgba(148, 163, 184, 0.055)"
				: "rgba(15, 23, 42, 0.06)";
			ctx.lineWidth = 1;
			ctx.beginPath();
			for (let gx = 48; gx < size.width; gx += 48) {
				ctx.moveTo(gx, 0);
				ctx.lineTo(gx, size.height);
			}
			for (let gy = 48; gy < size.height; gy += 48) {
				ctx.moveTo(0, gy);
				ctx.lineTo(size.width, gy);
			}
			ctx.stroke();
			ctx.restore();

			if (!queryResult || queryResult.rowCount === 0) {
				transformRef.current = null;
				return;
			}

			const xArr = queryResult.columnData[config.xColumn];
			const yArr = queryResult.columnData[config.yColumn];
			const axisArr = queryResult.columnData[xColumn];
			if (!xArr || !yArr) {
				transformRef.current = null;
				return;
			}

			const n = queryResult.rowCount;
			const isInSlice = (idx: number): boolean => {
				if (!sliceInfo.isSliced || !axisArr) return true;
				const xv = Number(axisArr[idx]);
				return xv >= sliceInfo.startVal && xv <= sliceInfo.endVal;
			};

			const bounds =
				(activeFitSlice ? computeSpatialBounds(xArr, yArr, n, isInSlice) : null) ??
				computeSpatialBounds(xArr, yArr, n);
			if (!bounds) {
				transformRef.current = null;
				return;
			}

			const padX = clamp(Math.round(size.width * 0.05), 24, 40);
			const padY = clamp(Math.round(size.height * 0.055), 24, 40);
			const spanX = Math.max(bounds.maxX - bounds.minX, 1e-6);
			const spanY = Math.max(bounds.maxY - bounds.minY, 1e-6);
			const baseScale = Math.min(
				Math.max(size.width - padX * 2, 1) / spanX,
				Math.max(size.height - padY * 2, 1) / spanY,
			);
			const transform: ProjectionTransform = {
				minX: bounds.minX,
				minY: bounds.minY,
				baseScale,
				baseOffsetX: (size.width - spanX * baseScale) / 2,
				baseOffsetY: (size.height - spanY * baseScale) / 2,
				zoom: mapView.zoom,
				panX: mapView.panX,
				panY: mapView.panY,
				width: size.width,
				height: size.height,
			};
			transformRef.current = transform;

			const colorArr = activeColorOption
				? queryResult.columnData[activeColorOption.column]
				: undefined;
			const flagArr = config.flagColumn
				? queryResult.columnData[config.flagColumn]
				: undefined;
			const stride = n > 12000 ? Math.ceil(n / 8000) : 1;

			ctx.save();
			const baseStarted = tracePolyline(ctx, xArr, yArr, n, stride, transform);
			if (config.closedLoop && baseStarted && n > 2) {
				const gap = Math.hypot(
					Number(xArr[n - 1]) - Number(xArr[0]),
					Number(yArr[n - 1]) - Number(yArr[0]),
				);
				if (gap < Math.max(spanX, spanY) * 0.08) ctx.closePath();
			}
			ctx.strokeStyle = sliceInfo.isSliced
				? isDark
					? "rgba(51, 65, 85, 0.45)"
					: "rgba(148, 163, 184, 0.45)"
				: isDark
					? "rgba(30, 41, 59, 0.85)"
					: "rgba(203, 213, 225, 0.9)";
			ctx.lineWidth = sliceInfo.isSliced ? 5 : 8;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			ctx.stroke();

			if (sliceInfo.isSliced && tracePolyline(ctx, xArr, yArr, n, stride, transform, isInSlice)) {
				ctx.strokeStyle = isDark ? "rgba(15, 23, 42, 0.9)" : "rgba(226, 232, 240, 0.95)";
				ctx.lineWidth = 8.5;
				ctx.stroke();
			}

			// Batch consecutive same-color segments to keep canvas strokes fast.
			const kind = activeColorOption?.scale ?? "sequential";
			ctx.lineWidth = sliceInfo.isSliced ? 3.75 : 3.25;
			ctx.lineCap = "round";
			let prevPt: { px: number; py: number } | null = null;
			let batchColor = "";
			let batchOpen = false;
			const flushBatch = () => {
				if (batchOpen) {
					ctx.strokeStyle = batchColor;
					ctx.stroke();
					batchOpen = false;
				}
			};
			for (let i = 0; i < n; i += stride) {
				if (!isInSlice(i)) {
					flushBatch();
					prevPt = null;
					continue;
				}
				const vx = Number(xArr[i]);
				const vy = Number(yArr[i]);
				if (!Number.isFinite(vx) || !Number.isFinite(vy)) {
					flushBatch();
					prevPt = null;
					continue;
				}
				const pt = projectPoint(vx, vy, transform);
				if (prevPt) {
					const norm = normalizeValue(
						colorArr ? Number(colorArr[i]) : 0.5,
						scaleBounds.min,
						scaleBounds.max,
					);
					const segColor = interpolateScale(norm, kind, colormap);
					if (segColor !== batchColor) {
						flushBatch();
						batchColor = segColor;
						ctx.beginPath();
						ctx.moveTo(prevPt.px, prevPt.py);
						batchOpen = true;
					}
					ctx.lineTo(pt.px, pt.py);
				}
				prevPt = pt;
			}
			flushBatch();

			if (flagArr) {
				ctx.fillStyle = config.flagColor ?? "#f43f5e";
				const flagStep = Math.max(1, Math.floor(n / 2500));
				for (let i = 0; i < n; i += flagStep) {
					if (Number(flagArr[i]) < 1 || !isInSlice(i)) continue;
					const vx = Number(xArr[i]);
					const vy = Number(yArr[i]);
					if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
					const pt = projectPoint(vx, vy, transform);
					ctx.beginPath();
					ctx.arc(pt.px, pt.py, 2.75, 0, Math.PI * 2);
					ctx.fill();
				}
			}

			const startX = Number(xArr[0]);
			const startY = Number(yArr[0]);
			if (Number.isFinite(startX) && Number.isFinite(startY)) {
				const startPt = projectPoint(startX, startY, transform);
				drawCircle(ctx, startPt.px, startPt.py, 6, isDark ? "#020617" : "#ffffff");
				drawCircle(ctx, startPt.px, startPt.py, 4, isDark ? "#f8fafc" : "#0f172a");
			}

			if (sliceInfo.isSliced && axisArr) {
				let sliceFirst = -1;
				let sliceLast = -1;
				for (let i = 0; i < n; i++) {
					if (isInSlice(i)) {
						if (sliceFirst === -1) sliceFirst = i;
						sliceLast = i;
					}
				}
				const pins: Array<[number, string, string]> = [
					[sliceFirst, "S", "#10b981"],
					[sliceLast, "E", accentColor],
				];
				for (const [idx, label, color] of pins) {
					if (idx < 0) continue;
					const px = Number(xArr[idx]);
					const py = Number(yArr[idx]);
					if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
					const p = projectPoint(px, py, transform);
					drawPinBadge(ctx, p.px, p.py, label, color, isDark);
				}
			}

			ctx.restore();
			renderOverlay(lastHoverIdxRef.current);
		}, [
			queryResult,
			size,
			config.xColumn,
			config.yColumn,
			config.closedLoop,
			config.flagColumn,
			config.flagColor,
			xColumn,
			accentColor,
			activeColorOption,
			scaleBounds,
			sliceInfo,
			activeFitSlice,
			mapView,
			colormap,
			theme,
			isOpen,
			renderOverlay,
		]);

		useEffect(() => {
			renderOverlay(lastHoverIdxRef.current);
		}, [renderOverlay]);

		useImperativeHandle(
			ref,
			() => ({
				setHoverIndex(index: number | null) {
					if (index === lastHoverIdxRef.current) return;
					lastHoverIdxRef.current = index;
					renderOverlay(index);
				},
			}),
			[renderOverlay],
		);

		const findNearestTrackIndex = useCallback(
			(px: number, py: number, maxDistPx = 32): number | null => {
				const transform = transformRef.current;
				if (!transform || !queryResult || queryResult.rowCount === 0) return null;
				const xArr = queryResult.columnData[config.xColumn];
				const yArr = queryResult.columnData[config.yColumn];
				if (!xArr || !yArr) return null;

				const { worldX, worldY } = unprojectPoint(px, py, transform);
				let bestIdx = -1;
				let bestDistSq = Number.POSITIVE_INFINITY;
				for (let i = 0; i < queryResult.rowCount; i++) {
					const vx = Number(xArr[i]);
					const vy = Number(yArr[i]);
					if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
					const dSq = (vx - worldX) ** 2 + (vy - worldY) ** 2;
					if (dSq < bestDistSq) {
						bestDistSq = dSq;
						bestIdx = i;
					}
				}
				const effectiveScale = transform.baseScale * transform.zoom;
				return bestIdx >= 0 &&
					bestDistSq * effectiveScale * effectiveScale <= maxDistPx ** 2
					? bestIdx
					: null;
			},
			[queryResult, config.xColumn, config.yColumn],
		);

		const handlePointerDown = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
				if (e.button !== 0) return;
				e.currentTarget.setPointerCapture(e.pointerId);
				suppressNextClickRef.current = false;
				panDragRef.current = {
					startClientX: e.clientX,
					startClientY: e.clientY,
					initPanX: mapView.panX,
					initPanY: mapView.panY,
					moved: false,
				};
			},
			[mapView.panX, mapView.panY],
		);

		const handlePointerMove = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
				const drag = panDragRef.current;
				if (drag) {
					const dx = e.clientX - drag.startClientX;
					const dy = e.clientY - drag.startClientY;
					if (drag.moved || Math.hypot(dx, dy) > 4) {
						drag.moved = true;
						suppressNextClickRef.current = true;
						setMapView((prev) => ({
							...prev,
							panX: drag.initPanX + dx,
							panY: drag.initPanY + dy,
						}));
						return;
					}
				}

				if (isPlaying) return;
				const container = containerRef.current;
				if (!container) return;
				const rect = container.getBoundingClientRect();
				const px = e.clientX - rect.left;
				const py = e.clientY - rect.top;

				if (rafHoverRef.current !== null) {
					window.cancelAnimationFrame(rafHoverRef.current);
				}
				rafHoverRef.current = window.requestAnimationFrame(() => {
					rafHoverRef.current = null;
					const matchedIdx = findNearestTrackIndex(px, py, 32);
					if (matchedIdx !== lastHoverIdxRef.current) {
						lastHoverIdxRef.current = matchedIdx;
						renderOverlay(matchedIdx);
						onHoverIndex?.(matchedIdx);
					}
				});
			},
			[isPlaying, findNearestTrackIndex, renderOverlay, onHoverIndex],
		);

		const handlePointerUp = useCallback((e: PointerEvent<HTMLDivElement>) => {
			panDragRef.current = null;
			if (e.currentTarget.hasPointerCapture(e.pointerId)) {
				e.currentTarget.releasePointerCapture(e.pointerId);
			}
		}, []);

		const handlePointerLeave = useCallback(() => {
			if (panDragRef.current || isPlaying) return;
			if (rafHoverRef.current !== null) {
				window.cancelAnimationFrame(rafHoverRef.current);
				rafHoverRef.current = null;
			}
			lastHoverIdxRef.current = null;
			renderOverlay(null);
			onHoverIndex?.(null);
		}, [isPlaying, renderOverlay, onHoverIndex]);

		const handleCanvasClick = useCallback(
			(e: MouseEvent<HTMLDivElement>) => {
				if (suppressNextClickRef.current) {
					suppressNextClickRef.current = false;
					return;
				}
				if (e.detail > 1 || !containerRef.current || !queryResult || queryResult.rowCount === 0) {
					return;
				}
				const rect = containerRef.current.getBoundingClientRect();
				const matchedIdx = findNearestTrackIndex(
					e.clientX - rect.left,
					e.clientY - rect.top,
					36,
				);
				if (matchedIdx === null) return;
				if (pendingStartIdx === null) {
					setPendingStartIdx(matchedIdx);
					return;
				}

				const axisArr = queryResult.columnData[xColumn];
				const x1 = axisArr ? Number(axisArr[pendingStartIdx]) : Number.NaN;
				const x2 = axisArr ? Number(axisArr[matchedIdx]) : Number.NaN;
				setPendingStartIdx(null);
				if (!Number.isFinite(x1) || !Number.isFinite(x2)) return;
				onChangeSlice?.(rangeToSliceWindow(x1, x2, sliceInfo.xMin, sliceInfo.xMax));
			},
			[
				queryResult,
				findNearestTrackIndex,
				pendingStartIdx,
				xColumn,
				sliceInfo.xMin,
				sliceInfo.xMax,
				onChangeSlice,
			],
		);

		const handleDoubleClick = useCallback(() => {
			setPendingStartIdx(null);
			setMapView(DEFAULT_VIEWPORT);
			setFitSlice(false);
			onChangeSlice?.(FULL_SLICE);
		}, [onChangeSlice]);

		const handleZoomButton = (factor: number) => {
			setMapView((prev) => {
				const nextZoom = clamp(prev.zoom * factor, 1, 16);
				if (nextZoom <= 1.001) return DEFAULT_VIEWPORT;
				const ratio = nextZoom / prev.zoom;
				return { zoom: nextZoom, panX: prev.panX * ratio, panY: prev.panY * ratio };
			});
		};

		const isViewModified =
			mapView.zoom > 1.01 ||
			Math.abs(mapView.panX) > 1 ||
			Math.abs(mapView.panY) > 1 ||
			activeFitSlice ||
			sliceInfo.isSliced ||
			pendingStartIdx !== null;

		return (
			<CollapsiblePanel
				titleId="spatial-section-title"
				eyebrow="Spatial View"
				title={config.title}
				icon={MapPin}
				accentColor={accentColor}
				isOpen={isOpen}
				onToggleOpen={onToggleOpen}
				toggleLabel="spatial view"
				headerTitleAttr={config.description}
				actions={
					isOpen && (
						<>
							{config.flagLabel && flaggedCount > 0 && (
								<button
									type="button"
									onClick={onOpenAlerts}
									title={`Categorize and explain ${flaggedCount.toLocaleString()} ${config.flagLabel}`}
									aria-label={`Inspect ${flaggedCount.toLocaleString()} ${config.flagLabel}`}
									className="inline-flex items-center gap-1 rounded border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-rose-700 dark:text-rose-300 hover:border-rose-400/60 hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/60 transition-colors cursor-pointer"
								>
									<span
										className="h-1.5 w-1.5 rounded-full shrink-0"
										style={{ backgroundColor: config.flagColor ?? "#f43f5e" }}
									/>
									<span>
										{flaggedCount.toLocaleString()} {config.flagLabel}
									</span>
									<ChevronRight className="h-2.5 w-2.5 opacity-75 shrink-0" />
								</button>
							)}
							<label className="flex items-center gap-1.5 text-[11px] text-slate-400">
								<span className="hidden lg:inline font-medium">Color</span>
								<select
									value={activeColorOption?.column ?? ""}
									onChange={(e) => setSelectedColorCol(e.target.value)}
									aria-label="Color spatial trajectory by metric"
									className="rounded border border-slate-700/80 bg-slate-950 px-2 py-0.5 text-[11px] font-mono text-slate-100 focus:border-cyan-500/60 focus:outline-none cursor-pointer"
								>
									{config.colorOptions.map((opt) => (
										<option key={opt.column} value={opt.column}>
											{opt.label} ({opt.unit})
										</option>
									))}
								</select>
							</label>
						</>
					)
				}
			>
				<div className="shrink-0 border-b border-slate-800/70 bg-slate-900/35 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 select-none">
					<div className="flex flex-wrap items-center gap-1.5">
						<div className="inline-flex items-center rounded-md border border-slate-800 bg-slate-950/90 overflow-hidden">
							<button
								type="button"
								onClick={() => handleZoomButton(1 / 1.35)}
								disabled={mapView.zoom <= 1.01}
								title="Zoom out map"
								aria-label="Zoom out map"
								className="p-1 text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:text-slate-600 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
							>
								<ZoomOut className="h-3.5 w-3.5" />
							</button>
							<button
								type="button"
								onClick={() => handleZoomButton(1.35)}
								disabled={mapView.zoom >= 15.9}
								title="Zoom in map"
								aria-label="Zoom in map"
								className="p-1 text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:text-slate-600 disabled:hover:bg-transparent border-l border-slate-800 cursor-pointer disabled:cursor-not-allowed"
							>
								<ZoomIn className="h-3.5 w-3.5" />
							</button>
						</div>

						{mapView.zoom > 1.01 && (
							<span className="rounded border border-slate-800 bg-slate-950/90 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-300">
								{mapView.zoom.toFixed(1)}×
							</span>
						)}

						{sliceInfo.isSliced && (
							<button
								type="button"
								onClick={() => {
									setFitSlice((f) => !f);
									setMapView(DEFAULT_VIEWPORT);
								}}
								title="Frame map tightly around the active slice"
								className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
									activeFitSlice
										? "border-cyan-500/50 bg-cyan-500/20 text-cyan-700 dark:text-cyan-200"
										: "border-slate-800 bg-slate-950/90 text-slate-300 hover:border-slate-700 hover:text-slate-100"
								}`}
							>
								<Focus className="h-3 w-3" />
								<span>{activeFitSlice ? "Full Track" : "Fit Slice"}</span>
							</button>
						)}

						{pendingStartIdx !== null && (
							<button
								type="button"
								onClick={() => setPendingStartIdx(null)}
								title="Cancel click-to-slice start point (Esc)"
								className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
							>
								<X className="h-3 w-3" />
								<span>Cancel Start</span>
							</button>
						)}

						<button
							type="button"
							disabled={!isViewModified}
							onClick={handleDoubleClick}
							title="Reset map zoom, pan, and slice (or double-click map)"
							className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors ${
								isViewModified
									? "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 cursor-pointer"
									: "border-slate-800/60 bg-slate-950/40 text-slate-600 cursor-not-allowed"
							}`}
						>
							<RotateCcw className="h-2.5 w-2.5" />
							<span>Reset</span>
						</button>
					</div>

					<div
						ref={hudRef}
						data-active="false"
						className="min-w-0 max-w-full truncate rounded border border-slate-800/90 bg-slate-950/80 px-2 py-0.5 text-[10px] font-mono tabular-nums text-slate-400 data-[active=true]:border-slate-700 data-[active=true]:text-slate-100 transition-colors"
					>
						Click start & end to slice · Drag to pan · Double-click to reset
					</div>
				</div>

				<div
					ref={containerRef}
					onPointerDown={handlePointerDown}
					onPointerMove={handlePointerMove}
					onPointerUp={handlePointerUp}
					onPointerCancel={handlePointerUp}
					onPointerLeave={handlePointerLeave}
					onClick={handleCanvasClick}
					onDoubleClick={handleDoubleClick}
					className="relative flex-1 min-h-0 cursor-crosshair bg-slate-950/50 select-none touch-none"
				>
					<canvas ref={baseCanvasRef} className="absolute inset-0 h-full w-full block" />
					<canvas
						ref={overlayCanvasRef}
						className="absolute inset-0 h-full w-full block pointer-events-none"
					/>
					{(!queryResult || queryResult.rowCount === 0 || isLoading) && (
						<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/40">
							<span className="rounded-lg border border-slate-800 bg-slate-950/90 px-3 py-1.5 text-xs font-mono text-slate-400">
								{isLoading ? "Running DuckDB query..." : "No spatial rows"}
							</span>
						</div>
					)}
				</div>

				{queryResult && queryResult.rowCount > 0 && (
					<div className="shrink-0 border-t border-slate-800/70 bg-slate-900/35 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 select-none">
						{activeColorOption ? (
							<div className="flex items-center gap-2 text-[10px] font-mono tabular-nums text-slate-300">
								<span className="text-slate-400">{activeColorOption.label}:</span>
								<span>{scaleBounds.min.toFixed(1)}</span>
								<div
									className="h-1.5 w-20 rounded-full"
									style={{
										background: buildLegendGradient(activeColorOption.scale, colormap),
									}}
								/>
								<span>
									{scaleBounds.max.toFixed(1)} {activeColorOption.unit}
								</span>
							</div>
						) : (
							<span />
						)}

						<div className="flex items-center gap-3 text-[10px] font-mono text-slate-400">
							<span className="inline-flex items-center gap-1.5">
								<span className="h-2 w-2 rounded-full bg-slate-100 ring-2 ring-slate-950" />
								Start
							</span>
							{config.flagLabel && (
								<span className="inline-flex items-center gap-1.5">
									<span
										className="h-2 w-2 rounded-full"
										style={{ backgroundColor: config.flagColor ?? "#f43f5e" }}
									/>
									{config.flagLabel}
								</span>
							)}
						</div>
					</div>
				)}
			</CollapsiblePanel>
		);
	},
);
