import Redis from "ioredis";
import { DistributedSlidingWindow } from "../src/algorithms/distributedSlidingWindow";

describe("DistributedSlidingWindow", () => {
    let client: Redis;
    let window: DistributedSlidingWindow;

    beforeAll(() => {
        client = new Redis("redis://localhost:6379");
    });

    afterAll(() => {
        client.disconnect();
    });

    beforeEach(async () => {
        window = new DistributedSlidingWindow(client, 60, 10);
        await client.del("dsw:user1");
        await client.del("dsw:user2");
    });

    test("allows requests within limit", async () => {
        const now = Date.now();
        const result = await window.consume("dsw:user1", now);
        expect(result.allowed).toBe(true);
        expect(result.limit).toBe(10);
        expect(result.remaining).toBe(9);
    });

    test("tracks request count accurately", async () => {
        const now = Date.now();
        for (let i = 0; i < 5; i++) {
            await window.consume("dsw:user1", now);
        }
        const result = await window.consume("dsw:user1", now);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(4);
    });

    test("denies when limit reached", async () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            await window.consume("dsw:user1", now);
        }
        const result = await window.consume("dsw:user1", now);
        expect(result.allowed).toBe(false);
        expect(result.remaining).toBe(0);
        expect(result.retryAfter).toBeGreaterThan(0);
    });

    test("rotates window after expiry", async () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            await window.consume("dsw:user1", now);
        }
        const afterWindow = now + 60001;
        const result = await window.consume("dsw:user1", afterWindow);
        expect(result.allowed).toBe(true);
    });

    test("weights previous window in estimate", async () => {
        const now = Date.now();
        for (let i = 0; i < 8; i++) {
            await window.consume("dsw:user1", now);
        }

        const halfwayIntoNextWindow = now + 60000 + 30000;
        const result = await window.consume("dsw:user1", halfwayIntoNextWindow);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(5);
    });

    test("tracks separate keys independently", async () => {
        const now = Date.now();
        for (let i = 0; i < 5; i++) {
            await window.consume("dsw:user1", now);
        }
        const result1 = await window.consume("dsw:user1", now);
        const result2 = await window.consume("dsw:user2", now);
        expect(result1.remaining).toBe(4);
        expect(result2.remaining).toBe(9);
    });

    test("returns correct resetTime", async () => {
        const now = Date.now();
        const result = await window.consume("dsw:user1", now);
        expect(result.resetTime).toBeGreaterThan(now);
    });

    test("resets previous count when multiple windows elapsed", async () => {
        const now = Date.now();
        for (let i = 0; i < 10; i++) {
            await window.consume("dsw:user1", now);
        }
        const twoWindowsLater = now + 120001;
        const result = await window.consume("dsw:user1", twoWindowsLater);
        expect(result.allowed).toBe(true);
        expect(result.remaining).toBe(9);
    });

    test("atomic concurrent access allows exactly maxRequests", async () => {
        const now = Date.now();
        const testKey = "dsw:concurrent:" + now;

        const promises: Promise<{ allowed: boolean }>[] = [];
        for (let i = 0; i < 20; i++) {
            promises.push(window.consume(testKey, now));
        }

        const results = await Promise.all(promises);

        let allowedCount = 0;
        let deniedCount = 0;
        for (let i = 0; i < results.length; i++) {
            if (results[i].allowed) {
                allowedCount++;
            } else {
                deniedCount++;
            }
        }

        expect(allowedCount).toBe(10);
        expect(deniedCount).toBe(10);
    });
});
