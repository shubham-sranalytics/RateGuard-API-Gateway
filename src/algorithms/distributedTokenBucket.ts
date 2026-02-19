import Redis from "ioredis";
import { RateLimitResult } from "../config/rateLimitConfig";

const TOKEN_BUCKET_LUA = `
local key = KEYS[1]
local capacity = tonumber(ARGV[1])
local refillRate = tonumber(ARGV[2])
local now = tonumber(ARGV[3])
local ttl = tonumber(ARGV[4])

local state = redis.call('GET', key)
local tokens
local lastRefillTime

if state then
    local decoded = cjson.decode(state)
    tokens = tonumber(decoded.t)
    lastRefillTime = tonumber(decoded.r)
else
    tokens = capacity
    lastRefillTime = now
end

local elapsedSeconds = (now - lastRefillTime) / 1000
local tokensToAdd = elapsedSeconds * refillRate
tokens = math.min(capacity, tokens + tokensToAdd)
lastRefillTime = now

local effectiveRate = refillRate
if effectiveRate <= 0 then
    effectiveRate = 1
end

if tokens >= 1 then
    tokens = tokens - 1
    local updated = cjson.encode({t = tokens, r = lastRefillTime})
    redis.call('SET', key, updated, 'EX', ttl)
    local remaining = math.floor(tokens)
    local resetTime = now + math.ceil((capacity - tokens) / effectiveRate) * 1000
    return {1, capacity, remaining, resetTime, 0}
end

local updated = cjson.encode({t = tokens, r = lastRefillTime})
redis.call('SET', key, updated, 'EX', ttl)
local waitSeconds = math.ceil((1 - tokens) / effectiveRate)
local resetTime = now + math.ceil(capacity / effectiveRate) * 1000
return {0, capacity, 0, resetTime, waitSeconds}
`;

export class DistributedTokenBucket {
    private client: Redis;
    private capacity: number;
    private refillRate: number;
    private ttlSeconds: number;

    constructor(client: Redis, capacity: number, refillRate: number) {
        this.client = client;
        this.capacity = capacity;
        this.refillRate = refillRate;
        const effectiveRate = refillRate > 0 ? refillRate : 1;
        this.ttlSeconds = Math.ceil(capacity / effectiveRate) + 10;
    }

    async consume(key: string, now: number): Promise<RateLimitResult> {
        const rawResult = await this.client.eval(
            TOKEN_BUCKET_LUA,
            1,
            key,
            this.capacity,
            this.refillRate,
            now,
            this.ttlSeconds,
        ) as number[];

        return {
            allowed: rawResult[0] === 1,
            limit: rawResult[1],
            remaining: rawResult[2],
            resetTime: rawResult[3],
            retryAfter: rawResult[4],
        };
    }
}
