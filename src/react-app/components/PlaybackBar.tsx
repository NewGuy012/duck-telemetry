import {
	forwardRef,
	useCallback,
	useImperativeHandle,
	useRef,
	type KeyboardEvent,
	type PointerEvent,
} from "react";
import { Pause, Play, Repeat, SkipBack, Square } from "./icons";
import type { HudConfig, QueryResult, RegimeConfig } from "../types/telemetry";
import {
	formatPlaybackClock,
	PLAYBACK_SPEEDS,
	type PlaybackSpeed,
	type PlaybackTimeline,
} from "../utils/playback";
import { clamp, formatAxisValue } from "../utils/slice";

export interface PlaybackBarHandle {
	setCursor: (index: number | null, elapsedSec: number) => void;
}

interface PlaybackBarProps {
	timeline: PlaybackTimeline | null;
	queryResult: QueryResult | null;
	xColumn: string;
	xUnit: string;
	accentColor: string;
	hud?: HudConfig;
	regime?: RegimeConfig;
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

const formatAxisDisplay = (v: number, unit: string): string =>
	!Number.isFinite(v) ? "—" : unit ? `${formatAxisValue(v)} ${unit}` : formatAxisValue(v);

export const PlaybackBar = forwardRef<PlaybackBarHandle, PlaybackBarProps>(
	function PlaybackBar(
		{
			timeline,
			queryResult,
			xColumn,
			xUnit,
			accentColor,
			hud,
			regime,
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
		const phaseDotRef = useRef<HTMLSpanElement | null>(null);
		const phaseTextRef = useRef<HTMLSpanElement | null>(null);
		const beaconRef = useRef<HTMLSpanElement | null>(null);
		const gaugeValRefs = useRef<Array<HTMLSpanElement | null>>([]);
		const gaugeBarRefs = useRef<Array<HTMLDivElement | null>>([]);
		const draggingRef = useRef(false);
		const elapsedRef = useRef(0);

		const isUnavailable = disabled || !timeline;
		const totalDurationSec = timeline?.totalDurationSec ?? 0;
		const clockPrefix = hud?.clockPrefix ?? "";

		const applyCursorDom = useCallback(
			(index: number | null, elapsedSec: number) => {
				const dur = timeline?.totalDurationSec ?? 0;
				const clampedElapsed = index !== null ? clamp(elapsedSec, 0, dur) : 0;
				elapsedRef.current = clampedElapsed;
				const pct = index !== null && dur > 0 ? clamp((clampedElapsed / dur) * 100, 0, 100) : 0;

				if (fillRef.current) fillRef.current.style.width = `${pct}%`;
				if (thumbRef.current) thumbRef.current.style.left = `${pct}%`;
				if (trackRef.current) {
					trackRef.current.setAttribute("aria-valuenow", String(Math.round(clampedElapsed * 10) / 10));
				}
				if (clockRef.current) {
					clockRef.current.textContent = formatPlaybackClock(clampedElapsed, clockPrefix);
				}
				if (axisRef.current) {
					const rawAxis = index !== null ? Number(queryResult?.columnData[xColumn]?.[index]) : Number.NaN;
					axisRef.current.textContent = formatAxisDisplay(rawAxis, xUnit);
				}

				// Imperative 60fps Mission Telemetry HUD updates (zero React re-renders).
				if (hud) {
					const hasRow = index !== null && queryResult !== null && index >= 0 && index < queryResult.rowCount;
					if (hud.phaseColumn && phaseTextRef.current) {
						const rawPhase = hasRow ? String(queryResult.columnData[hud.phaseColumn]?.[index] ?? "") : "";
						phaseTextRef.current.textContent = rawPhase ? rawPhase.toUpperCase() : "STANDBY";
						if (phaseDotRef.current) {
							phaseDotRef.current.style.backgroundColor = rawPhase
								? (regime?.colors[rawPhase] ?? accentColor)
								: "#64748b";
						}
					}
					if (hud.alertColumn && beaconRef.current) {
						const alertActive = hasRow && Number(queryResult.columnData[hud.alertColumn]?.[index]) >= 1;
						beaconRef.current.dataset.alert = alertActive ? "true" : "false";
						beaconRef.current.textContent = alertActive ? (hud.alertLabel ?? "ALERT") : "NOMINAL";
					}
					hud.gauges.forEach((g, idx) => {
						const valEl = gaugeValRefs.current[idx];
						const barEl = gaugeBarRefs.current[idx];
						const num = hasRow ? Number(queryResult.columnData[g.column]?.[index]) : Number.NaN;
						if (valEl) {
							const dec = g.decimals ?? 1;
							valEl.textContent = Number.isFinite(num)
								? `${dec === 0 ? Math.round(num).toLocaleString() : num.toFixed(dec)}`
								: "—";
						}
						if (barEl) {
							const norm = Number.isFinite(num)
								? clamp(((num - g.min) / Math.max(g.max - g.min, 1e-6)) * 100, 0, 100)
								: 0;
							barEl.style.width = `${norm}%`;
						}
					});
				}
			},
			[timeline, queryResult, xColumn, xUnit, clockPrefix, hud, regime, accentColor],
		);

		useImperativeHandle(ref, () => ({ setCursor: applyCursorDom }), [applyCursorDom]);

		const seekFromClientX = useCallback(
			(clientX: number) => {
				if (!trackRef.current || !timeline || timeline.totalDurationSec <= 0) return;
				const rect = trackRef.current.getBoundingClientRect();
				const frac = clamp((clientX - rect.left) / Math.max(rect.width, 1), 0, 1);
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
			if (draggingRef.current) seekFromClientX(e.clientX);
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
			if (e.key === "Home") { e.preventDefault(); onSeekTime(0); }
			else if (e.key === "End") { e.preventDefault(); onSeekTime(timeline.totalDurationSec); }
			else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
				e.preventDefault();
				onSeekTime(clamp(elapsedRef.current + (e.key === "ArrowRight" ? 1 : -1) * stepSec, 0, timeline.totalDurationSec));
			}
		};

		return (
			<section
				aria-label="Telemetry real-time playback"
				className="shrink-0 border-t border-slate-800 bg-slate-900/75 select-none"
			>
				{hud && (
					<div className="border-b border-slate-800/80 bg-slate-950/85 px-3 py-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
						<div className="flex items-center gap-2 shrink-0">
							{hud.phaseColumn && (
								<span className="inline-flex items-center gap-1.5 rounded-xs border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-[0.12em] text-slate-200">
									<span ref={phaseDotRef} className="h-1.5 w-1.5 rounded-full bg-slate-600 shrink-0" />
									<span ref={phaseTextRef}>STANDBY</span>
								</span>
							)}
							{hud.alertColumn && (
								<span
									ref={beaconRef}
									data-alert="false"
									className="inline-flex items-center rounded-xs border px-1.5 py-0.5 text-[9px] font-mono font-semibold uppercase tracking-[0.14em] border-emerald-500/35 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 data-[alert=true]:border-rose-500/60 data-[alert=true]:bg-rose-500/20 data-[alert=true]:text-rose-500 dark:data-[alert=true]:text-rose-300 transition-colors"
								>
									NOMINAL
								</span>
							)}
						</div>

						<div className="flex-1 min-w-[220px] grid grid-cols-2 sm:grid-cols-4 gap-2">
							{hud.gauges.map((g, idx) => (
								<div key={g.column} className="flex flex-col gap-0.5 min-w-0">
									<div className="flex items-baseline justify-between gap-1 text-[10px] font-mono leading-none">
										<span className="text-slate-500 uppercase tracking-[0.12em]">{g.label}</span>
										<span className="tabular-nums text-slate-100 font-semibold truncate">
											<span ref={(el) => { gaugeValRefs.current[idx] = el; }}>—</span>
											{g.unit && <span className="ml-0.5 text-[9px] text-slate-500 font-normal">{g.unit}</span>}
										</span>
									</div>
									<div className="h-[2px] w-full bg-slate-800 overflow-hidden">
										<div
											ref={(el) => { gaugeBarRefs.current[idx] = el; }}
											style={{ width: "0%", backgroundColor: g.color ?? accentColor }}
											className="h-full"
										/>
									</div>
								</div>
							))}
						</div>
					</div>
				)}

				<div className="flex flex-col">
					<div className="px-3 pt-2 pb-1 flex items-center gap-2.5">
						<div className="shrink-0 flex items-center gap-1 text-[11px] font-mono tabular-nums">
							<span ref={clockRef} className="text-slate-50 font-semibold">
								{formatPlaybackClock(0, clockPrefix)}
							</span>
							<span className="text-slate-600">/</span>
							<span className="text-slate-400">
								{formatPlaybackClock(totalDurationSec, clockPrefix)}
							</span>
						</div>

						<div
							ref={trackRef}
							role="slider"
							tabIndex={isUnavailable ? -1 : 0}
							aria-label="Playback position"
							aria-valuemin={0}
							aria-valuemax={Math.round(totalDurationSec * 10) / 10}
							aria-valuenow={0}
							aria-disabled={isUnavailable}
							onPointerDown={handlePointerDown}
							onPointerMove={handlePointerMove}
							onPointerUp={handlePointerUp}
							onPointerCancel={handlePointerUp}
							onKeyDown={handleSliderKeyDown}
							className={`relative flex-1 min-w-[80px] h-5 flex items-center touch-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ${isUnavailable ? "opacity-45 cursor-not-allowed" : "cursor-pointer"}`}
						>
							<div className="relative w-full h-1.5 rounded-full bg-slate-700 overflow-hidden">
								<div ref={fillRef} style={{ backgroundColor: accentColor }} className="absolute inset-y-0 left-0 w-0" />
							</div>
							<div ref={thumbRef} style={{ backgroundColor: accentColor }} className="absolute top-1/2 left-0 -translate-x-1/2 -translate-y-1/2 h-3 w-3 rounded-full ring-2 ring-slate-950 pointer-events-none" />
						</div>

						<span ref={axisRef} className="hidden sm:inline-flex shrink-0 min-w-[4.75rem] justify-end rounded-xs border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-slate-300">
							—
						</span>

						{isSliced && (
							<span className="hidden lg:inline-flex shrink-0 rounded-xs border border-sky-400/35 bg-sky-400/10 px-1.5 py-0.5 text-[10px] font-mono uppercase tracking-wider text-sky-300">
								Slice
							</span>
						)}
					</div>

					<div className="px-3 pb-2 pt-0.5 flex flex-wrap items-center justify-between gap-2">
						<div className="flex items-center gap-1.5 shrink-0">
							<button
								type="button"
								disabled={isUnavailable}
								onClick={onRestart}
								title="Restart from beginning"
								aria-label="Restart playback"
								className="h-7 inline-flex items-center justify-center rounded-xs border border-slate-800 bg-slate-950 px-2 text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
							>
								<SkipBack className="h-3.5 w-3.5" />
							</button>

							<button
								type="button"
								disabled={isUnavailable}
								onClick={onTogglePlay}
								title={isPlaying ? "Pause playback (Space)" : "Play telemetry (Space)"}
								aria-label={isPlaying ? "Pause playback" : "Play telemetry"}
								style={!isUnavailable ? { borderColor: `${accentColor}66`, backgroundColor: isPlaying ? `${accentColor}26` : `${accentColor}14`, color: accentColor } : undefined}
								className="h-7 inline-flex items-center gap-1.5 rounded-xs border border-slate-800 bg-slate-950 px-3 text-[11px] font-mono font-semibold uppercase tracking-wider transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
							>
								{isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
								<span>{isPlaying ? "Pause" : "Play"}</span>
							</button>

							<button
								type="button"
								disabled={isUnavailable || (!isPlaying && !hasActiveCursor)}
								onClick={onStop}
								title="Stop playback and clear cursor"
								aria-label="Stop playback"
								className="h-7 inline-flex items-center justify-center rounded-xs border border-slate-800 bg-slate-950 px-2 text-slate-300 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
							>
								<Square className="h-3.5 w-3.5" />
							</button>
						</div>

						<div className="flex items-center gap-2 shrink-0">
							<button
								type="button"
								disabled={isUnavailable}
								aria-pressed={loop}
								onClick={onToggleLoop}
								title={loop ? "Disable loop playback" : "Loop playback"}
								aria-label="Toggle playback loop"
								style={loop && !isUnavailable ? { borderColor: `${accentColor}66`, backgroundColor: `${accentColor}18`, color: accentColor } : undefined}
								className="h-7 inline-flex items-center gap-1.5 rounded-xs border border-slate-800 bg-slate-950 px-2 text-[10px] font-mono uppercase tracking-wider text-slate-400 hover:border-slate-700 hover:text-slate-100 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
							>
								<Repeat className="h-3 w-3" />
								<span>Loop</span>
							</button>

							<label className="flex items-center gap-1.5 shrink-0 text-[10px] font-mono uppercase tracking-wider text-slate-400">
								<span>Speed</span>
								<select
									disabled={isUnavailable}
									value={speed}
									onChange={(e) => onChangeSpeed(Number(e.target.value) as PlaybackSpeed)}
									aria-label="Playback speed"
									className="h-7 rounded-xs border border-slate-700/80 bg-slate-950 px-1.5 text-[11px] font-mono tabular-nums text-slate-100 focus:border-sky-400/60 focus:outline-none cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
								>
									{PLAYBACK_SPEEDS.map((s) => (
										<option key={s} value={s}>{s}×</option>
									))}
								</select>
							</label>
						</div>
					</div>
				</div>
			</section>
		);
	},
);
