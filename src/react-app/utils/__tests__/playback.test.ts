/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { QueryResult } from "../../types/telemetry";
import {
	buildPlaybackTimeline,
	findPlaybackIndexAtTime,
	formatPlaybackClock,
	getElapsedForIndex,
	PLAYBACK_SPEEDS,
} from "../playback";
import { FULL_SLICE } from "../slice";

function makeResult(columnData: Record<string, number[]>, rowCount: number): QueryResult {
	return {
		columns: Object.keys(columnData),
		columnData,
		rowCount,
		executionTimeMs: 1,
		sql: "",
	};
}

describe("Telemetry Playback Timeline", () => {
	test("builds real-time timeline from playbackTimeColumn and handles leading NaNs and slicing", () => {
		const res = makeResult(
			{
				distance_m: [0, 100, 200, 300, 400],
				lap_time_s: [Number.NaN, 1.5, 3.0, 5.2, 7.0],
			},
			5,
		);

		const full = buildPlaybackTimeline(res, "distance_m", "lap_time_s", FULL_SLICE);
		expect(full).not.toBeNull();
		expect(full?.startIdx).toBe(0);
		expect(full?.endIdx).toBe(4);
		expect(full?.totalDurationSec).toBeCloseTo(5.5, 5);
		expect(findPlaybackIndexAtTime(full!, 0)).toBe(0);
		expect(findPlaybackIndexAtTime(full!, 1.49)).toBe(1);
		expect(findPlaybackIndexAtTime(full!, 1.5)).toBe(2);
		expect(findPlaybackIndexAtTime(full!, 10)).toBe(4);
		expect(getElapsedForIndex(full!, 3)).toBeCloseTo(3.7, 5);

		const sliced = buildPlaybackTimeline(res, "distance_m", "lap_time_s", {
			startPct: 25,
			endPct: 75,
		});
		expect(sliced?.startIdx).toBe(1);
		expect(sliced?.endIdx).toBe(3);
		expect(sliced?.totalDurationSec).toBeCloseTo(3.7, 5);
	});

	test("falls back to speed-integrated pacing and uniform pacing for custom SQL", () => {
		const speedOnly = makeResult(
			{
				distance_m: [0, 100, 200],
				speed_kph: [72, 72, 72], // 20 m/s -> 5s per 100m -> 10s total
			},
			3,
		);
		const speedTl = buildPlaybackTimeline(speedOnly, "distance_m", "lap_time_s", FULL_SLICE);
		expect(speedTl?.totalDurationSec).toBeCloseTo(10, 4);

		const bareOnly = makeResult({ x_idx: [0, 1, 2, 3] }, 4);
		const uniformTl = buildPlaybackTimeline(bareOnly, "x_idx", undefined, FULL_SLICE);
		expect(uniformTl?.totalDurationSec).toBe(20);

		const tooShort = buildPlaybackTimeline(makeResult({ x: [1] }, 1), "x", undefined, FULL_SLICE);
		expect(tooShort).toBeNull();
	});

	test("formats playback clocks cleanly across seconds, minutes, and hours", () => {
		expect(formatPlaybackClock(0)).toBe("00:00.0");
		expect(formatPlaybackClock(24.34)).toBe("00:24.3");
		expect(formatPlaybackClock(65.8)).toBe("01:05.8");
		expect(formatPlaybackClock(5000)).toBe("1:23:20.0");
		expect(formatPlaybackClock(152.4, "T+")).toBe("T+02:32.4");
		expect([...PLAYBACK_SPEEDS]).toEqual([1, 5, 10, 25, 50, 100]);
	});
});
