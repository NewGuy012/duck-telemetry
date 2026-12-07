import {
	useCallback,
	useRef,
	useState,
	type KeyboardEvent,
	type PointerEvent,
} from "react";
import {
	ChevronLeft,
	ChevronRight,
	Hand,
	RotateCcw,
	Scan,
	ZoomIn,
	ZoomOut,
} from "lucide-react";

export type ChartInteractionMode = "zoom" | "pan";

export interface SliceWindow {
	startPct: number;
	endPct: number;
}

interface TimeSliceBarProps {
	xLabel: string;
	xUnit: string;
	xMin: number;
	xMax: number;
	sliceWindow: SliceWindow;
	interactionMode: ChartInteractionMode;
	accentColor: string;
	disabled?: boolean;
	onChangeSlice: (next: SliceWindow) => void;
	onChangeMode: (mode: ChartInteractionMode) => void;
}

const MIN_SPAN_PCT = 0.5;

function clamp(v: number, lo: number, hi: number): number {
	return Math.min(hi, Math.max(lo, v));
}

function formatAxisVal(v: number): string {
	return Number.isFinite(v) ? (Math.abs(v) >= 100 ? v.toFixed(0) : v.toFixed(1)) : "0";
}

type DragKind = "start" | "end" | "pan";

export function TimeSliceBar({
	xLabel,
	xUnit,
	xMin,
	xMax,
	sliceWindow,
	interactionMode,
	accentColor,
	disabled = false,
	onChangeSlice,
	onChangeMode,
}: TimeSliceBarProps) {
	const trackRef = useRef<HTMLDivElement | null>(null);
	const dragRef = useRef<{
		kind: DragKind;
		originX: number;
		width: number;
		initStart: number;
		initEnd: number;
	} | null>(null);

	const [editingField, setEditingField] = useState<"start" | "end" | null>(
		null,
	);
	const [draftText, setDraftText] = useState("");

	const spanX = Math.max(xMax - xMin, 1e-6);
	const startVal = xMin + (sliceWindow.startPct / 100) * spanX;
	const endVal = xMin + (sliceWindow.endPct / 100) * spanX;
	const isSliced =
		sliceWindow.startPct > 0.05 || sliceWindow.endPct < 99.95;

	const commitInput = (field: "start" | "end") => {
		const parsed = Number(draftText);
		setEditingField(null);
		if (!Number.isFinite(parsed)) return;

		const pct = clamp(((parsed - xMin) / spanX) * 100, 0, 100);
		if (field === "start") {
			const nextStart = Math.min(pct, sliceWindow.endPct - MIN_SPAN_PCT);
			onChangeSlice({
				startPct: clamp(nextStart, 0, 100 - MIN_SPAN_PCT),
				endPct: sliceWindow.endPct,
			});
		} else {
			const nextEnd = Math.max(pct, sliceWindow.startPct + MIN_SPAN_PCT);
			onChangeSlice({
				startPct: sliceWindow.startPct,
				endPct: clamp(nextEnd, MIN_SPAN_PCT, 100),
			});
		}
	};

	const handleInputKeyDown = (
		e: KeyboardEvent<HTMLInputElement>,
		field: "start" | "end",
	) => {
		if (e.key === "Enter") {
			e.currentTarget.blur();
			commitInput(field);
		} else if (e.key === "Escape") {
			setEditingField(null);
		}
	};

	const handleStepPan = (direction: -1 | 1) => {
		const span = sliceWindow.endPct - sliceWindow.startPct;
		if (span >= 99.9) return;
		const delta = Math.max(1, span * 0.25) * direction;
		const nextStart = clamp(sliceWindow.startPct + delta, 0, 100 - span);
		onChangeSlice({ startPct: nextStart, endPct: nextStart + span });
	};

	const handleZoomStep = (factor: number) => {
		const span = sliceWindow.endPct - sliceWindow.startPct;
		const mid = (sliceWindow.startPct + sliceWindow.endPct) / 2;
		const nextSpan = clamp(span * factor, MIN_SPAN_PCT, 100);
		const nextStart = clamp(mid - nextSpan / 2, 0, 100 - nextSpan);
		onChangeSlice({ startPct: nextStart, endPct: nextStart + nextSpan });
	};

	const startDrag = useCallback(
		(e: PointerEvent<HTMLElement>, kind: DragKind) => {
			if (disabled) return;
			const track = trackRef.current;
			if (!track) return;
			e.stopPropagation();
			e.currentTarget.setPointerCapture(e.pointerId);
			const rect = track.getBoundingClientRect();
			dragRef.current = {
				kind,
				originX: e.clientX,
				width: Math.max(rect.width, 1),
				initStart: sliceWindow.startPct,
				initEnd: sliceWindow.endPct,
			};
		},
		[disabled, sliceWindow.startPct, sliceWindow.endPct],
	);

	const moveDrag = useCallback(
		(e: PointerEvent<HTMLElement>) => {
			const drag = dragRef.current;
			if (!drag) return;
			const deltaPct = ((e.clientX - drag.originX) / drag.width) * 100;

			if (drag.kind === "pan") {
				const span = drag.initEnd - drag.initStart;
				const nextStart = clamp(drag.initStart + deltaPct, 0, 100 - span);
				onChangeSlice({ startPct: nextStart, endPct: nextStart + span });
			} else if (drag.kind === "start") {
				const nextStart = clamp(
					drag.initStart + deltaPct,
					0,
					drag.initEnd - MIN_SPAN_PCT,
				);
				onChangeSlice({ startPct: nextStart, endPct: drag.initEnd });
			} else {
				const nextEnd = clamp(
					drag.initEnd + deltaPct,
					drag.initStart + MIN_SPAN_PCT,
					100,
				);
				onChangeSlice({ startPct: drag.initStart, endPct: nextEnd });
			}
		},
		[onChangeSlice],
	);

	const endDrag = useCallback((e: PointerEvent<HTMLElement>) => {
		if (!dragRef.current) return;
		dragRef.current = null;
		if (e.currentTarget.hasPointerCapture(e.pointerId)) {
			e.currentTarget.releasePointerCapture(e.pointerId);
		}
	}, []);

	const handleTrackClick = (e: PointerEvent<HTMLDivElement>) => {
		if (disabled || dragRef.current) return;
		const track = trackRef.current;
		if (!track) return;
		const rect = track.getBoundingClientRect();
		const clickPct = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
		const span = sliceWindow.endPct - sliceWindow.startPct;
		if (span >= 99.9) return;
		const nextStart = clamp(clickPct - span / 2, 0, 100 - span);
		onChangeSlice({ startPct: nextStart, endPct: nextStart + span });
	};

	return (
		<div className="shrink-0 border-b border-slate-800/80 bg-slate-900/35 px-4 py-2 flex flex-col gap-2 select-none">
			{/* Top row: Numeric slice bounds + interaction mode + zoom buttons */}
			<div className="flex flex-wrap items-center justify-between gap-2">
				{/* Slice Range Inputs + Step Pan */}
				<div className="flex flex-wrap items-center gap-1.5 text-[11px]">
					<span className="text-slate-400 font-medium mr-0.5">
						Slice {xLabel}:
					</span>
					<input
						type="text"
						inputMode="decimal"
						disabled={disabled}
						aria-label={`${xLabel} slice start (${xUnit})`}
						value={
							editingField === "start" ? draftText : formatAxisVal(startVal)
						}
						onFocus={() => {
							setEditingField("start");
							setDraftText(formatAxisVal(startVal));
						}}
						onChange={(e) => setDraftText(e.target.value)}
						onBlur={() => commitInput("start")}
						onKeyDown={(e) => handleInputKeyDown(e, "start")}
						className="w-16 rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-center font-mono text-[11px] tabular-nums text-slate-200 focus:border-cyan-500/60 focus:outline-none disabled:opacity-50"
					/>
					<span className="text-slate-600">–</span>
					<input
						type="text"
						inputMode="decimal"
						disabled={disabled}
						aria-label={`${xLabel} slice end (${xUnit})`}
						value={editingField === "end" ? draftText : formatAxisVal(endVal)}
						onFocus={() => {
							setEditingField("end");
							setDraftText(formatAxisVal(endVal));
						}}
						onChange={(e) => setDraftText(e.target.value)}
						onBlur={() => commitInput("end")}
						onKeyDown={(e) => handleInputKeyDown(e, "end")}
						className="w-16 rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-center font-mono text-[11px] tabular-nums text-slate-200 focus:border-cyan-500/60 focus:outline-none disabled:opacity-50"
					/>
					<span className="text-[10px] font-mono text-slate-500">{xUnit}</span>

					<div className="inline-flex items-center rounded border border-slate-800 bg-slate-950/70 ml-1">
						<button
							type="button"
							disabled={disabled || sliceWindow.startPct <= 0.05}
							onClick={() => handleStepPan(-1)}
							title="Pan window left"
							aria-label="Pan window left"
							className="p-1 text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:text-slate-600 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
						>
							<ChevronLeft className="h-3 w-3" />
						</button>
						<button
							type="button"
							disabled={disabled || sliceWindow.endPct >= 99.95}
							onClick={() => handleStepPan(1)}
							title="Pan window right"
							aria-label="Pan window right"
							className="p-1 text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:text-slate-600 disabled:hover:bg-transparent border-l border-slate-800 cursor-pointer disabled:cursor-not-allowed"
						>
							<ChevronRight className="h-3 w-3" />
						</button>
					</div>
				</div>

				{/* Drag Mode Toggle + Zoom Buttons */}
				<div className="flex items-center gap-1.5">
					<div
						role="group"
						aria-label="Chart drag mode"
						className="inline-flex items-center rounded-md border border-slate-800 bg-slate-950/80 p-0.5 text-[10px] font-medium"
					>
						<button
							type="button"
							onClick={() => onChangeMode("zoom")}
							title="Drag horizontally on a chart to zoom into a region"
							className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer ${
								interactionMode === "zoom"
									? "bg-slate-800 text-slate-100"
									: "text-slate-400 hover:text-slate-200"
							}`}
						>
							<Scan className="h-3 w-3" />
							<span>Box Zoom</span>
						</button>
						<button
							type="button"
							onClick={() => onChangeMode("pan")}
							title="Drag horizontally on a chart to pan"
							className={`inline-flex items-center gap-1 rounded px-2 py-0.5 transition-colors cursor-pointer ${
								interactionMode === "pan"
									? "bg-slate-800 text-slate-100"
									: "text-slate-400 hover:text-slate-200"
							}`}
						>
							<Hand className="h-3 w-3" />
							<span>Pan</span>
						</button>
					</div>

					<div className="inline-flex items-center rounded-md border border-slate-800 bg-slate-950/80">
						<button
							type="button"
							disabled={disabled || !isSliced}
							onClick={() => handleZoomStep(1 / 0.6)}
							title="Zoom out"
							aria-label="Zoom out"
							className="p-1 text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:text-slate-600 disabled:hover:bg-transparent cursor-pointer disabled:cursor-not-allowed"
						>
							<ZoomOut className="h-3.5 w-3.5" />
						</button>
						<button
							type="button"
							disabled={disabled || sliceWindow.endPct - sliceWindow.startPct <= MIN_SPAN_PCT + 0.1}
							onClick={() => handleZoomStep(0.6)}
							title="Zoom in"
							aria-label="Zoom in"
							className="p-1 text-slate-300 hover:bg-slate-800 hover:text-slate-100 disabled:text-slate-600 disabled:hover:bg-transparent border-l border-slate-800 cursor-pointer disabled:cursor-not-allowed"
						>
							<ZoomIn className="h-3.5 w-3.5" />
						</button>
					</div>

					<button
						type="button"
						disabled={disabled || !isSliced}
						onClick={() => onChangeSlice({ startPct: 0, endPct: 100 })}
						title="Reset slice to full signal"
						className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[10px] font-medium transition-colors ${
							isSliced && !disabled
								? "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 cursor-pointer"
								: "border-slate-800/60 bg-slate-950/40 text-slate-600 cursor-not-allowed"
						}`}
					>
						<RotateCcw className="h-2.5 w-2.5" />
						<span>Reset</span>
					</button>
				</div>
			</div>

			{/* Bottom row: Dual-handle interactive time slice & pan scrubber */}
			<div className="flex items-center gap-2">
				<span className="text-[10px] font-mono tabular-nums text-slate-500 shrink-0">
					{formatAxisVal(xMin)}
				</span>
				<div
					ref={trackRef}
					onPointerDown={handleTrackClick}
					className="relative flex-1 h-4 rounded-md border border-slate-800 bg-slate-950/90 overflow-hidden cursor-pointer"
				>
					{/* Selected Window (drag center to pan) */}
					<div
						onPointerDown={(e) => startDrag(e, "pan")}
						onPointerMove={moveDrag}
						onPointerUp={endDrag}
						onPointerCancel={endDrag}
						style={{
							left: `${sliceWindow.startPct}%`,
							width: `${Math.max(0.5, sliceWindow.endPct - sliceWindow.startPct)}%`,
							backgroundColor: `${accentColor}26`,
							borderColor: `${accentColor}aa`,
						}}
						title="Drag window to pan or drag handles to slice"
						className="absolute inset-y-0 border-x-0 border-y cursor-grab active:cursor-grabbing flex items-center justify-center"
					>
						<span className="text-[9px] font-mono tabular-nums text-slate-200/90 pointer-events-none truncate px-2">
							{Math.round(sliceWindow.endPct - sliceWindow.startPct)}%
						</span>

						{/* Left Slice Handle */}
						<div
							onPointerDown={(e) => startDrag(e, "start")}
							onPointerMove={moveDrag}
							onPointerUp={endDrag}
							onPointerCancel={endDrag}
							style={{ backgroundColor: accentColor }}
							className="absolute left-0 inset-y-0 w-2 cursor-ew-resize opacity-85 hover:opacity-100"
						/>

						{/* Right Slice Handle */}
						<div
							onPointerDown={(e) => startDrag(e, "end")}
							onPointerMove={moveDrag}
							onPointerUp={endDrag}
							onPointerCancel={endDrag}
							style={{ backgroundColor: accentColor }}
							className="absolute right-0 inset-y-0 w-2 cursor-ew-resize opacity-85 hover:opacity-100"
						/>
					</div>
				</div>
				<span className="text-[10px] font-mono tabular-nums text-slate-500 shrink-0">
					{formatAxisVal(xMax)} {xUnit}
				</span>
			</div>
		</div>
	);
}
