import {
	forwardRef,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
	type PointerEvent,
} from "react";
import { Focus, MapPin, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import type { QueryResult, SpatialConfig } from "../types/telemetry";
import {
	buildLegendGradient,
	computeScaleBounds,
	interpolateScale,
	normalizeValue,
} from "../utils/colorScales";
import type { SliceWindow } from "./TimeSliceBar";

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
	onHoverIndex?: (index: number | null) => void;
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
			onHoverIndex,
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
		const panDragRef = useRef<{
			startClientX: number;
			startClientY: number;
			initPanX: number;
			initPanY: number;
			moved: boolean;
		} | null>(null);

		const [selectedColorCol, setSelectedColorCol] = useState(
			config.defaultColorColumn,
		);
		const [size, setSize] = useState({ width: 0, height: 0 });
		const [mapView, setMapView] = useState<MapViewport>(DEFAULT_VIEWPORT);
		const [fitSlice, setFitSlice] = useState(false);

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

		useEffect(() => {
			return () => {
				if (rafHoverRef.current !== null) {
					window.cancelAnimationFrame(rafHoverRef.current);
				}
			};
		}, []);

		// Compute sliced index range from sliceWindow
		const sliceInfo = useMemo(() => {
			const isSliced =
				Boolean(sliceWindow) &&
				((sliceWindow?.startPct ?? 0) > 0.05 ||
					(sliceWindow?.endPct ?? 100) < 99.95);

			if (!queryResult || queryResult.rowCount === 0) {
				return { isSliced: false, startVal: 0, endVal: 0 };
			}
			const xArr = queryResult.columnData[xColumn];
			if (!xArr || xArr.length === 0) {
				return { isSliced: false, startVal: 0, endVal: 0 };
			}
			let xMin = Number.POSITIVE_INFINITY;
			let xMax = Number.NEGATIVE_INFINITY;
			for (let i = 0; i < queryResult.rowCount; i++) {
				const v = Number(xArr[i]);
				if (!Number.isFinite(v)) continue;
				if (v < xMin) xMin = v;
				if (v > xMax) xMax = v;
			}
			const span = Math.max(xMax - xMin, 1e-6);
			const sPct = sliceWindow?.startPct ?? 0;
			const ePct = sliceWindow?.endPct ?? 100;
			return {
				isSliced,
				startVal: xMin + (sPct / 100) * span,
				endVal: xMin + (ePct / 100) * span,
			};
		}, [queryResult, xColumn, sliceWindow]);

		const activeFitSlice = fitSlice && sliceInfo.isSliced;

		// Wheel zoom centered on mouse cursor (passive: false so we can zoom cleanly when hovering track)
		useEffect(() => {
			const el = containerRef.current;
			if (!el) return;

			const handleWheel = (e: WheelEvent) => {
				const rect = el.getBoundingClientRect();
				const mx = e.clientX - rect.left;
				const my = e.clientY - rect.top;

				setMapView((prev) => {
					if (e.deltaY > 0 && prev.zoom <= 1.01) {
						// Allow natural page scrolling when zooming out at 1x
						return prev;
					}
					e.preventDefault();
					const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
					const nextZoom = Math.min(16, Math.max(1, prev.zoom * factor));
					if (nextZoom <= 1.001) {
						return DEFAULT_VIEWPORT;
					}
					const cx = rect.width / 2;
					const cy = rect.height / 2;
					const ratio = nextZoom / prev.zoom;
					return {
						zoom: nextZoom,
						panX: mx - cx - (mx - cx - prev.panX) * ratio,
						panY: my - cy - (my - cy - prev.panY) * ratio,
					};
				});
			};

			el.addEventListener("wheel", handleWheel, { passive: false });
			return () => el.removeEventListener("wheel", handleWheel);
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

		// Draw spatial trajectory layer when data, color column, slice, viewport, or size changes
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

			// Subtle coordinate background grid
			ctx.save();
			ctx.strokeStyle = "rgba(148, 163, 184, 0.055)";
			ctx.lineWidth = 1;
			const gridStep = 48;
			for (let gx = gridStep; gx < size.width; gx += gridStep) {
				ctx.beginPath();
				ctx.moveTo(gx, 0);
				ctx.lineTo(gx, size.height);
				ctx.stroke();
			}
			for (let gy = gridStep; gy < size.height; gy += gridStep) {
				ctx.beginPath();
				ctx.moveTo(0, gy);
				ctx.lineTo(size.width, gy);
				ctx.stroke();
			}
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
			const isInSlice = (idx: number): boolean => {
				if (!sliceInfo.isSliced || !axisArr) return true;
				const xv = Number(axisArr[idx]);
				return xv >= sliceInfo.startVal && xv <= sliceInfo.endVal;
			};

			for (let i = 0; i < n; i++) {
				if (activeFitSlice && !isInSlice(i)) continue;
				const vx = Number(xArr[i]);
				const vy = Number(yArr[i]);
				if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
				if (vx < minX) minX = vx;
				if (vx > maxX) maxX = vx;
				if (vy < minY) minY = vy;
				if (vy > maxY) maxY = vy;
			}

			// Fallback to full bounds if slice had <2 points
			if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
				for (let i = 0; i < n; i++) {
					const vx = Number(xArr[i]);
					const vy = Number(yArr[i]);
					if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
					if (vx < minX) minX = vx;
					if (vx > maxX) maxX = vx;
					if (vy < minY) minY = vy;
					if (vy > maxY) maxY = vy;
				}
			}

			if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
				transformRef.current = null;
				return;
			}

			const padX = Math.max(28, Math.min(48, Math.round(size.width * 0.06)));
			const padY = Math.max(44, Math.min(58, Math.round(size.height * 0.09)));
			const spanX = Math.max(maxX - minX, 1e-6);
			const spanY = Math.max(maxY - minY, 1e-6);
			const usableW = Math.max(size.width - padX * 2, 1);
			const usableH = Math.max(size.height - padY * 2, 1);
			const baseScale = Math.min(usableW / spanX, usableH / spanY);
			const baseOffsetX = (size.width - spanX * baseScale) / 2;
			const baseOffsetY = (size.height - spanY * baseScale) / 2;

			const transform: ProjectionTransform = {
				minX,
				minY,
				baseScale,
				baseOffsetX,
				baseOffsetY,
				zoom: mapView.zoom,
				panX: mapView.panX,
				panY: mapView.panY,
				width: size.width,
				height: size.height,
			};
			transformRef.current = transform;

			const stride = n > 12000 ? Math.ceil(n / 8000) : 1;

			// Base track outline (dimmed when sliced so out-of-range context remains clear)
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
			ctx.strokeStyle = sliceInfo.isSliced
				? "rgba(51, 65, 85, 0.45)"
				: "rgba(30, 41, 59, 0.85)";
			ctx.lineWidth = sliceInfo.isSliced ? 5 : 8;
			ctx.lineCap = "round";
			ctx.lineJoin = "round";
			ctx.stroke();

			// Colored telemetry segments (only active slice when sliced)
			const kind = activeColorOption?.scale ?? "sequential";
			if (sliceInfo.isSliced) {
				// Casing underneath the active sliced segment
				ctx.beginPath();
				let sliceStarted = false;
				for (let i = 0; i < n; i += stride) {
					if (!isInSlice(i)) {
						sliceStarted = false;
						continue;
					}
					const vx = Number(xArr[i]);
					const vy = Number(yArr[i]);
					if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
					const pt = projectPoint(vx, vy, transform);
					if (!sliceStarted) {
						ctx.moveTo(pt.px, pt.py);
						sliceStarted = true;
					} else {
						ctx.lineTo(pt.px, pt.py);
					}
				}
				ctx.strokeStyle = "rgba(15, 23, 42, 0.9)";
				ctx.lineWidth = 8.5;
				ctx.stroke();
			}

			ctx.lineWidth = sliceInfo.isSliced ? 3.75 : 3.25;
			ctx.lineCap = "round";
			let prevPt: { px: number; py: number } | null = null;
			for (let i = 0; i < n; i += stride) {
				if (!isInSlice(i)) {
					prevPt = null;
					continue;
				}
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

			// Flagged markers (within active slice if sliced)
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

			// Start anchor dot
			const startX = Number(xArr[0]);
			const startY = Number(yArr[0]);
			if (Number.isFinite(startX) && Number.isFinite(startY)) {
				const startPt = projectPoint(startX, startY, transform);
				ctx.fillStyle = "#020617";
				ctx.beginPath();
				ctx.arc(startPt.px, startPt.py, 6, 0, Math.PI * 2);
				ctx.fill();

				ctx.fillStyle = "#f8fafc";
				ctx.beginPath();
				ctx.arc(startPt.px, startPt.py, 4, 0, Math.PI * 2);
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
			xColumn,
			activeColorOption,
			scaleBounds,
			sliceInfo,
			activeFitSlice,
			mapView,
		]);

		const renderHoverAt = useCallback(
			(index: number | null) => {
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
						hud.textContent = "Hover path or traces · Scroll/drag map to zoom & pan";
						hud.dataset.active = "false";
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

				ctx.save();
				ctx.fillStyle = "rgba(248, 250, 252, 0.18)";
				ctx.beginPath();
				ctx.arc(pt.px, pt.py, 12, 0, Math.PI * 2);
				ctx.fill();

				ctx.strokeStyle = accentColor;
				ctx.lineWidth = 2.5;
				ctx.beginPath();
				ctx.arc(pt.px, pt.py, 6.5, 0, Math.PI * 2);
				ctx.stroke();

				ctx.fillStyle = "#f8fafc";
				ctx.beginPath();
				ctx.arc(pt.px, pt.py, 3, 0, Math.PI * 2);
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
						? `${xLabel}: ${axisNum.toFixed(1)} ${xUnit}`
						: "";
					const metricLabel =
						activeColorOption && Number.isFinite(metricNum)
							? `${activeColorOption.label}: ${metricNum.toFixed(2)} ${activeColorOption.unit}`
							: "";
					hud.textContent = metricLabel
						? `${axisLabel} · ${metricLabel}`
						: axisLabel;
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
			],
		);

		useImperativeHandle(
			ref,
			() => ({
				setHoverIndex(index: number | null) {
					renderHoverAt(index);
				},
			}),
			[renderHoverAt],
		);

		const handlePointerDown = useCallback(
			(e: PointerEvent<HTMLDivElement>) => {
				if (e.button !== 0) return;
				e.currentTarget.setPointerCapture(e.pointerId);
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
						setMapView((prev) => ({
							...prev,
							panX: drag.initPanX + dx,
							panY: drag.initPanY + dy,
						}));
						return;
					}
				}

				const container = containerRef.current;
				const transform = transformRef.current;
				if (!container || !transform || !queryResult || queryResult.rowCount === 0) {
					return;
				}
				const rect = container.getBoundingClientRect();
				const px = e.clientX - rect.left;
				const py = e.clientY - rect.top;

				if (rafHoverRef.current !== null) {
					window.cancelAnimationFrame(rafHoverRef.current);
				}

				rafHoverRef.current = window.requestAnimationFrame(() => {
					rafHoverRef.current = null;
					const xArr = queryResult.columnData[config.xColumn];
					const yArr = queryResult.columnData[config.yColumn];
					if (!xArr || !yArr) return;

					const { worldX, worldY } = unprojectPoint(px, py, transform);

					let bestIdx = -1;
					let bestDistSq = Number.POSITIVE_INFINITY;
					const n = queryResult.rowCount;
					for (let i = 0; i < n; i++) {
						const vx = Number(xArr[i]);
						const vy = Number(yArr[i]);
						if (!Number.isFinite(vx) || !Number.isFinite(vy)) continue;
						const dx = vx - worldX;
						const dy = vy - worldY;
						const dSq = dx * dx + dy * dy;
						if (dSq < bestDistSq) {
							bestDistSq = dSq;
							bestIdx = i;
						}
					}

					const effectiveScale = transform.baseScale * transform.zoom;
					const maxDistPx = 30;
					const pixelDistSq = bestDistSq * effectiveScale * effectiveScale;
					const matchedIdx =
						bestIdx >= 0 && pixelDistSq <= maxDistPx * maxDistPx
							? bestIdx
							: null;

					renderHoverAt(matchedIdx);
					onHoverIndex?.(matchedIdx);
				});
			},
			[queryResult, config.xColumn, config.yColumn, renderHoverAt, onHoverIndex],
		);

		const handlePointerUp = useCallback((e: PointerEvent<HTMLDivElement>) => {
			if (panDragRef.current) {
				panDragRef.current = null;
			}
			if (e.currentTarget.hasPointerCapture(e.pointerId)) {
				e.currentTarget.releasePointerCapture(e.pointerId);
			}
		}, []);

		const handlePointerLeave = useCallback(() => {
			if (panDragRef.current) return;
			if (rafHoverRef.current !== null) {
				window.cancelAnimationFrame(rafHoverRef.current);
				rafHoverRef.current = null;
			}
			renderHoverAt(null);
			onHoverIndex?.(null);
		}, [renderHoverAt, onHoverIndex]);

		const handleZoomButton = (factor: number) => {
			setMapView((prev) => {
				const nextZoom = Math.min(16, Math.max(1, prev.zoom * factor));
				if (nextZoom <= 1.001) return DEFAULT_VIEWPORT;
				const ratio = nextZoom / prev.zoom;
				return {
					zoom: nextZoom,
					panX: prev.panX * ratio,
					panY: prev.panY * ratio,
				};
			});
		};

		const isViewModified =
			mapView.zoom > 1.01 ||
			Math.abs(mapView.panX) > 1 ||
			Math.abs(mapView.panY) > 1 ||
			activeFitSlice;

		return (
			<div className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-800/90 bg-slate-900/45 overflow-hidden">
				{/* Section Header */}
				<div className="shrink-0 border-b border-slate-800/80 bg-slate-900/60 px-4 py-2.5 flex flex-col gap-1.5">
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-2.5 min-w-0">
							<div
								className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border"
								style={{
									borderColor: `${accentColor}35`,
									backgroundColor: `${accentColor}12`,
									color: accentColor,
								}}
							>
								<MapPin className="h-3.5 w-3.5" />
							</div>
							<div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 min-w-0">
								<span
									className="text-[10px] font-semibold uppercase tracking-wider shrink-0"
									style={{ color: accentColor }}
								>
									Spatial View
								</span>
								<h2
									id="spatial-section-title"
									className="text-xs sm:text-sm font-semibold text-slate-100 truncate"
								>
									{config.title}
								</h2>
							</div>
						</div>

						<label className="flex items-center gap-2 text-xs text-slate-400 shrink-0">
							<span className="hidden sm:inline font-medium">Color by</span>
							<select
								value={activeColorOption?.column ?? ""}
								onChange={(e) => setSelectedColorCol(e.target.value)}
								aria-label="Color spatial trajectory by metric"
								className="rounded-lg border border-slate-700/80 bg-slate-950 px-2.5 py-1 text-xs font-mono text-slate-100 focus:border-cyan-500/60 focus:outline-none cursor-pointer"
							>
								{config.colorOptions.map((opt) => (
									<option key={opt.column} value={opt.column}>
										{opt.label} ({opt.unit})
									</option>
								))}
							</select>
						</label>
					</div>

					<div className="flex items-center justify-between gap-2 pl-9.5 min-w-0">
						<p className="text-[11px] text-slate-400 truncate">
							{config.description ??
								"2D trajectory colored by selected telemetry metric."}
						</p>
						{config.flagLabel && flaggedCount > 0 && (
							<span
								title="Points exceeding active threshold parameter"
								className="shrink-0 inline-flex items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-rose-300"
							>
								<span
									className="h-1.5 w-1.5 rounded-full"
									style={{ backgroundColor: config.flagColor ?? "#f43f5e" }}
								/>
								{flaggedCount.toLocaleString()} {config.flagLabel}
							</span>
						)}
					</div>
				</div>

				{/* Canvas Body */}
				<div
					ref={containerRef}
					onPointerDown={handlePointerDown}
					onPointerMove={handlePointerMove}
					onPointerUp={handlePointerUp}
					onPointerCancel={handlePointerUp}
					onPointerLeave={handlePointerLeave}
					onDoubleClick={() => {
						setMapView(DEFAULT_VIEWPORT);
						setFitSlice(false);
					}}
					className="relative flex-1 min-h-0 cursor-crosshair bg-slate-950/50 select-none touch-none"
				>
					<canvas
						ref={baseCanvasRef}
						className="absolute inset-0 h-full w-full block"
					/>
					<canvas
						ref={overlayCanvasRef}
						className="absolute inset-0 h-full w-full block pointer-events-none"
					/>

					{/* Top-Left Map Zoom & Slice Focus Controls */}
					<div
						onPointerDown={(e) => e.stopPropagation()}
						className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5"
					>
						<div className="inline-flex items-center rounded-lg border border-slate-800/90 bg-slate-950/90 overflow-hidden">
							<button
								type="button"
								onClick={() => handleZoomButton(1 / 1.35)}
								disabled={mapView.zoom <= 1.01}
								title="Zoom out map"
								aria-label="Zoom out map"
								className="p-1.5 text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:text-slate-600 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
							>
								<ZoomOut className="h-3.5 w-3.5" />
							</button>
							<button
								type="button"
								onClick={() => handleZoomButton(1.35)}
								disabled={mapView.zoom >= 15.9}
								title="Zoom in map"
								aria-label="Zoom in map"
								className="p-1.5 text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:text-slate-600 disabled:hover:bg-transparent border-l border-slate-800 cursor-pointer disabled:cursor-not-allowed"
							>
								<ZoomIn className="h-3.5 w-3.5" />
							</button>
						</div>

						{mapView.zoom > 1.01 && (
							<span className="rounded-lg border border-slate-800/90 bg-slate-950/90 px-2 py-1 text-[10px] font-mono tabular-nums text-slate-300">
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
								title="Frame map tightly around the active time/distance slice"
								className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-medium transition-colors cursor-pointer ${
									activeFitSlice
										? "border-cyan-500/50 bg-cyan-500/20 text-cyan-200"
										: "border-slate-800/90 bg-slate-950/90 text-slate-300 hover:border-slate-700 hover:text-slate-100"
								}`}
							>
								<Focus className="h-3 w-3" />
								<span>{activeFitSlice ? "Full Track" : "Fit Slice"}</span>
							</button>
						)}

						{isViewModified && (
							<button
								type="button"
								onClick={() => {
									setMapView(DEFAULT_VIEWPORT);
									setFitSlice(false);
								}}
								title="Reset map zoom and pan"
								className="inline-flex items-center gap-1 rounded-lg border border-slate-800/90 bg-slate-950/90 px-2 py-1 text-[10px] font-medium text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
							>
								<RotateCcw className="h-2.5 w-2.5" />
								<span>Reset</span>
							</button>
						)}
					</div>

					{/* Live Scrub Readout HUD */}
					<div
						ref={hudRef}
						data-active="false"
						className="pointer-events-none absolute top-3 right-3 rounded-lg border border-slate-800/90 bg-slate-950/90 px-2.5 py-1 text-[11px] font-mono tabular-nums text-slate-400 data-[active=true]:border-slate-700 data-[active=true]:text-slate-100 transition-colors duration-100 max-w-[55%] truncate"
					>
						Hover path or traces · Scroll/drag map to zoom & pan
					</div>

					{/* Color Scale Legend */}
					{activeColorOption && queryResult && queryResult.rowCount > 0 && (
						<div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-2 rounded-lg border border-slate-800/90 bg-slate-950/90 px-2.5 py-1.5 text-[11px] font-mono tabular-nums text-slate-300">
							<span className="text-slate-400">{activeColorOption.label}:</span>
							<span>{scaleBounds.min.toFixed(1)}</span>
							<div
								className="h-2 w-24 rounded-full"
								style={{
									background: buildLegendGradient(activeColorOption.scale),
								}}
							/>
							<span>
								{scaleBounds.max.toFixed(1)} {activeColorOption.unit}
							</span>
						</div>
					)}

					{/* Marker Key */}
					{queryResult && queryResult.rowCount > 0 && (
						<div className="pointer-events-none hidden sm:flex items-center gap-3 absolute bottom-3 right-3 rounded-lg border border-slate-800/90 bg-slate-950/90 px-2.5 py-1.5 text-[10px] font-mono text-slate-400">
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
					)}

					{/* Empty / Loading Overlay */}
					{(!queryResult || queryResult.rowCount === 0 || isLoading) && (
						<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/40">
							<span className="rounded-lg border border-slate-800 bg-slate-950/90 px-3 py-1.5 text-xs font-mono text-slate-400">
								{isLoading ? "Running DuckDB query..." : "No spatial rows"}
							</span>
						</div>
					)}
				</div>
			</div>
		);
	},
);
