import { Effect } from "effect"
import { createStorage } from "unstorage"
import { describe, expect, it, beforeEach } from "@effect/vitest"
import { CacheStorage } from "./CacheStorage.js"
import { makeUnstorageLayer } from "./UnstorageStorage.js"

/**
 * UnstorageStorage test suite
 *
 * Tests the unstorage adapter with emulated Set operations.
 * Uses unstorage's built-in memory driver.
 */
describe("UnstorageStorage", () => {
	// Create a fresh storage for each test
	const createTestLayer = () => {
		const storage = createStorage()
		return makeUnstorageLayer(storage)
	}

	describe("get/set", () => {
		it.effect("returns null for non-existent key", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				const result = yield* s.get("nonexistent")
				expect(result).toBeNull()
			}).pipe(Effect.provide(createTestLayer()))
		)

		it.effect("stores and retrieves a value", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.set("key1", "value1")
				const result = yield* s.get("key1")
				expect(result).toBe("value1")
			}).pipe(Effect.provide(createTestLayer()))
		)

		it.effect("overwrites existing value", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.set("key1", "value1")
				yield* s.set("key1", "value2")
				const result = yield* s.get("key1")
				expect(result).toBe("value2")
			}).pipe(Effect.provide(createTestLayer()))
		)

		it.effect("handles JSON serialized objects", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				const obj = { foo: "bar", count: 42 }
				yield* s.set("json", JSON.stringify(obj))
				const result = yield* s.get("json")
				expect(JSON.parse(result!)).toEqual(obj)
			}).pipe(Effect.provide(createTestLayer()))
		)
	})

	describe("TTL (manual expiration)", () => {
		it.effect("returns -2 for non-existent key", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				const result = yield* s.ttl("nonexistent")
				expect(result).toBe(-2)
			}).pipe(Effect.provide(createTestLayer()))
		)

		it.effect("returns -1 for key without TTL", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.set("no-ttl", "value")
				const result = yield* s.ttl("no-ttl")
				expect(result).toBe(-1)
			}).pipe(Effect.provide(createTestLayer()))
		)

		it.effect("returns positive TTL for key with expiration", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.set("with-ttl", "value", 60)
				const result = yield* s.ttl("with-ttl")
				expect(result).toBeGreaterThan(0)
				expect(result).toBeLessThanOrEqual(60)
			}).pipe(Effect.provide(createTestLayer()))
		)
	})

	describe("del", () => {
		it.effect("deletes existing key", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.set("to-delete", "value")
				yield* s.del("to-delete")
				const result = yield* s.get("to-delete")
				expect(result).toBeNull()
			}).pipe(Effect.provide(createTestLayer()))
		)

		it.effect("deletes multiple keys", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.set("key1", "value1")
				yield* s.set("key2", "value2")
				yield* s.set("key3", "value3")
				yield* s.del("key1", "key2")
				expect(yield* s.get("key1")).toBeNull()
				expect(yield* s.get("key2")).toBeNull()
				expect(yield* s.get("key3")).toBe("value3")
			}).pipe(Effect.provide(createTestLayer()))
		)

		it.effect("handles deleting non-existent key", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				// Should not throw
				yield* s.del("nonexistent")
			}).pipe(Effect.provide(createTestLayer()))
		)
	})

	describe("Emulated Set operations", () => {
		describe("sadd/smembers", () => {
			it.effect("adds members to a set", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					yield* s.sadd("myset", "a", "b", "c")
					const members = yield* s.smembers("myset")
					expect(members.sort()).toEqual(["a", "b", "c"])
				}).pipe(Effect.provide(createTestLayer()))
			)

			it.effect("returns empty array for non-existent set", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					const members = yield* s.smembers("nonexistent")
					expect(members).toEqual([])
				}).pipe(Effect.provide(createTestLayer()))
			)

			it.effect("does not add duplicate members", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					yield* s.sadd("myset", "a", "b")
					yield* s.sadd("myset", "b", "c")
					const members = yield* s.smembers("myset")
					expect(members.sort()).toEqual(["a", "b", "c"])
				}).pipe(Effect.provide(createTestLayer()))
			)
		})

		describe("srem", () => {
			it.effect("removes members from a set", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					yield* s.sadd("myset", "a", "b", "c")
					yield* s.srem("myset", "b")
					const members = yield* s.smembers("myset")
					expect(members.sort()).toEqual(["a", "c"])
				}).pipe(Effect.provide(createTestLayer()))
			)

			it.effect("handles removing non-existent member", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					yield* s.sadd("myset", "a")
					yield* s.srem("myset", "nonexistent")
					const members = yield* s.smembers("myset")
					expect(members).toEqual(["a"])
				}).pipe(Effect.provide(createTestLayer()))
			)
		})

		describe("sunion", () => {
			it.effect("returns union of multiple sets", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					yield* s.sadd("set1", "a", "b")
					yield* s.sadd("set2", "b", "c")
					yield* s.sadd("set3", "c", "d")
					const union = yield* s.sunion("set1", "set2", "set3")
					expect(union.sort()).toEqual(["a", "b", "c", "d"])
				}).pipe(Effect.provide(createTestLayer()))
			)

			it.effect("returns empty array for no keys", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					const union = yield* s.sunion()
					expect(union).toEqual([])
				}).pipe(Effect.provide(createTestLayer()))
			)

			it.effect("handles mix of existing and non-existent sets", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					yield* s.sadd("set1", "a", "b")
					const union = yield* s.sunion("set1", "nonexistent")
					expect(union.sort()).toEqual(["a", "b"])
				}).pipe(Effect.provide(createTestLayer()))
			)
		})

		describe("scard", () => {
			it.effect("returns cardinality of a set", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					yield* s.sadd("myset", "a", "b", "c")
					const count = yield* s.scard("myset")
					expect(count).toBe(3)
				}).pipe(Effect.provide(createTestLayer()))
			)

			it.effect("returns 0 for non-existent set", () =>
				Effect.gen(function* () {
					const s = yield* CacheStorage
					const count = yield* s.scard("nonexistent")
					expect(count).toBe(0)
				}).pipe(Effect.provide(createTestLayer()))
			)
		})
	})

	describe("keys", () => {
		it.effect("finds keys matching pattern", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.set("user:1", "a")
				yield* s.set("user:2", "b")
				yield* s.set("post:1", "c")
				const keys = yield* s.keys("user:*")
				expect(keys.sort()).toEqual(["user:1", "user:2"])
			}).pipe(Effect.provide(createTestLayer()))
		)

		it.effect("returns empty array when no matches", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.set("key1", "value1")
				const keys = yield* s.keys("nonexistent:*")
				expect(keys).toEqual([])
			}).pipe(Effect.provide(createTestLayer()))
		)

		it.effect("excludes internal set/ttl keys from results", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.set("cache:value", "v")
				yield* s.set("cache:value2", "v2", 60) // Has TTL metadata
				yield* s.sadd("cache:set", "member") // Has set metadata
				const keys = yield* s.keys("cache:*")
				// Should only return actual cache keys, not __set: or __ttl: prefixed keys
				expect(keys.sort()).toEqual(["cache:value", "cache:value2"])
			}).pipe(Effect.provide(createTestLayer()))
		)
	})

	describe("del with sets", () => {
		it.effect("deletes sets", () =>
			Effect.gen(function* () {
				const s = yield* CacheStorage
				yield* s.sadd("myset", "a", "b")
				yield* s.del("myset")
				const members = yield* s.smembers("myset")
				expect(members).toEqual([])
			}).pipe(Effect.provide(createTestLayer()))
		)
	})
})
