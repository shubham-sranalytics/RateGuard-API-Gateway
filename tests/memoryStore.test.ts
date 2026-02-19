import { MemoryStore } from "../src/store/memoryStore";

describe("MemoryStore", () => {
    let store: MemoryStore;

    beforeEach(() => {
        store = new MemoryStore();
    });

    afterEach(async () => {
        await store.disconnect();
    });

    test("returns null for non-existent key", async () => {
        const result = await store.get("missing");
        expect(result).toBeNull();
    });

    test("stores and retrieves a value", async () => {
        await store.set("key1", '{"tokens":10}', 60);
        const result = await store.get("key1");
        expect(result).toBe('{"tokens":10}');
    });

    test("deletes a key", async () => {
        await store.set("key1", '{"tokens":10}', 60);
        await store.delete("key1");
        const result = await store.get("key1");
        expect(result).toBeNull();
    });

    test("expires keys after TTL", async () => {
        await store.set("key1", '{"tokens":10}', 1);
        await new Promise((resolve) => setTimeout(resolve, 1100));
        const result = await store.get("key1");
        expect(result).toBeNull();
    });

    test("overwrites existing key", async () => {
        await store.set("key1", '{"tokens":10}', 60);
        await store.set("key1", '{"tokens":5}', 60);
        const result = await store.get("key1");
        expect(result).toBe('{"tokens":5}');
    });

    test("handles multiple keys independently", async () => {
        await store.set("key1", "value1", 60);
        await store.set("key2", "value2", 60);
        const result1 = await store.get("key1");
        const result2 = await store.get("key2");
        expect(result1).toBe("value1");
        expect(result2).toBe("value2");
    });
});
