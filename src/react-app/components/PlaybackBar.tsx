import {
	forwardRef,
	useCallback,
	useImperativeHandle,
	useRef,
	type KeyboardEvent,
	type PointerEvent,
} from "react";
import { Pause, Play, Repeat, SkipBack, Square } from "lucide-react";
import type { QueryResult } from "../types/telemetry";
import {
	formatPlaybackClock,
	PLAYBACK_SPEEDS,
	type PlaybackSpeed,
	type PlaybackTimeline,
} from "../utils/playback";
import { clamp } from "../utils/slice";

export interface PlaybackBarHandle {
	setCursor: (index: number | null, elapsedSec: number) => void;
}

interface PlaybackBarProps {
	timeline: PlaybackTimeline | null;
	queryResult: QueryResult | null;
	xColumn: string;
	xUnit: string;
	accentColor: string;
	isPlaying: boolean;
	hasActiveCursor: boolean;
	speed: PlaybackSpeed;
	loop: boolean;
	isSliced?: boolean;
	disabled?: boolean;
	onTogglePlay: () => void;
	onRestart: () => void;
	onStop: () => void;
	onSeekTime: (elapsedSec: number) => void;
	onChangeSpeed: (speed: PlaybackSpeed) => void;
	onToggleLoop: () => void;
}

function formatAxisDisplay(v: number, unit: string): string {
	if (!Number.isFinite(v)) return "—";
	const formatted =
		Math.abs(v) >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1);
	return unit ? `${formatted} ${unit}` : formatted;
}

