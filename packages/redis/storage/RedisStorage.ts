import { Effect, Layer } from "effect"
import type Redis from "ioredis"
import { CacheStorage } from "./CacheStorage.js"
import { CacheConnectionError } from "./errors.js"

/**
 * Wrap a Redis operation in Effect with proper error handling
 */
const wrapRedisOp = <T>(
	operation: string,
	fn: () => Promise<T>
): Effect.Effect<T, CacheConnectionError> =>
	Effect.tryPromise({
		try: fn,
		catch: (error) =>
			CacheConnectionError.make({
				operation,
				cause: error,
			}),
	})

/**
 * Create a Redis-backed CacheStorage layer
 *
 * @param redis - ioredis client instance
 */
export const makeRedisStorageLayer = (redis: Redis) =>
	Layer.succeed(CacheStorage, {
		get: (key) => wrapRedisOp("get", () => redis.get(key)),

		set: (key, value, ttlSeconds) =>
			wrapRedisOp("set", async () => {
				if (ttlSeconds !== undefined) {
					await redis.set(key, value, "EX", ttlSeconds)
				} else {
					await redis.set(key, value)
				}
			}),

		del: (...keys) =>
			wrapRedisOp("del", async () => {
				if (keys.length > 0) {
					await redis.unlink(...keys)
				}
			}),

		ttl: (key) => wrapRedisOp("ttl", () => redis.ttl(key)),

		sadd: (key, ...members) =>
			wrapRedisOp("sadd", async () => {
				if (members.length > 0) {
					await redis.sadd(key, ...members)
				}
			}),

		srem: (key, ...members) =>
			wrapRedisOp("srem", async () => {
				if (members.length > 0) {
					await redis.srem(key, ...members)
				}
			}),

		smembers: (key) => wrapRedisOp("smembers", () => redis.smembers(key)),

		sunion: (...keys) =>
			wrapRedisOp("sunion", async () => {
				if (keys.length === 0) {
					return []
				}
				return redis.sunion(...keys)
			}),

		scard: (key) => wrapRedisOp("scard", () => redis.scard(key)),

		keys: (pattern) => wrapRedisOp("keys", () => redis.keys(pattern)),
	})

/**
 * Create a Redis storage layer from environment configuration
 *
 * Uses REDIS_URL environment variable
 */
export const RedisStorageLayer = Layer.effect(
	CacheStorage,
	Effect.gen(function* () {
		const url = process.env.REDIS_URL
		if (!url) {
			return yield* Effect.die(
				new Error("REDIS_URL environment variable is required")
			)
		}

		// Dynamic import to avoid bundling issues
		const { default: Redis } = yield* Effect.promise(() => import("ioredis"))

		const redis = new Redis(url, {
			connectTimeout: 10_000,
			commandTimeout: 5000,
			retryStrategy: (times) => Math.min(times * 100, 3000),
			maxRetriesPerRequest: 3,
		})

		// Log errors but don't crash
		redis.on("error", (error) => {
			console.error("Redis Client Error:", error)
		})

		const storage = Layer.succeed(CacheStorage, {
			get: (key) => wrapRedisOp("get", () => redis.get(key)),

			set: (key, value, ttlSeconds) =>
				wrapRedisOp("set", async () => {
					if (ttlSeconds !== undefined) {
						await redis.set(key, value, "EX", ttlSeconds)
					} else {
						await redis.set(key, value)
					}
				}),

			del: (...keys) =>
				wrapRedisOp("del", async () => {
					if (keys.length > 0) {
						await redis.unlink(...keys)
					}
				}),

			ttl: (key) => wrapRedisOp("ttl", () => redis.ttl(key)),

			sadd: (key, ...members) =>
				wrapRedisOp("sadd", async () => {
					if (members.length > 0) {
						await redis.sadd(key, ...members)
					}
				}),

			srem: (key, ...members) =>
				wrapRedisOp("srem", async () => {
					if (members.length > 0) {
						await redis.srem(key, ...members)
					}
				}),

			smembers: (key) => wrapRedisOp("smembers", () => redis.smembers(key)),

			sunion: (...keys) =>
				wrapRedisOp("sunion", async () => {
					if (keys.length === 0) {
						return []
					}
					return redis.sunion(...keys)
				}),

			scard: (key) => wrapRedisOp("scard", () => redis.scard(key)),

			keys: (pattern) => wrapRedisOp("keys", () => redis.keys(pattern)),
		})

		return yield* Effect.serviceFunctionEffect(CacheStorage, (s) =>
			Effect.succeed(s)
		).pipe(Effect.provide(storage))
	})
)
