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
	ChevronDown,
	Focus,
	MapPin,
	RotateCcw,
	X,
	ZoomIn,
	ZoomOut,
} from "lucide-react";
import type { QueryResult, SpatialConfig, ThemeMode } from "../types/telemetry";
import {
	buildLegendGradient,
	computeScaleBounds,
	interpolateScale,
	normalizeValue,
	type ColormapPreset,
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
	colormap?: ColormapPreset;
	theme?: ThemeMode;
	isOpen: boolean;
	onToggleOpen: () => void;
	onChangeSlice?: (next: SliceWindow) => void;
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

function drawPinBadge(
	ctx: CanvasRenderingContext2D,
	px: number,
	py: number,
	label: string,
	color: string,
	isDark = true,
) {
	ctx.save();
	ctx.fillStyle = isDark ? "#020617" : "#ffffff";
	ctx.beginPath();
	ctx.arc(px, py, 7, 0, Math.PI * 2);
	ctx.fill();

	ctx.strokeStyle = color;
	ctx.lineWidth = 2;
	ctx.stroke();

	ctx.fillStyle = color;
	ctx.beginPath();
	ctx.arc(px, py, 3, 0, Math.PI * 2);
	ctx.fill();

	ctx.font = "600 10px ui-monospace, monospace";
	const textW = ctx.measureText(label).width;
	const pillW = textW + 10;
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
		const suppressNextClickRef = useRef(false);

		const [selectedColorCol, setSelectedColorCol] = useState(
			config.defaultColorColumn,
		);
		const [size, setSize] = useState({ width: 0, height: 0 });
		const [mapView, setMapView] = useState<MapViewport>(DEFAULT_VIEWPORT);
		const [fitSlice, setFitSlice] = useState(false);
		const [pendingStartIdx, setPendingStartIdx] = useState<number | null>(null);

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
			if (!isOpen) return;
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
		}, [isOpen]);

		useEffect(() => {
			return () => {
				if (rafHoverRef.current !== null) {
					window.cancelAnimationFrame(rafHoverRef.current);
				}
			};
		}, []);

		// Allow Escape key to cancel pending click-to-slice start point
		useEffect(() => {
			if (pendingStartIdx === null) return;
			const onKeyDown = (e: KeyboardEvent) => {
				if (e.key === "Escape") {
					setPendingStartIdx(null);
				}
			};
			window.addEventListener("keydown", onKeyDown);
			return () => window.removeEventListener("keydown", onKeyDown);
		}, [pendingStartIdx]);

		// Compute x-axis bounds & sliced range
		const sliceInfo = useMemo(() => {
			const isSliced =
				Boolean(sliceWindow) &&
				((sliceWindow?.startPct ?? 0) > 0.05 ||
					(sliceWindow?.endPct ?? 100) < 99.95);

			if (!queryResult || queryResult.rowCount === 0) {
				return { isSliced: false, xMin: 0, xMax: 100, startVal: 0, endVal: 0 };
			}
			const xArr = queryResult.columnData[xColumn];
			if (!xArr || xArr.length === 0) {
				return { isSliced: false, xMin: 0, xMax: 100, startVal: 0, endVal: 0 };
			}
			let xMin = Number.POSITIVE_INFINITY;
			let xMax = Number.NEGATIVE_INFINITY;
			for (let i = 0; i < queryResult.rowCount; i++) {
				const v = Number(xArr[i]);
				if (!Number.isFinite(v)) continue;
				if (v < xMin) xMin = v;
				if (v > xMax) xMax = v;
			}
			if (!Number.isFinite(xMin) || !Number.isFinite(xMax)) {
				return { isSliced: false, xMin: 0, xMax: 100, startVal: 0, endVal: 0 };
			}
			const span = Math.max(xMax - xMin, 1e-6);
			const sPct = sliceWindow?.startPct ?? 0;
			const ePct = sliceWindow?.endPct ?? 100;
			return {
				isSliced,
				xMin,
				xMax,
				startVal: xMin + (sPct / 100) * span,
				endVal: xMin + (ePct / 100) * span,
			};
		}, [queryResult, xColumn, sliceWindow]);

		const activeFitSlice = fitSlice && sliceInfo.isSliced;

		// Wheel zoom centered on mouse cursor
		useEffect(() => {
			if (!isOpen) return;
			const el = containerRef.current;
			if (!el) return;

			const handleWheel = (e: WheelEvent) => {
				const rect = el.getBoundingClientRect();
				const mx = e.clientX - rect.left;
				const my = e.clientY - rect.top;

				setMapView((prev) => {
					if (e.deltaY > 0 && prev.zoom <= 1.01) {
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
		}, [isOpen]);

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

		// Draw static spatial trajectory layer when data, color column, slice, viewport, or size changes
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
			const overlayCtx = overlay.getContext("2d");
			if (!ctx || !overlayCtx) return;

			ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
			ctx.clearRect(0, 0, size.width, size.height);
			overlayCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
			overlayCtx.clearRect(0, 0, size.width, size.height);

			const isDark = theme === "dark";

			// Subtle coordinate background grid
			ctx.save();
			ctx.strokeStyle = isDark
				? "rgba(148, 163, 184, 0.055)"
				: "rgba(15, 23, 42, 0.06)";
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

			const padX = Math.max(24, Math.min(40, Math.round(size.width * 0.05)));
			const padY = Math.max(24, Math.min(40, Math.round(size.height * 0.055)));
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

			// Base track outline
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

			// Colored telemetry segments
			const kind = activeColorOption?.scale ?? "sequential";
			if (sliceInfo.isSliced) {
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
				ctx.strokeStyle = isDark
					? "rgba(15, 23, 42, 0.9)"
					: "rgba(226, 232, 240, 0.95)";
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
					ctx.strokeStyle = interpolateScale(norm, kind, colormap);
					ctx.beginPath();
					ctx.moveTo(prevPt.px, prevPt.py);
					ctx.lineTo(pt.px, pt.py);
					ctx.stroke();
				}
				prevPt = pt;
			}

			// Flagged markers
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
				ctx.fillStyle = isDark ? "#020617" : "#ffffff";
				ctx.beginPath();
				ctx.arc(startPt.px, startPt.py, 6, 0, Math.PI * 2);
				ctx.fill();

				ctx.fillStyle = isDark ? "#f8fafc" : "#0f172a";
				ctx.beginPath();
				ctx.arc(startPt.px, startPt.py, 4, 0, Math.PI * 2);
				ctx.fill();
			}

			// Slice start / end markers when sliced
			if (sliceInfo.isSliced && axisArr) {
				let sliceFirst = -1;
				let sliceLast = -1;
				for (let i = 0; i < n; i++) {
					if (isInSlice(i)) {
						if (sliceFirst === -1) sliceFirst = i;
						sliceLast = i;
					}
				}
				if (sliceFirst >= 0 && sliceLast >= 0) {
					const pStart = projectPoint(
						Number(xArr[sliceFirst]),
						Number(yArr[sliceFirst]),
						transform,
					);
					const pEnd = projectPoint(
						Number(xArr[sliceLast]),
						Number(yArr[sliceLast]),
						transform,
					);
					drawPinBadge(ctx, pStart.px, pStart.py, "S", "#10b981", isDark);
					drawPinBadge(ctx, pEnd.px, pEnd.py, "E", accentColor, isDark);
				}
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
			accentColor,
			activeColorOption,
			scaleBounds,
			sliceInfo,
			activeFitSlice,
			mapView,
			colormap,
			theme,
			isOpen,
		]);

		// Render overlay canvas (hover target + pending click-slice start pin & live segment preview)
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

				// Draw live slice preview path + pending start pin when user clicked first slice point
				if (
					pendingStartIdx !== null &&
					queryResult &&
					xArr &&
					yArr &&
					pendingStartIdx >= 0 &&
					pendingStartIdx < queryResult.rowCount
				) {
					if (hoverIdx !== null && axisArr && hoverIdx >= 0 && hoverIdx < queryResult.rowCount) {
						const x1 = Number(axisArr[pendingStartIdx]);
						const x2 = Number(axisArr[hoverIdx]);
						const lo = Math.min(x1, x2);
						const hi = Math.max(x1, x2);
						const stride =
							queryResult.rowCount > 12000
								? Math.ceil(queryResult.rowCount / 6000)
								: 1;
						ctx.save();
						ctx.beginPath();
						let started = false;
						for (let i = 0; i < queryResult.rowCount; i += stride) {
							const ax = Number(axisArr[i]);
							if (ax < lo || ax > hi) {
								started = false;
								continue;
							}
							const pt = projectPoint(Number(xArr[i]), Number(yArr[i]), transform);
							if (!started) {
								ctx.moveTo(pt.px, pt.py);
								started = true;
							} else {
								ctx.lineTo(pt.px, pt.py);
							}
						}
						ctx.strokeStyle = "#34d399";
						ctx.lineWidth = 4.5;
						ctx.lineCap = "round";
						ctx.stroke();
						ctx.restore();
					}

					const sx = Number(xArr[pendingStartIdx]);
					const sy = Number(yArr[pendingStartIdx]);
					if (Number.isFinite(sx) && Number.isFinite(sy)) {
						const sPt = projectPoint(sx, sy, transform);
						drawPinBadge(
							ctx,
							sPt.px,
							sPt.py,
							"START",
							"#10b981",
							theme === "dark",
						);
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
				const isDark = theme === "dark";

				ctx.save();
				ctx.fillStyle = isDark
					? "rgba(248, 250, 252, 0.18)"
					: "rgba(15, 23, 42, 0.12)";
				ctx.beginPath();
				ctx.arc(pt.px, pt.py, 12, 0, Math.PI * 2);
				ctx.fill();

				ctx.strokeStyle = accentColor;
				ctx.lineWidth = 2.5;
				ctx.beginPath();
				ctx.arc(pt.px, pt.py, 6.5, 0, Math.PI * 2);
				ctx.stroke();

				ctx.fillStyle = isDark ? "#f8fafc" : "#0f172a";
				ctx.beginPath();
				ctx.arc(pt.px, pt.py, 3, 0, Math.PI * 2);
				ctx.fill();
				ctx.restore();

				if (hud) {
					const axisVal = axisArr?.[hoverIdx];
					const axisNum = Number(axisVal);
					if (pendingStartIdx !== null && axisArr) {
						const startNum = Number(axisArr[pendingStartIdx]);
						const lo = Math.min(startNum, axisNum);
						const hi = Math.max(startNum, axisNum);
						hud.textContent = `Slice preview: ${lo.toFixed(1)} – ${hi.toFixed(1)} ${xUnit} (click to apply)`;
						hud.dataset.active = "true";
						return;
					}

					const metricVal = activeColorOption
						? queryResult.columnData[activeColorOption.column]?.[hoverIdx]
						: undefined;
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
				pendingStartIdx,
				theme,
			],
		);

		// Redraw overlay whenever pendingStartIdx or mapView changes
		useEffect(() => {
			renderOverlay(lastHoverIdxRef.current);
		}, [renderOverlay, mapView, size, sliceInfo]);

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
				if (!transform || !queryResult || queryResult.rowCount === 0) {
					return null;
				}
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
					const dx = vx - worldX;
					const dy = vy - worldY;
					const dSq = dx * dx + dy * dy;
					if (dSq < bestDistSq) {
						bestDistSq = dSq;
						bestIdx = i;
					}
				}
				const effectiveScale = transform.baseScale * transform.zoom;
				const pixelDistSq = bestDistSq * effectiveScale * effectiveScale;
				return bestIdx >= 0 && pixelDistSq <= maxDistPx * maxDistPx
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
			[findNearestTrackIndex, renderOverlay, onHoverIndex],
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
			lastHoverIdxRef.current = null;
			renderOverlay(null);
			onHoverIndex?.(null);
		}, [renderOverlay, onHoverIndex]);

		// Click once to set slice start, click again to set slice end
		const handleCanvasClick = useCallback(
			(e: MouseEvent<HTMLDivElement>) => {
				if (suppressNextClickRef.current) {
					suppressNextClickRef.current = false;
					return;
				}
				if (e.detail > 1) return;

				const container = containerRef.current;
				if (!container || !queryResult || queryResult.rowCount === 0) return;

				const rect = container.getBoundingClientRect();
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
				if (!axisArr) {
					setPendingStartIdx(null);
					return;
				}

				const x1 = Number(axisArr[pendingStartIdx]);
				const x2 = Number(axisArr[matchedIdx]);
				if (!Number.isFinite(x1) || !Number.isFinite(x2)) {
					setPendingStartIdx(null);
					return;
				}

				const span = Math.max(sliceInfo.xMax - sliceInfo.xMin, 1e-6);
				const lo = Math.min(x1, x2);
				const hi = Math.max(x1, x2);
				let startPct = Math.max(
					0,
					Math.min(99.5, ((lo - sliceInfo.xMin) / span) * 100),
				);
				let endPct = Math.min(
					100,
					Math.max(startPct + 0.5, ((hi - sliceInfo.xMin) / span) * 100),
				);
				if (endPct - startPct < 0.5) {
					startPct = Math.max(0, startPct - 0.25);
					endPct = Math.min(100, startPct + 0.5);
				}

				setPendingStartIdx(null);
				onChangeSlice?.({ startPct, endPct });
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
			onChangeSlice?.({ startPct: 0, endPct: 100 });
		}, [onChangeSlice]);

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
			activeFitSlice ||
			sliceInfo.isSliced ||
			pendingStartIdx !== null;

		return (
			<div className="flex-1 min-h-0 flex flex-col rounded-xl border border-slate-800/90 bg-slate-900/45 overflow-hidden">
				{/* Condensed Section Header */}
				<div
					title={config.description}
					className="shrink-0 border-b border-slate-800/80 bg-slate-900/60 px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2"
				>
					<div className="flex items-center gap-2 min-w-0 flex-1 basis-40 overflow-hidden">
						<MapPin
							className="h-3.5 w-3.5 shrink-0"
							style={{ color: accentColor }}
						/>
						<span
							className="text-[10px] font-semibold uppercase tracking-wider shrink-0"
							style={{ color: accentColor }}
						>
							Spatial View
						</span>
						<h2
							id="spatial-section-title"
							className="text-xs font-semibold text-slate-100 truncate"
						>
							{config.title}
						</h2>
					</div>

					<div className="flex items-center gap-2 shrink-0">
						{isOpen && config.flagLabel && flaggedCount > 0 && (
							<span
								title="Points exceeding active threshold parameter"
								className="hidden sm:inline-flex items-center gap-1 rounded border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-rose-700 dark:text-rose-300"
							>
								<span
									className="h-1.5 w-1.5 rounded-full"
									style={{ backgroundColor: config.flagColor ?? "#f43f5e" }}
								/>
								{flaggedCount.toLocaleString()} {config.flagLabel}
							</span>
						)}
						{isOpen && (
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
						)}

						<button
							type="button"
							onClick={onToggleOpen}
							aria-expanded={isOpen}
							aria-label={isOpen ? "Collapse spatial view" : "Expand spatial view"}
							className="inline-flex items-center gap-1 rounded border border-slate-800 bg-slate-950/80 px-2 py-0.5 text-[10px] font-sans font-medium text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer"
						>
							<span>{isOpen ? "Hide" : "Show"}</span>
							<ChevronDown
								className={`h-3 w-3 transition-transform duration-150 ${
									isOpen ? "rotate-180" : ""
								}`}
							/>
						</button>
					</div>
				</div>

				{isOpen && (
					<>
						{/* Dedicated Map Controls & Readout Strip (zero overlap with canvas) */}
				<div className="shrink-0 border-b border-slate-800/70 bg-slate-900/35 px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 select-none">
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

					{/* Live Scrub & Slice Prompt Readout */}
					<div
						ref={hudRef}
						data-active="false"
						className="min-w-0 max-w-full truncate rounded border border-slate-800/90 bg-slate-950/80 px-2 py-0.5 text-[10px] font-mono tabular-nums text-slate-400 data-[active=true]:border-slate-700 data-[active=true]:text-slate-100 transition-colors"
					>
						Click start & end to slice · Drag to pan · Double-click to reset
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
					onClick={handleCanvasClick}
					onDoubleClick={handleDoubleClick}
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

					{/* Empty / Loading Overlay */}
					{(!queryResult || queryResult.rowCount === 0 || isLoading) && (
						<div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/40">
							<span className="rounded-lg border border-slate-800 bg-slate-950/90 px-3 py-1.5 text-xs font-mono text-slate-400">
								{isLoading ? "Running DuckDB query..." : "No spatial rows"}
							</span>
						</div>
					)}
				</div>

				{/* Dedicated Legend Footer (never overlaps canvas) */}
				{queryResult && queryResult.rowCount > 0 && (
					<div className="shrink-0 border-t border-slate-800/70 bg-slate-900/35 px-3.5 py-1.5 flex flex-wrap items-center justify-between gap-2 select-none">
						{activeColorOption ? (
							<div className="flex items-center gap-2 text-[10px] font-mono tabular-nums text-slate-300">
								<span className="text-slate-400">
									{activeColorOption.label}:
								</span>
								<span>{scaleBounds.min.toFixed(1)}</span>
								<div
									className="h-1.5 w-20 rounded-full"
									style={{
										background: buildLegendGradient(
											activeColorOption.scale,
											colormap,
										),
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
					</>
				)}
			</div>
		);
	},
);
