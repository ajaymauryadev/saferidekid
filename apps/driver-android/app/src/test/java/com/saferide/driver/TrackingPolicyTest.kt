package com.saferide.driver

import org.junit.Assert.*
import org.junit.Test

class TrackingPolicyTest {
    private fun point(time: Long, id: String) = Observation(26.9, 80.9, 100.0, time, null, null, id)

    @Test fun latestWinsDuringSlowUploadAndKeepsRetryId() {
        val buffer = LatestObservationBuffer()
        buffer.offer(point(1_000, "first"))
        val inFlight = buffer.peek(2_000)!!
        buffer.offer(point(2_000, "newest"))
        buffer.acknowledge(inFlight.requestId)
        assertEquals("newest", buffer.peek(2_500)?.requestId)
        assertEquals("newest", buffer.peek(2_500)?.requestId)
    }

    @Test fun duplicateRetryUsesSameReadingUntilAcknowledged() {
        val buffer = LatestObservationBuffer()
        buffer.offer(point(1_000, "stable-request-id"))
        assertEquals("stable-request-id", buffer.peek(2_000)?.requestId)
        assertEquals("stable-request-id", buffer.peek(3_000)?.requestId)
        buffer.acknowledge("stable-request-id")
        assertNull(buffer.peek(3_000))
    }

    @Test fun historicalOrFutureReadingsAreDiscarded() {
        val buffer = LatestObservationBuffer()
        buffer.offer(point(1_000, "old"))
        assertNull(buffer.peek(61_000))
        buffer.offer(point(65_000, "future"))
        assertNull(buffer.peek(63_000))
    }

    @Test fun retryIsBoundedAndResetOnAck() {
        val backoff = RetryBackoff()
        assertEquals(listOf(1_000L, 2_000L, 4_000L, 8_000L, 8_000L), (1..5).map { backoff.nextDelayMs() })
        backoff.reset()
        assertEquals(1_000L, backoff.nextDelayMs())
    }

    @Test fun networkLossCannotExtendLocalLease() {
        val lease = LocalLease()
        lease.acknowledge(1_000)
        assertTrue(lease.valid(39_999))
        assertFalse(lease.valid(41_000))
        lease.acknowledge(42_000)
        assertTrue(lease.valid(42_000))
    }

    @Test fun permissionLogoutAndCompletedDutyStopCollection() {
        assertTrue(mustStop(false, true, true, true, true))
        assertTrue(mustStop(true, false, true, true, true))
        assertTrue(mustStop(true, true, false, true, true))
        assertTrue(mustStop(true, true, true, false, true))
        assertTrue(mustStop(true, true, true, true, false))
        assertFalse(mustStop(true, true, true, true, true))
    }

    @Test fun approximatePermissionDoesNotClaimPreciseMode() {
        assertEquals(PermissionMode.NONE, permissionMode(false, false))
        assertEquals(PermissionMode.APPROXIMATE, permissionMode(false, true))
        assertEquals(PermissionMode.PRECISE, permissionMode(true, true))
    }

    @Test fun stopClearsPendingObservation() {
        val buffer = LatestObservationBuffer()
        buffer.offer(point(1_000, "pending"))
        buffer.clear()
        assertNull(buffer.peek(2_000))
    }

    @Test fun processRecreationClosesOnlyAcknowledgedOrphan() {
        assertTrue(shouldCloseOrphanedPublisher(true, "server-session"))
        assertFalse(shouldCloseOrphanedPublisher(false, "server-session"))
        assertFalse(shouldCloseOrphanedPublisher(true, null))
    }
}
