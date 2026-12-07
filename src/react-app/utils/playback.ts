import type { QueryResult, TelemetryColumn } from "../types/telemetry";
import {
	clamp,
	getAxisBounds,
	isSliceActive,
	sliceWindowToRange,
	type SliceWindow,
} from "./slice";

export const PLAYBACK_SPEEDS = [0.5, 1, 2, 5, 10, 25] as const;
export type PlaybackSpeed = (typeof PLAYBACK_SPEEDS)[number];

export interface PlaybackTimeline {
	startIdx: number;
	endIdx: number;
	timesSec: Float64Array;
	totalDurationSec: number;
	isRealTime: boolean;
}

function buildTimesFromColumn(
	col: TelemetryColumn,
	startIdx: number,
	endIdx: number,
): Float64Array | null {
	const len = endIdx - startIdx + 1;
	if (len < 2) return null;

	let firstFiniteVal = Number.NaN;
	for (let k = 0; k < len; k++) {
		const v = Number(col[startIdx + k]);
		if (Number.isFinite(v)) {
			firstFiniteVal = v;
			break;
		}
	}
	if (!Number.isFinite(firstFiniteVal)) return null;

	const timesSec = new Float64Array(len);
	let lastRel = 0;
	for (let k = 0; k < len; k++) {
		const v = Number(col[startIdx + k]);
		if (Number.isFinite(v)) {
			lastRel = Math.max(lastRel, v - firstFiniteVal);
		}
		timesSec[k] = lastRel;
	}

	return lastRel > 1e-6 ? timesSec : null;
}

function buildTimesFromSpeed(
	xArr: TelemetryColumn,
	speedArr: TelemetryColumn,
	startIdx: number,
	endIdx: number,
): Float64Array | null {
	const len = endIdx - startIdx + 1;
	if (len < 2) return null;

	const timesSec = new Float64Array(len);
	let accum = 0;
	let prevX = Number(xArr[startIdx]);
	for (let k = 1; k < len; k++) {
		const x = Number(xArr[startIdx + k]);
		const spdKph = Number(speedArr[startIdx + k]);
		const dx = Number.isFinite(x) && Number.isFinite(prevX) ? Math.max(0, x - prevX) : 0;
		const speedMps = Number.isFinite(spdKph) ? Math.max(5, spdKph / 3.6) : 30;
		accum += dx / speedMps;
		timesSec[k] = accum;
		if (Number.isFinite(x)) prevX = x;
	}

	return accum > 1e-6 ? timesSec : null;
}

export function buildPlaybackTimeline(
	result: QueryResult | null,
	xColumn: string,
	playbackTimeColumn: string | undefined,
	sliceWindow: SliceWindow,
): PlaybackTimeline | null {
	if (!result || result.rowCount < 2) return null;
	const n = result.rowCount;
	const xArr = result.columnData[xColumn];
	if (!xArr || xArr.length < n) return null;

	let startIdx = 0;
	let endIdx = n - 1;
	if (isSliceActive(sliceWindow)) {
		const { xMin, xMax } = getAxisBounds(xArr, n);
		const { startVal, endVal } = sliceWindowToRange(sliceWindow, xMin, xMax);
		let first = -1;
		let last = -1;
		for (let i = 0; i < n; i++) {
			const xv = Number(xArr[i]);
			if (!Number.isFinite(xv)) continue;
			if (xv >= startVal && xv <= endVal) {
				if (first === -1) first = i;
				last = i;
			}
		}
		if (first === -1 || last <= first) return null;
		startIdx = first;
		endIdx = last;
	}

	const len = endIdx - startIdx + 1;
	if (len < 2) return null;

	const timeCol = playbackTimeColumn
		? result.columnData[playbackTimeColumn]
		: undefined;
	const fromTimeCol = timeCol ? buildTimesFromColumn(timeCol, startIdx, endIdx) : null;
	if (fromTimeCol) {
		return {
			startIdx,
			endIdx,
			timesSec: fromTimeCol,
			totalDurationSec: fromTimeCol[len - 1],
			isRealTime: true,
		};
	}

	const speedCol = result.columnData.speed_kph;
	const fromSpeed = speedCol
		? buildTimesFromSpeed(xArr, speedCol, startIdx, endIdx)
		: null;
	if (fromSpeed) {
		return {
			startIdx,
			endIdx,
			timesSec: fromSpeed,
			totalDurationSec: fromSpeed[len - 1],
			isRealTime: true,
		};
	}

	const fallbackDuration = 20;
	const timesSec = new Float64Array(len);
	for (let k = 0; k < len; k++) {
		timesSec[k] = (k / (len - 1)) * fallbackDuration;
	}
	return {
		startIdx,
		endIdx,
		timesSec,
		totalDurationSec: fallbackDuration,
		isRealTime: false,
	};
}

export function findPlaybackIndexAtTime(
	timeline: PlaybackTimeline,
	elapsedSec: number,
): number {
	const t = clamp(elapsedSec, 0, timeline.totalDurationSec);
	const { timesSec, startIdx } = timeline;
	if (t <= 0) return startIdx;
	let lo = 0;
	let hi = timesSec.length - 1;
	while (lo < hi) {
		const mid = (lo + hi + 1) >> 1;
		if (timesSec[mid] <= t) lo = mid;
		else hi = mid - 1;
	}
	return startIdx + lo;
}

export function getElapsedForIndex(
	timeline: PlaybackTimeline,
	index: number,
): number {
	const localIdx = clamp(
		index - timeline.startIdx,
		0,
		timeline.timesSec.length - 1,
	);
	return timeline.timesSec[localIdx] ?? 0;
}

export function formatPlaybackClock(seconds: number): string {
	const s = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
	const totalTenths = Math.floor(s * 10 + 1e-6);
	const tenths = totalTenths % 10;
	const totalWholeSec = Math.floor(totalTenths / 10);
	const secs = totalWholeSec % 60;
	const totalMin = Math.floor(totalWholeSec / 60);
	const mins = totalMin % 60;
	const hrs = Math.floor(totalMin / 60);

	const secStr = `${String(secs).padStart(2, "0")}.${tenths}`;
	if (hrs > 0) {
		return `${hrs}:${String(mins).padStart(2, "0")}:${secStr}`;
	}
	return `${String(mins).padStart(2, "0")}:${secStr}`;
}
