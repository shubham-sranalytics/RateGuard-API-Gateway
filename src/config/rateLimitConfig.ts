import type { Request } from "express";

export interface TokenBucketConfig {
    algorithm: "token-bucket";
    capacity: number;
    refillRate: number;
}

export interface SlidingWindowConfig {
    algorithm: "sliding-window";
    windowSize: number;
    maxRequests: number;
}

export type AlgorithmConfig = TokenBucketConfig | SlidingWindowConfig;

export type RateLimitConfig = AlgorithmConfig & {
    store: "redis" | "memory";
    redisUrl?: string;
    keyPrefix?: string;
    keyGenerator?: (req: Request) => string;
};

export interface TokenBucketState {
    tokens: number;
    lastRefillTime: number;
}

export interface SlidingWindowState {
    currentCount: number;
    previousCount: number;
    currentWindowStart: number;
}

export type RateLimitState = TokenBucketState | SlidingWindowState;

export interface RateLimitResult {
    allowed: boolean;
    limit: number;
    remaining: number;
    resetTime: number;
    retryAfter: number;
}
