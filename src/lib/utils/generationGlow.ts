/**
 * Turns how fast a model is answering into how the input frame should move.
 *
 * The point of animating the frame at all is that it says something. A fixed
 * spinner says only "busy", which the stop button already says. Speed is the
 * one thing about a running generation that changes moment to moment and that
 * a person can feel: a local 3B model racing along and a 70B model grinding
 * through a long prompt should not look the same.
 */

export const GLOW_STYLES = [
	'off',
	'sweep',
	'pulse',
	'aurora',
	'nebula',
	'ripple',
	'meter'
] as const;
export type GlowStyle = (typeof GLOW_STYLES)[number];

/**
 * Styles that light the field itself, not only its edge.
 *
 * These carry drifting blobs behind the text, so they cost more than a ring and
 * are only built when one is actually chosen.
 */
const INTERIOR_STYLES = new Set<GlowStyle>(['aurora', 'nebula']);

/** Styles that answer to each arrival of text rather than to a smoothed rate. */
const ARRIVAL_STYLES = new Set<GlowStyle>(['ripple']);

export const respondsToArrivals = (style: GlowStyle): boolean => ARRIVAL_STYLES.has(style);

/** Styles that draw the recent history of the rate rather than its present value. */
export const showsHistory = (style: GlowStyle): boolean => style === 'meter';

export const hasInterior = (style: GlowStyle): boolean => INTERIOR_STYLES.has(style);

/**
 * The range worth distinguishing, in tokens per second.
 *
 * Below the floor everything feels stalled and above the ceiling everything
 * feels instant, so neither end needs more resolution. Local models sit in the
 * single digits, hosted ones in the high tens; a logarithmic curve gives both
 * ends room instead of flattening the slow end into nothing.
 */
const SLOW = 2;
const FAST = 120;

/**
 * What the frame is saying right now, beyond speed.
 *
 * Speed is the message during an ordinary answer. The other two moods exist
 * because the frame's job is to say what the machinery is doing, and a
 * compaction or a failure is not a speed of answering — it is a different
 * thing happening, which wants a different colour rather than a different
 * tempo of the same one.
 */
export type GlowMood = 'active' | 'compacting' | 'errored';

