import Redis from "ioredis";
import { RateLimitStore } from "./store";

export class RedisStore implements RateLimitStore {
    private client: Redis;
    private connected: boolean;

    constructor(redisUrl: string) {
        this.connected = false;
        this.client = new Redis(redisUrl, {
            maxRetriesPerRequest: 3,
            lazyConnect: false,
            retryStrategy(times: number): number | null {
                if (times > 5) {
                    return null;
                }
                return Math.min(times * 200, 2000);
            },
        });

        this.client.on("connect", () => {
            this.connected = true;
        });

        this.client.on("error", () => {
            this.connected = false;
        });

        this.client.on("close", () => {
            this.connected = false;
        });
    }

    async get(key: string): Promise<string | null> {
        const value = await this.client.get(key);
        return value;
    }

    async set(key: string, value: string, ttlSeconds: number): Promise<void> {
        await this.client.set(key, value, "EX", ttlSeconds);
    }

    async delete(key: string): Promise<void> {
        await this.client.del(key);
    }

    async disconnect(): Promise<void> {
        if (this.connected) {
            await this.client.quit();
        } else {
            this.client.disconnect();
        }
        this.connected = false;
    }

    isConnected(): boolean {
        return this.connected;
    }

    getClient(): Redis {
        return this.client;
    }

    onEvent(event: string, callback: () => void): void {
        this.client.on(event, callback);
    }
}
