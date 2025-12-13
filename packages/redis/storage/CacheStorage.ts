import { Context, Effect } from "effect"
import type { CacheConnectionError, CacheSerializationError } from "./errors.js"

/**
 * CacheStorage service interface
 *
 * Abstracts cache storage operations to allow swapping implementations
 * (Redis, unstorage, in-memory) without changing consumer code.
 *
 * All operations are Effect-based for proper error handling and composition.
 */
export class CacheStorage extends Context.Tag("@databuddy/CacheStorage")<
	CacheStorage,
	{
		/**
		 * Get a string value by key
		 * Returns null if key doesn't exist
		 */
		readonly get: (
			key: string
		) => Effect.Effect<string | null, CacheConnectionError>

		/**
		 * Set a string value with optional TTL in seconds
		 */
		readonly set: (
			key: string,
			value: string,
			ttlSeconds?: number
		) => Effect.Effect<void, CacheConnectionError | CacheSerializationError>

		/**
		 * Delete one or more keys
		 * Uses UNLINK for non-blocking deletion in Redis
		 */
		readonly del: (
			...keys: string[]
		) => Effect.Effect<void, CacheConnectionError>

		/**
		 * Get TTL remaining for a key in seconds
		 * Returns -1 if key exists but has no TTL
		 * Returns -2 if key doesn't exist
		 */
		readonly ttl: (key: string) => Effect.Effect<number, CacheConnectionError>

		/**
		 * Add members to a set
		 */
		readonly sadd: (
			key: string,
			...members: string[]
		) => Effect.Effect<void, CacheConnectionError>

		/**
		 * Remove members from a set
		 */
		readonly srem: (
			key: string,
			...members: string[]
		) => Effect.Effect<void, CacheConnectionError>

		/**
		 * Get all members of a set
		 */
		readonly smembers: (
			key: string
		) => Effect.Effect<string[], CacheConnectionError>

		/**
		 * Get union of multiple sets
		 */
		readonly sunion: (
			...keys: string[]
		) => Effect.Effect<string[], CacheConnectionError>

		/**
		 * Get cardinality (size) of a set
		 */
		readonly scard: (key: string) => Effect.Effect<number, CacheConnectionError>

		/**
		 * Find keys matching a pattern
		 * Note: Use sparingly in production - can be slow on large datasets
		 */
		readonly keys: (
			pattern: string
		) => Effect.Effect<string[], CacheConnectionError>
	}
>() {}