export const PlaybackBar = forwardRef<PlaybackBarHandle, PlaybackBarProps>(
	function PlaybackBar(
		{
			timeline,
			queryResult,
			xColumn,
			xUnit,
			accentColor,
			isPlaying,
			hasActiveCursor,
			speed,
			loop,
			isSliced = false,
			disabled = false,
			onTogglePlay,
			onRestart,
			onStop,
			onSeekTime,
			onChangeSpeed,
			onToggleLoop,
		},
		ref,
	) {
		const trackRef = useRef<HTMLDivElement | null>(null);
		const fillRef = useRef<HTMLDivElement | null>(null);
		const thumbRef = useRef<HTMLDivElement | null>(null);
		const clockRef = useRef<HTMLSpanElement | null>(null);
		const axisRef = useRef<HTMLSpanElement | null>(null);
		const draggingRef = useRef(false);

		const isUnavailable = disabled || !timeline;
		const totalDurationSec = timeline?.totalDurationSec ?? 0;

		const applyCursorDom = useCallback(
			(index: number | null, elapsedSec: number) => {
				const dur = timeline?.totalDurationSec ?? 0;
				const pct =
					index !== null && dur > 0
						? clamp((elapsedSec / dur) * 100, 0, 100)
						: 0;
				if (fillRef.current) {
					fillRef.current.style.width = `${pct}%`;
				}
				if (thumbRef.current) {
					thumbRef.current.style.left = `${pct}%`;
				}
				if (clockRef.current) {
					clockRef.current.textContent = formatPlaybackClock(
						index !== null ? clamp(elapsedSec, 0, dur) : 0,
					);
				}
				if (axisRef.current) {
					const rawAxis =
						index !== null
							? Number(queryResult?.columnData[xColumn]?.[index])
							: Number.NaN;
					axisRef.current.textContent = formatAxisDisplay(rawAxis, xUnit);
				}
			},
			[timeline, queryResult, xColumn, xUnit],
		);

		useImperativeHandle(
			ref,
			() => ({
				setCursor: applyCursorDom,
			}),
			[applyCursorDom],
		);

		const seekFromClientX = useCallback(
			(clientX: number) => {
				if (!trackRef.current || !timeline || timeline.totalDurationSec <= 0) {
					return;
				}
				const rect = trackRef.current.getBoundingClientRect();
				const frac = clamp(
					(clientX - rect.left) / Math.max(rect.width, 1),
					0,
					1,
				);
				onSeekTime(frac * timeline.totalDurationSec);
			},
			[timeline, onSeekTime],
		);

		const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
			if (isUnavailable || e.button !== 0) return;
			e.currentTarget.setPointerCapture(e.pointerId);
			draggingRef.current = true;
			seekFromClientX(e.clientX);
		};

		const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
			if (!draggingRef.current) return;
			seekFromClientX(e.clientX);
		};

		const handlePointerUp = (e: PointerEvent<HTMLDivElement>) => {
			if (!draggingRef.current) return;
			draggingRef.current = false;
			if (e.currentTarget.hasPointerCapture(e.pointerId)) {
				e.currentTarget.releasePointerCapture(e.pointerId);
			}
		};

		const handleSliderKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
			if (isUnavailable || !timeline) return;
			const stepSec = Math.max(0.5, timeline.totalDurationSec / 40);
			const currentText = clockRef.current?.textContent ?? "";
			void currentText;
			if (e.key === "Home") {
				e.preventDefault();
				onSeekTime(0);
			} else if (e.key === "End") {
				e.preventDefault();
				onSeekTime(timeline.totalDurationSec);
			} else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
				e.preventDefault();
				const widthPct = Number.parseFloat(fillRef.current?.style.width ?? "0");
				const curElapsed = Number.isFinite(widthPct)
					? (widthPct / 100) * timeline.totalDurationSec
					: 0;
				const dir = e.key === "ArrowRight" ? 1 : -1;
				onSeekTime(
					clamp(curElapsed + dir * stepSec, 0, timeline.totalDurationSec),
				);
			}
		};

		return (
			<section
				aria-label="Telemetry real-time playback"
				className="shrink-0 rounded-xl border border-slate-800/90 bg-slate-900/45 px-3.5 py-2 flex flex-wrap items-center gap-x-3 gap-y-2 select-none"
			>
				{/* Transport Buttons */}
				<div className="flex items-center gap-1.5 shrink-0">
					<button
						type="button"
						disabled={isUnavailable}
						onClick={onTogglePlay}
						title={
							isPlaying
								? "Pause playback (Space)"
								: "Replay telemetry in real time (Space)"
						}
						aria-label={isPlaying ? "Pause playback" : "Play telemetry"}
						style={
							!isUnavailable
								? {
										borderColor: `${accentColor}55`,
										backgroundColor: isPlaying
											? `${accentColor}26`
											: `${accentColor}16`,
										color: accentColor,
									}
								: undefined
						}
						className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
					>
						{isPlaying ? (
							<Pause className="h-3.5 w-3.5" />
						) : (
							<Play className="h-3.5 w-3.5" />
						)}
						<span>{isPlaying ? "Pause" : "Play"}</span>
					</button>

					<button
						type="button"
						disabled={isUnavailable}
						onClick={onRestart}
						title="Restart from start of active range"
						aria-label="Restart playback"
						className="rounded-lg border border-slate-800 bg-slate-950/80 p-1.5 text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
					>
						<SkipBack className="h-3.5 w-3.5" />
					</button>

					<button
						type="button"
						disabled={isUnavailable || (!isPlaying && !hasActiveCursor)}
						onClick={onStop}
						title="Stop playback and clear playhead cursor"
						aria-label="Stop playback"
						className="rounded-lg border border-slate-800 bg-slate-950/80 p-1.5 text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
					>
						<Square className="h-3.5 w-3.5" />
					</button>

					<button
						type="button"
						disabled={isUnavailable}
						aria-pressed={loop}
						onClick={onToggleLoop}
						title={loop ? "Looping active range (on)" : "Loop active range (off)"}
						aria-label="Toggle playback loop"
						style={
							loop && !isUnavailable
								? {
										borderColor: `${accentColor}55`,
										backgroundColor: `${accentColor}18`,
										color: accentColor,
									}
								: undefined
						}
						className="rounded-lg border border-slate-800 bg-slate-950/80 p-1.5 text-slate-400 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
					>
						<Repeat className="h-3.5 w-3.5" />
					</button>
				</div>

				{/* Scrubber & Clocks */}
				<div className="flex-1 min-w-[200px] flex items-center gap-2.5">
					<div className="shrink-0 flex items-center gap-1 text-[11px] font-mono tabular-nums">
						<span ref={clockRef} className="text-slate-100 font-medium">
							00:00.0
						</span>
						<span className="text-slate-500">/</span>
						<span className="text-slate-400">
							{formatPlaybackClock(totalDurationSec)}
						</span>
					</div>

					<div
						ref={trackRef}
						role="slider"
						tabIndex={isUnavailable ? -1 : 0}
						aria-label="Playback position"
						aria-valuemin={0}
						aria-valuemax={Math.round(totalDurationSec * 10) / 10}
						aria-disabled={isUnavailable}
						onPointerDown={handlePointerDown}
						onPointerMove={handlePointerMove}
						onPointerUp={handlePointerUp}
						onPointerCancel={handlePointerUp}
						onKeyDown={handleSliderKeyDown}
						title="Click or drag to scrub telemetry playback"
						className={`relative flex-1 h-5 flex items-center touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/60 rounded ${
							isUnavailable ? "opacity-45 cursor-not-allowed" : "cursor-pointer"
						}`}
					>
						<div className="relative w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
							<div
								ref={fillRef}
								style={{ width: "0%", backgroundColor: accentColor }}
								className="absolute inset-y-0 left-0 rounded-full"
							/>
						</div>
						<div
							ref={thumbRef}
							style={{ left: "0%", backgroundColor: accentColor }}
							className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 h-3 w-3 rounded-full ring-2 ring-slate-950 shadow-sm pointer-events-none"
						/>
					</div>

					<span
						ref={axisRef}
						title="Current playhead axis position"
						className="hidden sm:inline-flex shrink-0 min-w-[5.25rem] justify-end rounded border border-slate-800 bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-300"
					>
						—
					</span>

					{isSliced && (
						<span className="hidden lg:inline-flex shrink-0 rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-mono text-cyan-700 dark:text-cyan-300">
							Slice
						</span>
					)}
				</div>

				{/* Speed Multiplier Controls */}
				<div className="ml-auto flex items-center gap-1.5 shrink-0">
					<span className="hidden md:inline text-[10px] font-semibold uppercase tracking-wider text-slate-500">
						Speed
					</span>
					<div
						role="group"
						aria-label="Playback speed"
						className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-950/80 p-0.5"
					>
						{PLAYBACK_SPEEDS.map((s) => {
							const active = speed === s;
							return (
								<button
									key={s}
									type="button"
									disabled={isUnavailable}
									aria-pressed={active}
									onClick={() => onChangeSpeed(s)}
									style={
										active
											? {
													backgroundColor: `${accentColor}22`,
													color: accentColor,
												}
											: undefined
									}
									className={`rounded-md px-1.5 py-0.5 text-[10px] font-mono tabular-nums transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
										active
											? "font-semibold"
											: "text-slate-400 hover:text-slate-200"
									}`}
								>
									{s}×
								</button>
							);
						})}
					</div>
				</div>
			</section>
		);
	},
);
