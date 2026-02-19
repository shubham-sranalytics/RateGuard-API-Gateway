import { SlidingWindowCounter } from "../src/algorithms/slidingWindowCounter";

describe("SlidingWindowCounter", () => {
    let counter: SlidingWindowCounter;

    beforeEach(() => {
        counter = new SlidingWindowCounter(60, 10);
    });

    test("allows requests within limit", () => {
        const now = Date.now();
        const result = counter.consume("user1", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
        expect(result.limit).toBe(10);
    });

    test("tracks request count accurately", () => {
        const now = Date.now();
        for (let i = 0; i < 5; i++) {
            counter.consume("user1", now);
        }
        const result = counter.consume("user1", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(4);
    });

    test("denies when limit reached", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const result = counter.consume("user1", now);
        expect(result.allowed).toBe(false);
        expect(result.remaining).toBe(0);
    });

    test("rotates window after windowSize expires", () => {
        const now = Date.now();
        for (let i = 0; i < 8; i++) {
            counter.consume("user1", now);
        }
        const nextWindow = now + 61000;
        const result = counter.consume("user1", nextWindow);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBeGreaterThanOrEqual(1);
    });

    test("weights previous window based on elapsed time", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const halfWindow = now + 30000;
        const result = counter.consume("user1", halfWindow);
        expect(result.allowed).toBe(false);
    });

    test("previous window weight decreases over time", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const nearEndOfWindow = now + 60000 + 55000;
        const result = counter.consume("user1", nearEndOfWindow);
        expect(result.allowed).toBe(true);
    });

    test("tracks separate state per key", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const result = counter.consume("user2", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
    });

    test("returns retryAfter when denied", () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            counter.consume("user1", now);
        }
        const result = counter.consume("user1", now);
        expect(result.retryAfter).toBeGreaterThan(0);
    });
});
