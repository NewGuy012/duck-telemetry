import {
	useCallback,
	useRef,
	useState,
	type KeyboardEvent,
	type PointerEvent,
} from "react";
import { Hand, RotateCcw, Scan } from "lucide-react";
import {
	clamp,
	clampSliceWindow,
	FULL_SLICE,
	isSliceActive,
	MIN_SLICE_SPAN_PCT,
	sliceWindowToRange,
	type SliceWindow,
} from "../utils/slice";

export type { SliceWindow };
export type ChartInteractionMode = "zoom" | "pan";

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

type DragKind = "start" | "end" | "pan";

const MODE_BUTTONS: ReadonlyArray<{
	mode: ChartInteractionMode;
	label: string;
	title: string;
	Icon: typeof Scan;
}> = [
	{
		mode: "zoom",
		label: "Box Zoom mode",
		title: "Box Zoom: drag on chart to zoom into region",
		Icon: Scan,
	},
	{
		mode: "pan",
		label: "Pan mode",
		title: "Pan: drag on chart to pan horizontally",
		Icon: Hand,
	},
];

function formatAxisVal(v: number): string {
	return Number.isFinite(v)
		? Math.abs(v) >= 100
			? v.toFixed(0)
			: v.toFixed(1)
		: "0";
}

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

	const [editingField, setEditingField] = useState<"start" | "end" | null>(null);
	const [draftText, setDraftText] = useState("");

	const spanX = Math.max(xMax - xMin, 1e-6);
	const { startVal, endVal } = sliceWindowToRange(sliceWindow, xMin, xMax);
	const isSliced = isSliceActive(sliceWindow);

	const commitInput = (field: "start" | "end") => {
		const parsed = Number(draftText);
		setEditingField(null);
		if (!Number.isFinite(parsed)) return;

		const pct = clamp(((parsed - xMin) / spanX) * 100, 0, 100);
		if (field === "start") {
			const nextStart = clamp(
				Math.min(pct, sliceWindow.endPct - MIN_SLICE_SPAN_PCT),
				0,
				100 - MIN_SLICE_SPAN_PCT,
			);
			onChangeSlice({ startPct: nextStart, endPct: sliceWindow.endPct });
		} else {
			const nextEnd = clamp(
				Math.max(pct, sliceWindow.startPct + MIN_SLICE_SPAN_PCT),
				MIN_SLICE_SPAN_PCT,
				100,
			);
			onChangeSlice({ startPct: sliceWindow.startPct, endPct: nextEnd });
		}
	};

	const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		if (e.key === "Enter") {
			e.currentTarget.blur();
		} else if (e.key === "Escape") {
			setEditingField(null);
		}
	};

	const startDrag = useCallback(
		(e: PointerEvent<HTMLElement>, kind: DragKind) => {
			if (disabled || !trackRef.current) return;
			e.stopPropagation();
			e.currentTarget.setPointerCapture(e.pointerId);
			const rect = trackRef.current.getBoundingClientRect();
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
				onChangeSlice(
					clampSliceWindow(
						Math.min(drag.initStart + deltaPct, drag.initEnd - MIN_SLICE_SPAN_PCT),
						drag.initEnd,
					),
				);
			} else {
				onChangeSlice(
					clampSliceWindow(
						drag.initStart,
						Math.max(drag.initEnd + deltaPct, drag.initStart + MIN_SLICE_SPAN_PCT),
					),
				);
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
		if (disabled || dragRef.current || !trackRef.current) return;
		const rect = trackRef.current.getBoundingClientRect();
		const clickPct = clamp(((e.clientX - rect.left) / rect.width) * 100, 0, 100);
		const span = sliceWindow.endPct - sliceWindow.startPct;
		if (span >= 99.9) return;
		const nextStart = clamp(clickPct - span / 2, 0, 100 - span);
		onChangeSlice({ startPct: nextStart, endPct: nextStart + span });
	};

	const renderBoundInput = (field: "start" | "end", val: number) => (
		<input
			type="text"
			inputMode="decimal"
			disabled={disabled}
			title={`Slice ${field} (${xLabel} in ${xUnit})`}
			aria-label={`${xLabel} slice ${field} (${xUnit})`}
			value={editingField === field ? draftText : formatAxisVal(val)}
			onFocus={() => {
				setEditingField(field);
				setDraftText(formatAxisVal(val));
			}}
			onChange={(e) => setDraftText(e.target.value)}
			onBlur={() => commitInput(field)}
			onKeyDown={handleInputKeyDown}
			className="w-13 shrink-0 rounded border border-slate-800 bg-slate-950 px-1 py-0.5 text-center font-mono text-[10px] tabular-nums text-slate-200 focus:border-cyan-500/60 focus:outline-none disabled:opacity-50"
		/>
	);

	return (
		<div className="shrink-0 border-b border-slate-800/80 bg-slate-900/35 px-3.5 py-1.5 flex items-center gap-2 select-none">
			{renderBoundInput("start", startVal)}

			<div
				ref={trackRef}
				onPointerDown={handleTrackClick}
				onDoubleClick={() => {
					if (!disabled) onChangeSlice(FULL_SLICE);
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
					{(["start", "end"] as const).map((kind) => (
						<div
							key={kind}
							onPointerDown={(e) => startDrag(e, kind)}
							onPointerMove={moveDrag}
							onPointerUp={endDrag}
							onPointerCancel={endDrag}
							style={{ backgroundColor: accentColor }}
							className={`absolute ${
								kind === "start" ? "left-0" : "right-0"
							} inset-y-0 w-1.5 cursor-ew-resize opacity-85 hover:opacity-100`}
						/>
					))}
				</div>
			</div>

			<div className="flex items-center gap-1 shrink-0">
				{renderBoundInput("end", endVal)}
				<span className="text-[10px] font-mono text-slate-500">{xUnit}</span>
			</div>

			<div
				role="group"
				aria-label="Chart drag mode"
				className="inline-flex items-center rounded border border-slate-800 bg-slate-950/80 p-0.5 shrink-0"
			>
				{MODE_BUTTONS.map(({ mode, label, title, Icon }) => (
					<button
						key={mode}
						type="button"
						aria-pressed={interactionMode === mode}
						onClick={() => onChangeMode(mode)}
						title={title}
						aria-label={label}
						className={`rounded p-1 transition-colors cursor-pointer ${
							interactionMode === mode
								? "bg-slate-800 text-slate-100"
								: "text-slate-400 hover:text-slate-200"
						}`}
					>
						<Icon className="h-3 w-3" />
					</button>
				))}
			</div>

			<button
				type="button"
				disabled={disabled || !isSliced}
				onClick={() => onChangeSlice(FULL_SLICE)}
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
