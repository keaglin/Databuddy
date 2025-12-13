import { Effect } from "effect"
import { describe, expect, it } from "@effect/vitest"
import { CacheStorage } from "./CacheStorage.js"
import { MemoryStorageLayer } from "./MemoryStorage.js"

/**
 * CacheStorage interface test suite
 *
 * These tests verify the contract of CacheStorage implementations.
 * Run against any layer to validate conformance.
 */
describe("CacheStorage", () => {
	const layer = MemoryStorageLayer

	describe("get/set", () => {
		it.effect("returns null for non-existent key", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				const result = yield* storage.get("nonexistent")
				expect(result).toBeNull()
			}).pipe(Effect.provide(layer))
		)

		it.effect("stores and retrieves a value", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("key1", "value1")
				const result = yield* storage.get("key1")
				expect(result).toBe("value1")
			}).pipe(Effect.provide(layer))
		)

		it.effect("overwrites existing value", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("key1", "value1")
				yield* storage.set("key1", "value2")
				const result = yield* storage.get("key1")
				expect(result).toBe("value2")
			}).pipe(Effect.provide(layer))
		)

		it.effect("handles empty string value", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("empty", "")
				const result = yield* storage.get("empty")
				expect(result).toBe("")
			}).pipe(Effect.provide(layer))
		)

		it.effect("handles JSON serialized objects", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				const obj = { foo: "bar", count: 42 }
				yield* storage.set("json", JSON.stringify(obj))
				const result = yield* storage.get("json")
				expect(JSON.parse(result!)).toEqual(obj)
			}).pipe(Effect.provide(layer))
		)
	})

	describe("TTL", () => {
		it.effect("returns -2 for non-existent key", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				const result = yield* storage.ttl("nonexistent")
				expect(result).toBe(-2)
			}).pipe(Effect.provide(layer))
		)

		it.effect("returns -1 for key without TTL", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("no-ttl", "value")
				const result = yield* storage.ttl("no-ttl")
				expect(result).toBe(-1)
			}).pipe(Effect.provide(layer))
		)

		it.effect("returns positive TTL for key with expiration", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("with-ttl", "value", 60)
				const result = yield* storage.ttl("with-ttl")
				expect(result).toBeGreaterThan(0)
				expect(result).toBeLessThanOrEqual(60)
			}).pipe(Effect.provide(layer))
		)
	})

	describe("del", () => {
		it.effect("deletes existing key", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("to-delete", "value")
				yield* storage.del("to-delete")
				const result = yield* storage.get("to-delete")
				expect(result).toBeNull()
			}).pipe(Effect.provide(layer))
		)

		it.effect("deletes multiple keys", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("key1", "value1")
				yield* storage.set("key2", "value2")
				yield* storage.set("key3", "value3")
				yield* storage.del("key1", "key2")
				expect(yield* storage.get("key1")).toBeNull()
				expect(yield* storage.get("key2")).toBeNull()
				expect(yield* storage.get("key3")).toBe("value3")
			}).pipe(Effect.provide(layer))
		)

		it.effect("handles deleting non-existent key", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				// Should not throw
				yield* storage.del("nonexistent")
			}).pipe(Effect.provide(layer))
		)

		it.effect("handles empty keys array", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				// Should not throw
				yield* storage.del()
			}).pipe(Effect.provide(layer))
		)
	})

	describe("Set operations", () => {
		describe("sadd/smembers", () => {
			it.effect("adds members to a set", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					yield* storage.sadd("myset", "a", "b", "c")
					const members = yield* storage.smembers("myset")
					expect(members.sort()).toEqual(["a", "b", "c"])
				}).pipe(Effect.provide(layer))
			)

			it.effect("returns empty array for non-existent set", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					const members = yield* storage.smembers("nonexistent")
					expect(members).toEqual([])
				}).pipe(Effect.provide(layer))
			)

			it.effect("does not add duplicate members", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					yield* storage.sadd("myset", "a", "b")
					yield* storage.sadd("myset", "b", "c")
					const members = yield* storage.smembers("myset")
					expect(members.sort()).toEqual(["a", "b", "c"])
				}).pipe(Effect.provide(layer))
			)
		})

		describe("srem", () => {
			it.effect("removes members from a set", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					yield* storage.sadd("myset", "a", "b", "c")
					yield* storage.srem("myset", "b")
					const members = yield* storage.smembers("myset")
					expect(members.sort()).toEqual(["a", "c"])
				}).pipe(Effect.provide(layer))
			)

			it.effect("handles removing non-existent member", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					yield* storage.sadd("myset", "a")
					yield* storage.srem("myset", "nonexistent")
					const members = yield* storage.smembers("myset")
					expect(members).toEqual(["a"])
				}).pipe(Effect.provide(layer))
			)
		})

		describe("sunion", () => {
			it.effect("returns union of multiple sets", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					yield* storage.sadd("set1", "a", "b")
					yield* storage.sadd("set2", "b", "c")
					yield* storage.sadd("set3", "c", "d")
					const union = yield* storage.sunion("set1", "set2", "set3")
					expect(union.sort()).toEqual(["a", "b", "c", "d"])
				}).pipe(Effect.provide(layer))
			)

			it.effect("returns empty array for no keys", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					const union = yield* storage.sunion()
					expect(union).toEqual([])
				}).pipe(Effect.provide(layer))
			)

			it.effect("handles mix of existing and non-existent sets", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					yield* storage.sadd("set1", "a", "b")
					const union = yield* storage.sunion("set1", "nonexistent")
					expect(union.sort()).toEqual(["a", "b"])
				}).pipe(Effect.provide(layer))
			)
		})

		describe("scard", () => {
			it.effect("returns cardinality of a set", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					yield* storage.sadd("myset", "a", "b", "c")
					const count = yield* storage.scard("myset")
					expect(count).toBe(3)
				}).pipe(Effect.provide(layer))
			)

			it.effect("returns 0 for non-existent set", () =>
				Effect.gen(function* () {
					const storage = yield* CacheStorage
					const count = yield* storage.scard("nonexistent")
					expect(count).toBe(0)
				}).pipe(Effect.provide(layer))
			)
		})
	})

	describe("keys", () => {
		it.effect("finds keys matching pattern", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("user:1", "a")
				yield* storage.set("user:2", "b")
				yield* storage.set("post:1", "c")
				const keys = yield* storage.keys("user:*")
				expect(keys.sort()).toEqual(["user:1", "user:2"])
			}).pipe(Effect.provide(layer))
		)

		it.effect("returns empty array when no matches", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("key1", "value1")
				const keys = yield* storage.keys("nonexistent:*")
				expect(keys).toEqual([])
			}).pipe(Effect.provide(layer))
		)

		it.effect("includes set keys in pattern matching", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.set("cache:value", "v")
				yield* storage.sadd("cache:set", "member")
				const keys = yield* storage.keys("cache:*")
				expect(keys.sort()).toEqual(["cache:set", "cache:value"])
			}).pipe(Effect.provide(layer))
		)
	})

	describe("del with sets", () => {
		it.effect("deletes sets", () =>
			Effect.gen(function* () {
				const storage = yield* CacheStorage
				yield* storage.sadd("myset", "a", "b")
				yield* storage.del("myset")
				const members = yield* storage.smembers("myset")
				expect(members).toEqual([])
			}).pipe(Effect.provide(layer))
		)
	})
})
