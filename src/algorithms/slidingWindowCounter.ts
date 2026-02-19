import { SlidingWindowState, RateLimitResult } from "../config/rateLimitConfig";

export class SlidingWindowCounter {
    private windowSize: number;
    private maxRequests: number;
    private windows: Map<string, SlidingWindowState>;

    constructor(windowSizeSeconds: number, maxRequests: number) {
        this.windowSize = windowSizeSeconds * 1000;
        this.maxRequests = maxRequests;
        this.windows = new Map();
    }

    consume(key: string, now: number): RateLimitResult {
        let state = this.windows.get(key);

        if (!state) {
            state = { currentCount: 0, previousCount: 0, currentWindowStart: now };
            this.windows.set(key, state);
        }

        const elapsed = now - state.currentWindowStart;

        if (elapsed >= this.windowSize) {
            const windowsElapsed = Math.floor(elapsed / this.windowSize);
            if (windowsElapsed === 1) {
                state.previousCount = state.currentCount;
            } else {
                state.previousCount = 0;
            }
            state.currentCount = 0;
            state.currentWindowStart = state.currentWindowStart + windowsElapsed * this.windowSize;
        }

        const elapsedInCurrentWindow = now - state.currentWindowStart;
        const previousWeight = 1 - elapsedInCurrentWindow / this.windowSize;
        const estimatedCount = state.previousCount * previousWeight + state.currentCount;

        if (estimatedCount < this.maxRequests) {
            state.currentCount += 1;
            const newEstimate = state.previousCount * previousWeight + state.currentCount;
            const remaining = Math.max(0, Math.floor(this.maxRequests - newEstimate));
            const resetTime = state.currentWindowStart + this.windowSize;

            return {
                allowed: true,
                limit: this.maxRequests,
                remaining: remaining,
                resetTime: resetTime,
                retryAfter: 0,
            };
        }

        const resetTime = state.currentWindowStart + this.windowSize;
        const retryAfter = Math.ceil((resetTime - now) / 1000);

        return {
            allowed: false,
            limit: this.maxRequests,
            remaining: 0,
            resetTime: resetTime,
            retryAfter: retryAfter,
        };
    }

    getState(key: string): SlidingWindowState | null {
        return this.windows.get(key) || null;
    }

    reset(key: string): void {
        this.windows.delete(key);
    }
}
