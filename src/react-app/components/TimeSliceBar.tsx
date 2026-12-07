import {
	useCallback,
	useRef,
	useState,
	type KeyboardEvent,
	type PointerEvent,
} from "react";
import { Hand, RotateCcw, Scan } from "lucide-react";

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
	return Number.isFinite(v)
		? Math.abs(v) >= 100
			? v.toFixed(0)
			: v.toFixed(1)
		: "0";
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
	const isSliced = sliceWindow.startPct > 0.05 || sliceWindow.endPct < 99.95;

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
		<div className="shrink-0 border-b border-slate-800/80 bg-slate-900/35 px-3.5 py-1.5 flex items-center gap-2 select-none">
			{/* Start input */}
			<input
				type="text"
				inputMode="decimal"
				disabled={disabled}
				title={`Slice start (${xLabel} in ${xUnit})`}
				aria-label={`${xLabel} slice start (${xUnit})`}
				value={editingField === "start" ? draftText : formatAxisVal(startVal)}
				onFocus={() => {
					setEditingField("start");
					setDraftText(formatAxisVal(startVal));
				}}
				onChange={(e) => setDraftText(e.target.value)}
				onBlur={() => commitInput("start")}
				onKeyDown={(e) => handleInputKeyDown(e, "start")}
				className="w-13 shrink-0 rounded border border-slate-800 bg-slate-950 px-1 py-0.5 text-center font-mono text-[10px] tabular-nums text-slate-200 focus:border-cyan-500/60 focus:outline-none disabled:opacity-50"
			/>

			{/* Interactive Dual-Handle Slice & Pan Scrubber */}
			<div
				ref={trackRef}
				onPointerDown={handleTrackClick}
				onDoubleClick={() => {
					if (!disabled) onChangeSlice({ startPct: 0, endPct: 100 });
				}}
				title="Drag handles to slice · Drag middle to pan · Double-click to reset"
				className="relative flex-1 min-w-[70px] h-4 rounded border border-slate-800 bg-slate-950/90 overflow-hidden cursor-pointer"
			>
				<div
					onPointerDown={(e) => startDrag(e, "pan")}
					onPointerMove={moveDrag}
					onPointerUp={endDrag}
					onPointerCancel={endDrag}
					style={{
						left: `${sliceWindow.startPct}%`,
						width: `${Math.max(0.5, sliceWindow.endPct - sliceWindow.startPct)}%`,
						backgroundColor: `${accentColor}28`,
						borderColor: `${accentColor}aa`,
					}}
					className="absolute inset-y-0 border-y cursor-grab active:cursor-grabbing flex items-center justify-center"
				>
					<span className="text-[9px] font-mono tabular-nums text-slate-200/90 pointer-events-none truncate px-2">
						{Math.round(sliceWindow.endPct - sliceWindow.startPct)}%
					</span>

					<div
						onPointerDown={(e) => startDrag(e, "start")}
						onPointerMove={moveDrag}
						onPointerUp={endDrag}
						onPointerCancel={endDrag}
						style={{ backgroundColor: accentColor }}
						className="absolute left-0 inset-y-0 w-1.5 cursor-ew-resize opacity-85 hover:opacity-100"
					/>
					<div
						onPointerDown={(e) => startDrag(e, "end")}
						onPointerMove={moveDrag}
						onPointerUp={endDrag}
						onPointerCancel={endDrag}
						style={{ backgroundColor: accentColor }}
						className="absolute right-0 inset-y-0 w-1.5 cursor-ew-resize opacity-85 hover:opacity-100"
					/>
				</div>
			</div>

			{/* End input + unit */}
			<div className="flex items-center gap-1 shrink-0">
				<input
					type="text"
					inputMode="decimal"
					disabled={disabled}
					title={`Slice end (${xLabel} in ${xUnit})`}
					aria-label={`${xLabel} slice end (${xUnit})`}
					value={editingField === "end" ? draftText : formatAxisVal(endVal)}
					onFocus={() => {
						setEditingField("end");
						setDraftText(formatAxisVal(endVal));
					}}
					onChange={(e) => setDraftText(e.target.value)}
					onBlur={() => commitInput("end")}
					onKeyDown={(e) => handleInputKeyDown(e, "end")}
					className="w-13 rounded border border-slate-800 bg-slate-950 px-1 py-0.5 text-center font-mono text-[10px] tabular-nums text-slate-200 focus:border-cyan-500/60 focus:outline-none disabled:opacity-50"
				/>
				<span className="text-[10px] font-mono text-slate-500">{xUnit}</span>
			</div>

			{/* Compact Drag Mode Toggle */}
			<div
				role="group"
				aria-label="Chart drag mode"
				className="inline-flex items-center rounded border border-slate-800 bg-slate-950/80 p-0.5 shrink-0"
			>
				<button
					type="button"
					onClick={() => onChangeMode("zoom")}
					title="Box Zoom: drag on chart to zoom into region"
					aria-label="Box Zoom mode"
					className={`rounded p-1 transition-colors cursor-pointer ${
						interactionMode === "zoom"
							? "bg-slate-800 text-slate-100"
							: "text-slate-400 hover:text-slate-200"
					}`}
				>
					<Scan className="h-3 w-3" />
				</button>
				<button
					type="button"
					onClick={() => onChangeMode("pan")}
					title="Pan: drag on chart to pan horizontally"
					aria-label="Pan mode"
					className={`rounded p-1 transition-colors cursor-pointer ${
						interactionMode === "pan"
							? "bg-slate-800 text-slate-100"
							: "text-slate-400 hover:text-slate-200"
					}`}
				>
					<Hand className="h-3 w-3" />
				</button>
			</div>

			{/* Compact Reset */}
			<button
				type="button"
				disabled={disabled || !isSliced}
				onClick={() => onChangeSlice({ startPct: 0, endPct: 100 })}
				title="Reset slice & zoom (or double-click any chart)"
				aria-label="Reset slice and zoom"
				className={`shrink-0 rounded border p-1 transition-colors ${
					isSliced && !disabled
						? "border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800 cursor-pointer"
						: "border-slate-800/60 bg-slate-950/40 text-slate-600 cursor-not-allowed"
				}`}
			>
				<RotateCcw className="h-3 w-3" />
			</button>
		</div>
	);
}
