import { TokenBucketState, RateLimitResult } from "../config/rateLimitConfig";

export class TokenBucket {
    private capacity: number;
    private refillRate: number;
    private buckets: Map<string, TokenBucketState>;

    constructor(capacity: number, refillRate: number) {
        this.capacity = capacity;
        this.refillRate = refillRate;
        this.buckets = new Map();
    }

    consume(key: string, now: number): RateLimitResult {
        let state = this.buckets.get(key);

        if (!state) {
            state = { tokens: this.capacity, lastRefillTime: now };
            this.buckets.set(key, state);
        }

        const elapsedSeconds = (now - state.lastRefillTime) / 1000;
        const tokensToAdd = elapsedSeconds * this.refillRate;
        state.tokens = Math.min(this.capacity, state.tokens + tokensToAdd);
        state.lastRefillTime = now;

        if (state.tokens >= 1) {
            state.tokens -= 1;
            return {
                allowed: true,
                limit: this.capacity,
                remaining: Math.floor(state.tokens),
                resetTime: now + Math.ceil((this.capacity - state.tokens) / this.refillRate) * 1000,
                retryAfter: 0,
            };
        }

        const waitSeconds = Math.ceil((1 - state.tokens) / this.refillRate);
        return {
            allowed: false,
            limit: this.capacity,
            remaining: 0,
            resetTime: now + Math.ceil(this.capacity / this.refillRate) * 1000,
            retryAfter: waitSeconds,
        };
    }

    getState(key: string): TokenBucketState | null {
        return this.buckets.get(key) || null;
    }

    reset(key: string): void {
        this.buckets.delete(key);
    }
}
