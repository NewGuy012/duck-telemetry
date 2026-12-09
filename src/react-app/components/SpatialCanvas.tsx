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
} from "./icons";
import type {
	QueryResult,
	ScatterConfig,
	SpatialColorOption,
	SpatialConfig,
	TelemetryColumn,
	ThemeMode,
} from "../types/telemetry";
import {
	buildLegendGradient,
	computeScaleBounds,
	type ColormapPreset,
} from "../utils/colorScales";
import {
	clamp,
	countFlaggedRows,
	FULL_SLICE,
	getAxisBounds,
	isSliceActive,
	rangeToSliceWindow,
	sliceWindowToRange,
	type SliceWindow,
} from "../utils/slice";
import { CollapsiblePanel } from "./CollapsiblePanel";
import {
	PhaseSpaceCanvas,
	type PhaseSpaceCanvasHandle,
} from "./PhaseSpaceCanvas";
import {
	computeBounds2D,
	drawCanvasPill,
	drawCircle,
	drawColoredTrack,
	drawGrid2D,
	drawReticle,
	resetCanvasCtx,
	sizeCanvasPair,
	useElementSize,
	useEscapeKey,
	useRafSchedule,
} from "./uiHelpers";

export interface SpatialCanvasHandle {
	setHoverIndex: (index: number | null) => void;
}

export type SpatialViewMode = "trajectory" | "envelope" | "split";

interface SpatialCanvasProps {
	config: SpatialConfig;
	scatterConfig?: ScatterConfig;
	extraColorOptions?: SpatialColorOption[];
	params?: Record<string, number>;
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
const VIEW_MODES: ReadonlyArray<{ id: SpatialViewMode; label: string }> = [
	{ id: "trajectory", label: "Trajectory" },
	{ id: "envelope", label: "Envelope" },
	{ id: "split", label: "Split" },
];

function projectPoint(x: number, y: number, t: ProjectionTransform): { px: number; py: number } {
	const bx = t.baseOffsetX + (x - t.minX) * t.baseScale;
	const by = t.height - (t.baseOffsetY + (y - t.minY) * t.baseScale);
	const cx = t.width / 2;
	const cy = t.height / 2;
	return { px: cx + (bx - cx) * t.zoom + t.panX, py: cy + (by - cy) * t.zoom + t.panY };
}

function unprojectPoint(px: number, py: number, t: ProjectionTransform): { worldX: number; worldY: number } {
	const cx = t.width / 2;
	const cy = t.height / 2;
	const bx = cx + (px - t.panX - cx) / t.zoom;
	const by = cy + (py - t.panY - cy) / t.zoom;
	return {
		worldX: t.minX + (bx - t.baseOffsetX) / t.baseScale,
		worldY: t.minY + (t.height - by - t.baseOffsetY) / t.baseScale,
	};
}

function drawPinBadge(
	ctx: CanvasRenderingContext2D,
	px: number,
	py: number,
	label: string,
	color: string,
	isDark: boolean,
): void {
	ctx.save();
	drawCircle(ctx, px, py, 6.5, isDark ? "#0b101b" : "#ffffff", color, 2);
	drawCircle(ctx, px, py, 2.5, color);
	drawCanvasPill(ctx, px, py - 22, label, {
		fill: isDark ? "rgba(11, 16, 27, 0.94)" : "rgba(255, 255, 255, 0.95)",
		stroke: color,
		textColor: isDark ? "#ffffff" : "#090d14",
		align: "center",
	});
	ctx.restore();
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
		if (include && !include(i)) { started = false; continue; }
		const vx = Number(xArr[i]);
		const vy = Number(yArr[i]);
		if (!Number.isFinite(vx) || !Number.isFinite(vy)) { started = false; continue; }
		const pt = projectPoint(vx, vy, t);
		if (!started) { ctx.moveTo(pt.px, pt.py); started = true; }
		else ctx.lineTo(pt.px, pt.py);
	}
	return started;
}