export type GlowMotion = {
	/** 0 while stalled, 1 at full tilt. */
	energy: number;
	/** Seconds for one full turn of the sweep. */
	durationSeconds: number;
	/** 0..1, how present the effect is. */
	opacity: number;
	/** Extra blur radius in pixels for the outer bloom. */
	bloomPx: number;
	/** How far light reaches past the frame, in pixels. 0 when switched off. */
	spillPx: number;
	/** Which condition the frame is expressing; picks the palette. */
	mood: GlowMood;
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * How lively the frame should be for a given rate.
 *
 * `null` means no rate is known yet, which is not the same as slow: a stream
 * that has not produced a token is working on the prompt, and saying so with a
 * near-still frame is more honest than pretending it is crawling.
 */
export const glowMotion = (
	tokensPerSecond: number | null | undefined,
	options: {
		prefilling?: boolean;
		speedScale?: number;
		intensity?: number;
		spill?: number;
		/**
		 * How full the context window is, 0 to 1, or null when the window is
		 * not known. A heavy turn reads as a heavy turn: the frame slows and
		 * settles as the prompt approaches what the server can hold, so the
		 * last turns of a full chat feel different from the first.
		 */
		pressure?: number | null;
		/** Context compaction is running. The frame goes amber and slow. */
		compacting?: boolean;
		/** The running answer failed. The frame goes red as it leaves. */
		errored?: boolean;
	} = {}
): GlowMotion => {
	const speedScale = clamp(options.speedScale ?? 1, 0.25, 3);
	const intensity = clamp(options.intensity ?? 1, 0, 2);
	const spill = clamp(options.spill ?? 1, 0, 2);
	const pressure =
		typeof options.pressure === 'number' && Number.isFinite(options.pressure)
			? clamp(options.pressure, 0, 1)
			: 0;

	let energy: number;
	if (options.prefilling) {
		// Reading the prompt: alive, but not producing anything yet.
		energy = 0.12;
	} else if (typeof tokensPerSecond !== 'number' || !Number.isFinite(tokensPerSecond)) {
		// Streaming with nothing measured yet. Halfway is the honest guess.
		energy = 0.5;
	} else {
		const rate = clamp(tokensPerSecond, SLOW, FAST);
		energy = Math.log(rate / SLOW) / Math.log(FAST / SLOW);
	}

	// A nearly-full window makes every turn heavier: less liveliness, and a
	// longer turn on top of it. Both push in the same direction the fill bar
	// already does, so the frame stops contradicting the panel.
	energy = clamp(energy * (1 - 0.4 * pressure), 0, 1);

	const mood: GlowMood = options.compacting
		? 'compacting'
		: options.errored
			? 'errored'
			: 'active';

	if (mood === 'compacting') {
		/*
		 * Compaction is slow, deliberate work that happens beside the answer,
		 * not a rate to be measured. Capping the energy and stretching the turn
		 * to a slow breath keeps the frame out of the speed business entirely;
		 * the amber palette does the saying.
		 */
		energy = Math.min(energy, 0.3);
	}

	/*
	 * A full turn takes six seconds when barely moving and one when flying,
	 * lengthened by context pressure and floored while compacting.
	 *
	 * Rounded to the same two decimals the CSS variable is written with. The
	 * frame's phase is corrected whenever this changes, and correcting it
	 * against a number the stylesheet never received would push the light off
	 * by exactly the difference.
	 */
	let durationSeconds = clamp(6 - energy * 5, 0.6, 12) * (1 + 0.7 * pressure);
	if (mood === 'compacting') {
		durationSeconds = Math.max(durationSeconds, 3.5);
	}
	durationSeconds = Math.round((durationSeconds / speedScale) * 100) / 100;

	return {
		energy,
		durationSeconds,
		opacity: clamp((0.35 + energy * 0.45) * intensity, 0, 1),
		bloomPx: Math.round(clamp((6 + energy * 14) * intensity, 0, 40)),
		/*
		 * How far the light reaches is the setting's business alone, not the
		 * rate's. A reach that grew and shrank with every reading would have the
		 * browser redraw a wide blur several times a second, and a frame whose
		 * size breathes reads as unsteady rather than as fast. Speed is already
		 * being said, by the band travelling round the edge.
		 */
		spillPx: intensity === 0 ? 0 : Math.round(clamp(spill * 22, 0, 60)),
		mood
	};
};

/**
 * How many tokens to see before fixing the pace for this answer.
 *
 * The reported rate is a running average, so it is noisy at first and settles
 * as tokens accumulate. Around here the estimate is within roughly a sixth of
 * the truth, which on a logarithmic curve from 2 to 120 is a fifth of a second
 * on a turn of two and a half — closer than anyone can see, and soon enough at
 * any speed that the frame is not stuck at a placeholder pace for long.
 */
export const PACE_SETTLE_TOKENS = 32;

/**
 * The rate to draw at: measured once, early, and then held for the answer.
 *
 * Following the live rate meant every reading changed the turn duration, the
 * brightness and the bloom radius together, several times a second. Each of
 * those is a perturbation of its own — a re-synced animation clock, a fade
 * restarted before it finished, a blurred layer re-rasterised — and together
 * they made a frame that was never still. That reads as broken, whatever any
 * single measurement says about it.
 *
 * What the frame is for survives being held: a local model grinding along and
 * a hosted one racing still look nothing alike. What is lost is second-by-
 * second responsiveness within one answer, which nobody was reading anyway.
 */
export const settledRate = (
	reported: number | null | undefined,
	held: number | null,
	tokens: number,
	settleAt: number = PACE_SETTLE_TOKENS
): number | null => {
	if (held !== null) {
		return held;
	}
	if (typeof reported !== 'number' || !Number.isFinite(reported) || reported <= 0) {
		return null;
	}
	return tokens >= settleAt ? reported : null;
};

/**
 * Animations whose duration is a fixed multiple of `--glow-duration`.
 *
 * Changing a running animation's duration keeps the elapsed time and recomputes
 * the progress from it, so the light lurches to wherever `(t mod D) / D` now
 * lands — measured at 349 degrees against an expected 7. The jump does not get
 * smaller when the duration changes by less: past the first turn the two
 * remainders have nothing to do with each other.
 *
 * Every one of these scales by the same factor as `--glow-duration` does, so
 * multiplying each of their clocks by that factor holds the progress exactly
 * where it was. The grain and the ripple rings are left out on purpose: their
 * durations are fixed, and stretching their clocks would be the bug rather than
 * the cure.
 */
export const PACED_ANIMATIONS = new Set([
	'glow-turn',
	'glow-breathe',
	'glow-drift-a',
	'glow-drift-b',
	'glow-drift-c'
]);

/**
 * Whether a running animation is one of those, by the name the browser reports.
 *
 * Svelte rewrites every `@keyframes` name in a component to `svelte-<hash>-`
 * plus the original, so what comes back from `getAnimations()` is never the
 * name written in the stylesheet. Comparing the two directly matched nothing at
 * all, and the correction below it quietly did nothing for as long as it
 * existed — the technique had been proven on a plain stylesheet, which is
 * exactly the one place the rewriting does not happen.
 *
 * Anchored at both ends rather than a substring test, so a name that merely
 * ends in one of these is not swept up with them.
 */
const SCOPED = /^(?:svelte-[a-z0-9]+-)?(.+)$/;

export const isPacedAnimation = (name: string | null | undefined): boolean => {
	const match = SCOPED.exec((name ?? '').trim());
	return match ? PACED_ANIMATIONS.has(match[1]) : false;
};

/**
 * How much to stretch those clocks when the pace changes, or null for nothing
 * to do.
 *
 * The first reading has nothing to compare against, and a pace that has not
 * moved needs no correction — touching the clocks either time would be motion
 * introduced by the fix.
 */
export const rephaseFactor = (
	previous: number | null | undefined,
	next: number | null | undefined
): number | null => {
	if (
		typeof previous !== 'number' ||
		typeof next !== 'number' ||
		!Number.isFinite(previous) ||
		!Number.isFinite(next) ||
		previous <= 0 ||
		next <= 0 ||
		previous === next
	) {
		return null;
	}
	return next / previous;
};

/** The CSS custom properties a frame needs, ready to drop on an element. */
export const glowVariables = (motion: GlowMotion): Record<string, string> => ({
	'--glow-duration': `${motion.durationSeconds.toFixed(2)}s`,
	'--glow-opacity': motion.opacity.toFixed(3),
	'--glow-bloom': `${motion.bloomPx}px`,
	'--glow-spill': `${motion.spillPx}px`,
	'--glow-energy': motion.energy.toFixed(3)
});

/** Serialises those properties for a `style` attribute. */
export const glowStyleAttribute = (motion: GlowMotion): string =>
	Object.entries(glowVariables(motion))
		.map(([name, value]) => `${name}: ${value}`)
		.join('; ');

/**
 * Whether enough has passed to emit another ripple.
 *
 * Tokens arrive many times a second, and a ring for every one of them would be
 * a strobe rather than a rhythm. Rings are spaced far enough apart to be told
 * apart, so a fast model rings steadily rather than blurring into a haze.
 */
export const RIPPLE_MIN_GAP_MS = 110;

export const shouldRipple = (lastAt: number, now: number, minGapMs = RIPPLE_MIN_GAP_MS): boolean =>
	now - lastAt >= minGapMs;

/** How many samples of the rate the meter keeps. */
export const METER_SAMPLES = 32;

/**
 * Adds one reading to the rolling history, dropping the oldest.
 *
 * A reading that could not be taken is kept as a zero rather than skipped: a
 * stall is part of the shape of a generation, and closing the gap would hide
 * exactly the moment worth seeing.
 */
export const pushRate = (
	history: number[],
	rate: number | null | undefined,
	max = METER_SAMPLES
): number[] => {
	const value = typeof rate === 'number' && Number.isFinite(rate) && rate > 0 ? rate : 0;
	const next = [...history, value];
	return next.length > max ? next.slice(next.length - max) : next;
};

/**
 * Bar heights from 0 to 1 for the meter, scaled to the tallest reading seen.
 *
 * Scaling to the window's own peak rather than to a fixed ceiling keeps the
 * shape legible whether a model runs at four tokens a second or at ninety;
 * what is being shown is how steady it is, not how it compares to some other
 * model.
 */
export const meterBars = (history: number[], count = METER_SAMPLES): number[] => {
	const window = history.slice(-count);
	if (window.length === 0) {
		return [];
	}

	const peak = Math.max(...window);
	if (peak <= 0) {
		return window.map(() => 0);
	}

	// A floor keeps a bar visible at a rate too low to draw otherwise, so the
	// meter reads as quiet rather than as broken.
	return window.map((value) => Math.max(0.06, Math.min(1, value / peak)));
};

/**
 * How much of the frame the prompt has been read through, 0 to 1.
 *
 * The wait before the first token is the least explained part of a generation,
 * and on a long prompt it is also the longest. Where a provider reports its
 * progress, the frame can fill with it instead of spinning through it.
 */
export const prefillFraction = (
	prefill: { percent?: number } | null | undefined
): number | null => {
	const percent = prefill?.percent;
	if (typeof percent !== 'number' || !Number.isFinite(percent)) {
		return null;
	}
	// Providers report this as a percentage in some builds and a fraction in
	// others; both mean the same thing and both have to land in 0..1.
	const fraction = percent > 1 ? percent / 100 : percent;
	return Math.min(1, Math.max(0, fraction));
};

/**
 * The assistant message being written right now, or null when none is.
 *
 * There is a `generating` flag nearby, and it is the wrong one: it is raised
 * only on the merge-of-agents path, so on an ordinary answer it stays false
 * from beginning to end. What actually marks a running answer is an assistant
 * message that has not been marked done - which is what the rest of the chat
 * checks, and what this returns.
 */
export const streamingAssistantMessage = <T extends { role?: string; done?: boolean }>(
	history:
		| {
				currentId?: string | null;
				messages?: Record<string, T> | null;
		  }
		| null
		| undefined
): T | null => {
	const id = history?.currentId;
	if (!id) {
		return null;
	}
	const message = history?.messages?.[id];
	if (!message || message.role !== 'assistant' || message.done === true) {
		return null;
	}
	return message;
};
