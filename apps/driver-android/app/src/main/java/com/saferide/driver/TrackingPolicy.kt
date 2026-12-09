package com.saferide.driver

import java.util.UUID

data class Observation(
    val latitude: Double, val longitude: Double, val accuracy: Double, val observedAtMs: Long,
    val heading: Double?, val speed: Double?, val requestId: String = UUID.randomUUID().toString()
) {
    val source = "ANDROID_FUSED"
    val quality get() = when {
        accuracy <= 20 -> "High"
        accuracy <= 50 -> "Good"
        accuracy <= 100 -> "Usable"
        accuracy <= 500 -> "Approximate"
        else -> "Poor"
    }
}

/** One pending reading, replaced by a newer reading. No historical backlog survives process death. */
class LatestObservationBuffer(private val maxAgeMs: Long = 60_000) {
    private var pending: Observation? = null
    @Synchronized fun offer(point: Observation) {
        if (pending == null || point.observedAtMs > pending!!.observedAtMs) pending = point
    }
    @Synchronized fun peek(nowMs: Long): Observation? {
        val point = pending ?: return null
        if (point.observedAtMs > nowMs + 1_000 || nowMs - point.observedAtMs >= maxAgeMs) {
            pending = null; return null
        }
        return point
    }
    @Synchronized fun acknowledge(requestId: String) { if (pending?.requestId == requestId) pending = null }
    @Synchronized fun clear() { pending = null }
}

class RetryBackoff {
    private var failures = 0
    fun reset() { failures = 0 }
    fun nextDelayMs(): Long { failures = (failures + 1).coerceAtMost(4); return (1_000L shl (failures - 1)).coerceAtMost(8_000) }
}

class LocalLease(private val lifetimeMs: Long = 40_000) {
    private var acknowledgedElapsedMs = -1L
    fun acknowledge(elapsedMs: Long) { acknowledgedElapsedMs = elapsedMs }
    fun valid(elapsedMs: Long) = acknowledgedElapsedMs >= 0 && elapsedMs - acknowledgedElapsedMs < lifetimeMs
}

fun mustStop(permission: Boolean, locationEnabled: Boolean, signedIn: Boolean, assigned: Boolean, leaseValid: Boolean): Boolean =
    !permission || !locationEnabled || !signedIn || !assigned || !leaseValid

enum class PermissionMode { NONE, APPROXIMATE, PRECISE }
fun permissionMode(fineGranted: Boolean, coarseGranted: Boolean) = when {
    fineGranted -> PermissionMode.PRECISE
    coarseGranted -> PermissionMode.APPROXIMATE
    else -> PermissionMode.NONE
}

fun shouldCloseOrphanedPublisher(sharing: Boolean, sessionId: String?) = sharing && !sessionId.isNullOrBlank()
