import { TokenBucket } from "../src/algorithms/tokenBucket";

describe("TokenBucket", () => {
    let bucket: TokenBucket;

    beforeEach(() => {
        bucket = new TokenBucket(10, 2);
    });

    test("starts with full capacity", () => {
        const result = bucket.consume("user1", Date.now());
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
        expect(result.limit).toBe(10);
    });

    test("consumes tokens on each request", () => {
        const now = Date.now();
        bucket.consume("user1", now);
        bucket.consume("user1", now);
        const result = bucket.consume("user1", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(7);
    });

    test("denies when tokens exhausted", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            bucket.consume("user1", now);
        }
        const result = bucket.consume("user1", now);
        expect(result.allowed).toBe(false);
        expect(result.remaining).toBe(0);
        expect(result.retryAfter).toBeGreaterThan(0);
    });

    test("refills tokens after elapsed time", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            bucket.consume("user1", now);
        }
        const later = now + 3000;
        const result = bucket.consume("user1", later);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(5);
    });

    test("caps tokens at capacity", () => {
        const now = Date.now();
        bucket.consume("user1", now);
        const muchLater = now + 60000;
        const result = bucket.consume("user1", muchLater);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
    });

    test("tracks separate state per key", () => {
        const now = Date.now();
        bucket.consume("user1", now);
        bucket.consume("user1", now);
        const result1 = bucket.consume("user1", now);
        const result2 = bucket.consume("user2", now);
        expect(result1.remaining).toBe(7);
        expect(result2.remaining).toBe(9);
    });

    test("returns correct resetTime", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            bucket.consume("user1", now);
        }
        const result = bucket.consume("user1", now);
        expect(result.resetTime).toBeGreaterThan(now);
    });

    test("getState returns state for existing key", () => {
        const now = Date.now();
        bucket.consume("user1", now);
        const state = bucket.getState("user1");
        expect(state).not.toBeNull();
        expect(state!.tokens).toBe(9);
        expect(state!.lastRefillTime).toBe(now);
    });

    test("getState returns null for non-existent key", () => {
        const state = bucket.getState("missing");
        expect(state).toBeNull();
    });

    test("reset removes key state", () => {
        const now = Date.now();
        bucket.consume("user1", now);
        expect(bucket.getState("user1")).not.toBeNull();
        bucket.reset("user1");
        expect(bucket.getState("user1")).toBeNull();
    });
});