export const SpatialCanvas = forwardRef<SpatialCanvasHandle, SpatialCanvasProps>(
	function SpatialCanvas(
		{
			config,
			scatterConfig,
			extraColorOptions = [],
			params,
			xColumn,
			xLabel,
			xUnit,
			accentColor,
			queryResult,
			sliceWindow,
			colormap = "mission",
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
		const phaseRef = useRef<PhaseSpaceCanvasHandle | null>(null);
		const hudRef = useRef<HTMLDivElement | null>(null);
		const transformRef = useRef<ProjectionTransform | null>(null);
		const lastHoverIdxRef = useRef<number | null>(null);
		const mapViewRef = useRef<MapViewport>(DEFAULT_VIEWPORT);
		const panDragRef = useRef<{
			startClientX: number;
			startClientY: number;
			initPanX: number;
			initPanY: number;
			moved: boolean;
		} | null>(null);
		const suppressNextClickRef = useRef(false);
		const rafHover = useRafSchedule();

		const [selectedColorCol, setSelectedColorCol] = useState(config.defaultColorColumn);
		const [viewMode, setViewMode] = useState<SpatialViewMode>("trajectory");
		const [mapView, setMapView] = useState<MapViewport>(DEFAULT_VIEWPORT);
		const [fitSlice, setFitSlice] = useState(false);
		const [pendingStartIdx, setPendingStartIdx] = useState<number | null>(null);

		const effectiveViewMode: SpatialViewMode = scatterConfig ? viewMode : "trajectory";
		const showTrajectory = effectiveViewMode !== "envelope";
		const showEnvelope = Boolean(scatterConfig && effectiveViewMode !== "trajectory");
		const size = useElementSize(containerRef, isOpen && showTrajectory);

		useEffect(() => { mapViewRef.current = mapView; }, [mapView]);

		const allColorOptions = useMemo(
			() => [...config.colorOptions, ...extraColorOptions],
			[config.colorOptions, extraColorOptions],
		);

		const activeColorOption = useMemo(
			() => allColorOptions.find((o) => o.column === selectedColorCol) ?? allColorOptions[0],
			[allColorOptions, selectedColorCol],
		);

		const cancelPendingStart = useCallback(() => setPendingStartIdx(null), []);
		useEscapeKey(pendingStartIdx !== null, cancelPendingStart);

		const sliceInfo = useMemo(() => {
			const sliced = isSliceActive(sliceWindow);
			if (!queryResult || queryResult.rowCount === 0) {
				return { isSliced: false, xMin: 0, xMax: 100, startVal: 0, endVal: 0 };
			}
			const { xMin, xMax } = getAxisBounds(queryResult.columnData[xColumn], queryResult.rowCount);
			return { isSliced: sliced, xMin, xMax, ...sliceWindowToRange(sliceWindow, xMin, xMax) };
		}, [queryResult, xColumn, sliceWindow]);

		const activeFitSlice = fitSlice && sliceInfo.isSliced;

		useEffect(() => {
			if (!isOpen || !showTrajectory) return;
			const el = containerRef.current;
			if (!el) return;
			const handleWheel = (e: WheelEvent) => {
				const prev = mapViewRef.current;
				if (e.deltaY > 0 && prev.zoom <= 1.01) return;
				e.preventDefault();
				const rect = el.getBoundingClientRect();
				const mx = e.clientX - rect.left;
				const my = e.clientY - rect.top;
				const nextZoom = clamp(prev.zoom * (e.deltaY < 0 ? 1.18 : 1 / 1.18), 1, 16);
				const next = nextZoom <= 1.001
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
		}, [isOpen, showTrajectory]);

		const scaleBounds = useMemo(() => {
			if (!queryResult || !activeColorOption) return { min: 0, max: 1 };
			const col = queryResult.columnData[activeColorOption.column];
			return col ? computeScaleBounds(col, activeColorOption.scale) : { min: 0, max: 1 };
		}, [queryResult, activeColorOption]);

		const flaggedCount = useMemo(() => {
			if (!queryResult || !config.flagColumn) return 0;
			return countFlaggedRows(
				queryResult.columnData[config.flagColumn],
				queryResult.columnData[xColumn],
				queryResult.rowCount,
				sliceInfo.isSliced ? { startVal: sliceInfo.startVal, endVal: sliceInfo.endVal } : undefined,
			);
		}, [queryResult, config.flagColumn, xColumn, sliceInfo]);

		const renderOverlay = useCallback(
			(hoverIdx: number | null) => {
				const transform = transformRef.current;
				const hud = hudRef.current;
				if (!transform) return;
				const ctx = resetCanvasCtx(overlayCanvasRef.current, transform.width, transform.height);
				if (!ctx) return;

				const xArr = queryResult?.columnData[config.xColumn];
				const yArr = queryResult?.columnData[config.yColumn];
				const axisArr = queryResult?.columnData[xColumn];
				const isDark = theme === "dark";

				if (pendingStartIdx !== null && queryResult && xArr && yArr && pendingStartIdx >= 0 && pendingStartIdx < queryResult.rowCount) {
					if (hoverIdx !== null && axisArr && hoverIdx >= 0 && hoverIdx < queryResult.rowCount) {
						const lo = Math.min(Number(axisArr[pendingStartIdx]), Number(axisArr[hoverIdx]));
						const hi = Math.max(Number(axisArr[pendingStartIdx]), Number(axisArr[hoverIdx]));
						const stride = queryResult.rowCount > 12000 ? Math.ceil(queryResult.rowCount / 6000) : 1;
						ctx.save();
						if (tracePolyline(ctx, xArr, yArr, queryResult.rowCount, stride, transform, (i) => {
							const ax = Number(axisArr[i]);
							return ax >= lo && ax <= hi;
						})) {
							ctx.strokeStyle = "#34d399";
							ctx.lineWidth = 4;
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

				if (hoverIdx === null || !queryResult || !xArr || !yArr || hoverIdx < 0 || hoverIdx >= queryResult.rowCount) {
					if (hud) {
						hud.textContent = pendingStartIdx !== null && axisArr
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
				drawReticle(ctx, pt.px, pt.py, accentColor, isDark);
				ctx.restore();

				if (hud) {
					const axisNum = Number(axisArr?.[hoverIdx]);
					if (pendingStartIdx !== null && axisArr) {
						const startNum = Number(axisArr[pendingStartIdx]);
						hud.textContent = `Slice: ${Math.min(startNum, axisNum).toFixed(1)}–${Math.max(startNum, axisNum).toFixed(1)} ${xUnit} (click to apply)`;
						hud.dataset.active = "true";
						return;
					}
					const metricNum = Number(activeColorOption ? queryResult.columnData[activeColorOption.column]?.[hoverIdx] : undefined);
					const axisLabel = Number.isFinite(axisNum) ? `${xLabel}: ${axisNum.toFixed(1)} ${xUnit}` : "";
					const metricLabel = activeColorOption && Number.isFinite(metricNum) ? `${activeColorOption.label}: ${metricNum.toFixed(2)} ${activeColorOption.unit}` : "";
					hud.textContent = metricLabel ? `${axisLabel} · ${metricLabel}` : axisLabel;
					hud.dataset.active = "true";
				}
			},
			[queryResult, config.xColumn, config.yColumn, xColumn, xLabel, xUnit, accentColor, activeColorOption, pendingStartIdx, theme],
		);

		const renderOverlayRef = useRef(renderOverlay);

		useEffect(() => {
			if (!isOpen || !showTrajectory) return;
			const canvas = baseCanvasRef.current;
			const overlay = overlayCanvasRef.current;
			if (!canvas || !overlay || size.width <= 0 || size.height <= 0) return;

			const dpr = sizeCanvasPair(canvas, overlay, size.width, size.height);
			const ctx = canvas.getContext("2d");
			if (!ctx) return;
			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, size.width, size.height);

			const isDark = theme === "dark";
			drawGrid2D(ctx, size.width, size.height, isDark);

			const xArr = queryResult?.columnData[config.xColumn];
			const yArr = queryResult?.columnData[config.yColumn];
			const axisArr = queryResult?.columnData[xColumn];
			if (!queryResult || queryResult.rowCount === 0 || !xArr || !yArr) {
				transformRef.current = null;
				return;
			}

			const n = queryResult.rowCount;
			const isInSlice = (idx: number) => {
				if (!sliceInfo.isSliced || !axisArr) return true;
				const xv = Number(axisArr[idx]);
				return xv >= sliceInfo.startVal && xv <= sliceInfo.endVal;
			};

			const bounds = (activeFitSlice ? computeBounds2D(xArr, yArr, n, isInSlice) : null) ?? computeBounds2D(xArr, yArr, n);
			if (!bounds) { transformRef.current = null; return; }

			const padX = clamp(Math.round(size.width * 0.05), 22, 36);
			const padY = clamp(Math.round(size.height * 0.06), 22, 36);
			const spanX = Math.max(bounds.maxX - bounds.minX, 1e-6);
			const spanY = Math.max(bounds.maxY - bounds.minY, 1e-6);
			const baseScale = Math.min(Math.max(size.width - padX * 2, 1) / spanX, Math.max(size.height - padY * 2, 1) / spanY);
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

			const stride = n > 12000 ? Math.ceil(n / 8000) : 1;
			ctx.save();
			const baseStarted = tracePolyline(ctx, xArr, yArr, n, stride, transform);
			if (config.closedLoop && baseStarted && n > 2) {
				const gap = Math.hypot(Number(xArr[n - 1]) - Number(xArr[0]), Number(yArr[n - 1]) - Number(yArr[0]));
				if (gap < Math.max(spanX, spanY) * 0.08) ctx.closePath();
			}
			ctx.strokeStyle = sliceInfo.isSliced
				? isDark ? "rgba(148,163,184,0.34)" : "rgba(148,163,184,0.45)"
				: isDark ? "rgba(148,163,184,0.16)" : "rgba(203,213,225,0.9)";
			ctx.lineWidth = sliceInfo.isSliced ? 4.5 : 7;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			ctx.stroke();

			if (sliceInfo.isSliced && tracePolyline(ctx, xArr, yArr, n, stride, transform, isInSlice)) {
				ctx.strokeStyle = isDark ? "rgba(11,16,27,0.95)" : "rgba(226,232,240,0.95)";
				ctx.lineWidth = 7.5;
				ctx.stroke();
			}

			drawColoredTrack(
				ctx,
				xArr,
				yArr,
				activeColorOption ? queryResult.columnData[activeColorOption.column] : undefined,
				n,
				stride,
				(vx, vy) => projectPoint(vx, vy, transform),
				{
					min: scaleBounds.min,
					max: scaleBounds.max,
					kind: activeColorOption?.scale ?? "sequential",
					colormap,
					lineWidth: sliceInfo.isSliced ? 3.5 : 3.0,
					include: isInSlice,
				},
			);

			const flagArr = config.flagColumn ? queryResult.columnData[config.flagColumn] : undefined;
			if (flagArr) {
				ctx.fillStyle = config.flagColor ?? "#ef4444";
				const flagStep = Math.max(1, Math.floor(n / 2500));
				for (let i = 0; i < n; i += flagStep) {
					if (Number(flagArr[i]) < 1 || !isInSlice(i)) continue;
					const vx = Number(xArr[i]);
					const vy = Number(yArr[i]);
					if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
					const pt = projectPoint(vx, vy, transform);
					drawCircle(ctx, pt.px, pt.py, 2.5, config.flagColor ?? "#ef4444");
				}
			}

			const startX = Number(xArr[0]);
			const startY = Number(yArr[0]);
			if (Number.isFinite(startX) && Number.isFinite(startY)) {
				const startPt = projectPoint(startX, startY, transform);
				drawCircle(ctx, startPt.px, startPt.py, 5.5, isDark ? "#0b101b" : "#ffffff");
				drawCircle(ctx, startPt.px, startPt.py, 3.5, isDark ? "#ffffff" : "#090d14");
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
				for (const [idx, label, color] of [[sliceFirst, "S", "#10b981"], [sliceLast, "E", accentColor]] as const) {
					if (idx < 0) continue;
					const px = Number(xArr[idx]);
					const py = Number(yArr[idx]);
					if (Number.isFinite(px) && Number.isFinite(py)) {
						const p = projectPoint(px, py, transform);
						drawPinBadge(ctx, p.px, p.py, label, color, isDark);
					}
				}
			}
			ctx.restore();
			renderOverlayRef.current(lastHoverIdxRef.current);
		}, [queryResult, size, config, xColumn, accentColor, activeColorOption, scaleBounds, sliceInfo, activeFitSlice, mapView, colormap, theme, isOpen, showTrajectory]);

		useEffect(() => {
			renderOverlayRef.current = renderOverlay;
			renderOverlay(lastHoverIdxRef.current);
		}, [renderOverlay]);

		useImperativeHandle(
			ref,
			() => ({
				setHoverIndex(index: number | null) {
					if (index === lastHoverIdxRef.current) return;
					lastHoverIdxRef.current = index;
					renderOverlay(index);
					phaseRef.current?.setHoverIndex(index);
				},
			}),
			[renderOverlay],
		);

		const findNearestTrackIndex = useCallback(
			(px: number, py: number, maxDistPx = 32): number | null => {
				const transform = transformRef.current;
				const xArr = queryResult?.columnData[config.xColumn];
				const yArr = queryResult?.columnData[config.yColumn];
				if (!transform || !queryResult || !xArr || !yArr || queryResult.rowCount === 0) return null;
				const { worldX, worldY } = unprojectPoint(px, py, transform);
				let bestIdx = -1;
				let bestDistSq = Number.POSITIVE_INFINITY;
				for (let i = 0; i < queryResult.rowCount; i++) {
					const vx = Number(xArr[i]);
					const vy = Number(yArr[i]);
					if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
					const dSq = (vx - worldX) ** 2 + (vy - worldY) ** 2;
					if (dSq < bestDistSq) { bestDistSq = dSq; bestIdx = i; }
				}
				const effScale = transform.baseScale * transform.zoom;
				return bestIdx >= 0 && bestDistSq * effScale * effScale <= maxDistPx ** 2 ? bestIdx : null;
			},
			[queryResult, config.xColumn, config.yColumn],
		);

		const handlePointerDown = useCallback((e: PointerEvent<HTMLDivElement>) => {
			if (e.button !== 0) return;
			e.currentTarget.setPointerCapture(e.pointerId);
			suppressNextClickRef.current = false;
			panDragRef.current = { startClientX: e.clientX, startClientY: e.clientY, initPanX: mapView.panX, initPanY: mapView.panY, moved: false };
		}, [mapView.panX, mapView.panY]);

		const handlePointerMove = useCallback((e: PointerEvent<HTMLDivElement>) => {
			const drag = panDragRef.current;
			if (drag) {
				const dx = e.clientX - drag.startClientX;
				const dy = e.clientY - drag.startClientY;
				if (drag.moved || Math.hypot(dx, dy) > 4) {
					drag.moved = true;
					suppressNextClickRef.current = true;
					setMapView((prev) => ({ ...prev, panX: drag.initPanX + dx, panY: drag.initPanY + dy }));
					return;
				}
			}
			if (isPlaying || !containerRef.current) return;
			const rect = containerRef.current.getBoundingClientRect();
			const px = e.clientX - rect.left;
			const py = e.clientY - rect.top;
			rafHover.schedule(() => {
				const idx = findNearestTrackIndex(px, py, 32);
				if (idx !== lastHoverIdxRef.current) {
					lastHoverIdxRef.current = idx;
					renderOverlay(idx);
					phaseRef.current?.setHoverIndex(idx);
					onHoverIndex?.(idx);
				}
			});
		}, [isPlaying, rafHover, findNearestTrackIndex, renderOverlay, onHoverIndex]);

		const handlePointerUp = useCallback((e: PointerEvent<HTMLDivElement>) => {
			panDragRef.current = null;
			if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
		}, []);

		const handlePointerLeave = useCallback(() => {
			if (panDragRef.current || isPlaying) return;
			rafHover.cancel();
			lastHoverIdxRef.current = null;
			renderOverlay(null);
			phaseRef.current?.setHoverIndex(null);
			onHoverIndex?.(null);
		}, [isPlaying, rafHover, renderOverlay, onHoverIndex]);

		const handlePhaseHover = useCallback((idx: number | null) => {
			lastHoverIdxRef.current = idx;
			renderOverlay(idx);
			onHoverIndex?.(idx);
		}, [renderOverlay, onHoverIndex]);

		const handleCanvasClick = useCallback((e: MouseEvent<HTMLDivElement>) => {
			if (suppressNextClickRef.current) { suppressNextClickRef.current = false; return; }
			if (e.detail > 1 || !containerRef.current || !queryResult || queryResult.rowCount === 0) return;
			const rect = containerRef.current.getBoundingClientRect();
			const idx = findNearestTrackIndex(e.clientX - rect.left, e.clientY - rect.top, 36);
			if (idx === null) return;
			if (pendingStartIdx === null) { setPendingStartIdx(idx); return; }
			const axisArr = queryResult.columnData[xColumn];
			const x1 = axisArr ? Number(axisArr[pendingStartIdx]) : Number.NaN;
			const x2 = axisArr ? Number(axisArr[idx]) : Number.NaN;
			setPendingStartIdx(null);
			if (Number.isFinite(x1) && Number.isFinite(x2)) {
				onChangeSlice?.(rangeToSliceWindow(x1, x2, sliceInfo.xMin, sliceInfo.xMax));
			}
		}, [queryResult, findNearestTrackIndex, pendingStartIdx, xColumn, sliceInfo.xMin, sliceInfo.xMax, onChangeSlice]);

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
			mapView.zoom > 1.01 || Math.abs(mapView.panX) > 1 || Math.abs(mapView.panY) > 1 ||
			activeFitSlice || sliceInfo.isSliced || pendingStartIdx !== null;
		const hasAlerts = Boolean(config.flagLabel && flaggedCount > 0);

		return (
			<CollapsiblePanel
				titleId="spatial-section-title"
				eyebrow="Spatial View"
				title={effectiveViewMode === "envelope" && scatterConfig ? scatterConfig.title : config.title}
				icon={MapPin}
				accentColor={accentColor}
				isOpen={isOpen}
				onToggleOpen={onToggleOpen}
				toggleLabel="spatial view"
				headerTitleAttr={config.description}
				subHeader={
					isOpen && (scatterConfig || hasAlerts || showTrajectory) && (
						<>
							{scatterConfig && (
								<div className="flex justify-center items-center gap-2">
									<span className="text-[10px] font-mono uppercase tracking-[0.12em] text-slate-400 shrink-0 whitespace-nowrap">
										View:
									</span>
									<div role="group" aria-label="Spatial projection mode" className="inline-flex items-center rounded-xs border border-slate-800 bg-slate-950 p-0.5 text-[10px]">
										{VIEW_MODES.map((m) => (
											<button
												key={m.id}
												type="button"
												aria-pressed={effectiveViewMode === m.id}
												onClick={() => setViewMode(m.id)}
												className={`rounded-xs px-1.5 py-0.5 font-mono uppercase tracking-wider transition-colors cursor-pointer ${
													effectiveViewMode === m.id
														? "bg-slate-800 text-slate-50 font-semibold"
														: "text-slate-400 hover:text-slate-200"
												}`}
											>
												{m.label}
											</button>
										))}
									</div>
								</div>
							)}
							{(hasAlerts || showTrajectory) && (
								<div className="flex flex-wrap items-center justify-start gap-1.5">
									{hasAlerts && (
										<button
											type="button"
											onClick={onOpenAlerts}
											title={`Inspect ${flaggedCount.toLocaleString()} ${config.flagLabel}`}
											className="inline-flex items-center gap-1 rounded-xs border border-rose-500/40 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-rose-700 dark:text-rose-300 hover:bg-rose-500/20 transition-colors cursor-pointer shrink-0"
										>
											<span className="h-1.5 w-1.5 rounded-full shrink-0" style={{ backgroundColor: config.flagColor ?? "#ef4444" }} />
											<span>{flaggedCount.toLocaleString()} {config.flagLabel}</span>
											<ChevronRight className="h-2.5 w-2.5 opacity-75 shrink-0" />
										</button>
									)}
									{showTrajectory && (
										<label className="flex items-center gap-1.5 min-w-0 max-w-full text-[11px] text-slate-400">
											<span className="hidden xl:inline font-mono uppercase text-[10px] tracking-wider shrink-0">Color</span>
											<select
												value={activeColorOption?.column ?? ""}
												onChange={(e) => setSelectedColorCol(e.target.value)}
												aria-label="Color spatial trajectory by metric"
												className="min-w-0 max-w-full rounded-xs border border-slate-700/80 bg-slate-950 px-2 py-0.5 text-[11px] font-mono text-slate-100 focus:border-sky-400/60 focus:outline-none cursor-pointer"
											>
												{allColorOptions.map((opt) => (
													<option key={opt.column} value={opt.column}>
														{opt.label}{opt.unit ? ` (${opt.unit})` : ""}
													</option>
												))}
											</select>
										</label>
									)}
								</div>
							)}
						</>
					)
				}
			>
				{showTrajectory && (
					<div className="shrink-0 border-b border-slate-800/80 bg-slate-900/50 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 select-none">
						<div className="flex flex-wrap items-center gap-1.5">
							<div className="inline-flex items-center rounded-xs border border-slate-800 bg-slate-950 overflow-hidden">
								<button type="button" onClick={() => handleZoomButton(1 / 1.35)} disabled={mapView.zoom <= 1.01} aria-label="Zoom out map" className="p-1 text-slate-300 hover:bg-slate-800 disabled:text-slate-600 cursor-pointer disabled:cursor-not-allowed">
									<ZoomOut className="h-3.5 w-3.5" />
								</button>
								<button type="button" onClick={() => handleZoomButton(1.35)} disabled={mapView.zoom >= 15.9} aria-label="Zoom in map" className="p-1 text-slate-300 hover:bg-slate-800 disabled:text-slate-600 border-l border-slate-800 cursor-pointer disabled:cursor-not-allowed">
									<ZoomIn className="h-3.5 w-3.5" />
								</button>
							</div>
							{mapView.zoom > 1.01 && (
								<span className="rounded-xs border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-[10px] font-mono text-slate-300">{mapView.zoom.toFixed(1)}×</span>
							)}
							{sliceInfo.isSliced && (
								<button
									type="button"
									onClick={() => { setFitSlice((f) => !f); setMapView(DEFAULT_VIEWPORT); }}
									className={`inline-flex items-center gap-1 rounded-xs border px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider transition-colors cursor-pointer ${
										activeFitSlice ? "border-sky-400/50 bg-sky-400/15 text-sky-300" : "border-slate-800 bg-slate-950 text-slate-300 hover:border-slate-700"
									}`}
								>
									<Focus className="h-3 w-3" />
									<span>{activeFitSlice ? "Full" : "Fit Slice"}</span>
								</button>
							)}
							{pendingStartIdx !== null && (
								<button type="button" onClick={() => setPendingStartIdx(null)} className="inline-flex items-center gap-1 rounded-xs border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-mono text-emerald-300 cursor-pointer">
									<X className="h-3 w-3" />
									<span>Cancel</span>
								</button>
							)}
							<button
								type="button"
								disabled={!isViewModified}
								onClick={handleDoubleClick}
								className={`inline-flex items-center gap-1 rounded-xs border px-2 py-0.5 text-[10px] font-mono uppercase tracking-wider transition-colors ${
									isViewModified ? "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 cursor-pointer" : "border-slate-800/60 bg-slate-950/40 text-slate-600 cursor-not-allowed"
								}`}
							>
								<RotateCcw className="h-2.5 w-2.5" />
								<span>Reset</span>
							</button>
						</div>
						<div ref={hudRef} data-active="false" className="min-w-0 max-w-full truncate rounded-xs border border-slate-800 bg-slate-950 px-2 py-0.5 text-[10px] font-mono tabular-nums text-slate-400 data-[active=true]:border-slate-700 data-[active=true]:text-slate-100">
							Click start &amp; end to slice · Drag to pan · Double-click to reset
						</div>
					</div>
				)}

				<div className={`relative flex-1 min-h-0 flex ${effectiveViewMode === "split" ? "flex-col xl:flex-row divide-y xl:divide-y-0 xl:divide-x divide-slate-800" : "flex-col"}`}>
					{showTrajectory && (
						<div
							ref={containerRef}
							onPointerDown={handlePointerDown}
							onPointerMove={handlePointerMove}
							onPointerUp={handlePointerUp}
							onPointerCancel={handlePointerUp}
							onPointerLeave={handlePointerLeave}
							onClick={handleCanvasClick}
							onDoubleClick={handleDoubleClick}
							className="relative flex-1 min-h-0 cursor-crosshair bg-slate-950/60 select-none touch-none"
						>
							<canvas ref={baseCanvasRef} className="absolute inset-0 h-full w-full block" />
							<canvas ref={overlayCanvasRef} className="absolute inset-0 h-full w-full block pointer-events-none" />
						</div>
					)}

					{showEnvelope && scatterConfig && (
						<PhaseSpaceCanvas
							ref={phaseRef}
							config={scatterConfig}
							xColumn={xColumn}
							accentColor={accentColor}
							queryResult={queryResult}
							sliceWindow={sliceWindow}
							params={params}
							colormap={colormap}
							theme={theme}
							isPlaying={isPlaying}
							isOpen={isOpen && showEnvelope}
							onHoverIndex={handlePhaseHover}
						/>
					)}

					{(!queryResult || queryResult.rowCount === 0 || isLoading) && (
						<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/50">
							<span className="rounded-xs border border-slate-800 bg-slate-950 px-3 py-1.5 text-xs font-mono uppercase tracking-wider text-slate-400">
								{isLoading ? "Executing DuckDB SQL..." : "No spatial rows"}
							</span>
						</div>
					)}
				</div>

				{queryResult && queryResult.rowCount > 0 && showTrajectory && (
					<div className="shrink-0 border-t border-slate-800/80 bg-slate-900/50 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 select-none">
						{activeColorOption ? (
							<div className="flex items-center gap-2 text-[10px] font-mono tabular-nums text-slate-300">
								<span className="text-slate-400 uppercase tracking-wider">{activeColorOption.label}:</span>
								<span>{scaleBounds.min.toFixed(1)}</span>
								<div className="h-1.5 w-20 rounded-xs" style={{ background: buildLegendGradient(activeColorOption.scale, colormap) }} />
								<span>{scaleBounds.max.toFixed(1)} {activeColorOption.unit}</span>
							</div>
						) : <span />}
						<div className="flex items-center gap-3 text-[10px] font-mono uppercase tracking-wider text-slate-400">
							<span className="inline-flex items-center gap-1.5">
								<span className="h-2 w-2 rounded-full bg-slate-100 ring-1 ring-slate-700" />
								Start
							</span>
							{config.flagLabel && (
								<span className="inline-flex items-center gap-1.5">
									<span className="h-2 w-2 rounded-full" style={{ backgroundColor: config.flagColor ?? "#ef4444" }} />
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
