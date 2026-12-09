package com.saferide.driver

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.LocationManager
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import com.google.android.gms.location.LocationCallback
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationResult
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.Priority
import java.util.concurrent.Executors

class SharingService : Service() {
    companion object {
        const val START = "com.saferide.driver.START"
        const val STOP = "com.saferide.driver.STOP"
        const val CHANNEL = "sharing"
        @Volatile var active = false
        @Volatile var statusText = "Sharing stopped"
        @Volatile var accuracyText = "—"
        @Volatile var lastUploadText = "—"
        @Volatile var connectionText = "Offline"
        @Volatile private var instance: SharingService? = null
        fun stopImmediately(context: android.content.Context) {
            val running = instance
            if (running != null) running.shutdown("Sharing stopped")
            else context.startService(Intent(context, SharingService::class.java).setAction(STOP))
        }
    }

    private val main = Handler(Looper.getMainLooper())
    private val io = Executors.newSingleThreadExecutor()
    private val fused by lazy { LocationServices.getFusedLocationProviderClient(this) }
    private var callback: LocationCallback? = null
    private var lease: Lease? = null
    private val localLease = LocalLease()
    private val buffer = LatestObservationBuffer()
    private val backoff = RetryBackoff()
    private var lastUploadElapsed = 0L
    private var uploadBusy = false
    private var checkBusy = false
    private var lastCheckElapsed = 0L
    private var nextAttemptElapsed = 0L
    @Volatile private var stopping = false
    private var sampleMs = 5_000L
    private var uploadMs = 15_000L
    private val pulse = object : Runnable {
        override fun run() {
            val current = lease ?: return
            val now = SystemClock.elapsedRealtime()
            if (mustStop(allowed(), settingsEnabled(), Api.signedIn, true, localLease.valid(now))) {
                shutdown("Permission, location, login or sharing lease unavailable"); return
            }
            if (!checkBusy && now - lastCheckElapsed >= 15_000) {
                checkBusy = true; lastCheckElapsed = now
                io.execute {
                    try {
                        Api.me()
                        val state = Api.status(current)
                        if (!state.optBoolean("sharing") || state.optString("sessionId") != current.sessionId)
                            throw ApiFailure(409, "SESSION_REVOKED", "Sharing stopped")
                        val duties = Api.duties()
                        if (duties.none { it.kind == current.duty.kind && it.tripId == current.duty.tripId && it.active })
                            throw ApiFailure(404, "DUTY_ENDED", "Duty completed or assignment changed")
                        val heartbeat = Api.heartbeat(current)
                        if (!heartbeat.optBoolean("sharing") || heartbeat.optString("sessionId") != current.sessionId)
                            throw ApiFailure(409, "SESSION_REVOKED", "Sharing stopped")
                        main.post { if (lease == current && !stopping) { localLease.acknowledge(SystemClock.elapsedRealtime()); connectionText = "Connected" }; checkBusy = false }
                    } catch (e: ApiFailure) {
                        main.post {
                            checkBusy = false; connectionText = "Disconnected"
                            if (lease == current && (e.status == 401 || e.status == 403 || e.status == 404 || e.code == "SESSION_REVOKED"))
                                shutdown("Session or assigned duty unavailable")
                        }
                    } catch (_: Exception) { main.post { checkBusy = false; connectionText = "Disconnected" } }
                }
            }
            sendNewest()
            main.postDelayed(this, 2_000)
        }
    }

    override fun onCreate() {
        super.onCreate()
        Api.init(this)
        instance = this
        (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(
            NotificationChannel(CHANNEL, "Active GPS sharing", NotificationManager.IMPORTANCE_LOW))
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) { shutdown("Sharing stopped"); return START_NOT_STICKY }
        if (intent?.action != START || lease != null) return START_NOT_STICKY
        val kind = intent.getStringExtra("kind") ?: return START_NOT_STICKY
        val tripId = intent.getStringExtra("tripId") ?: return START_NOT_STICKY
        val sessionId = intent.getStringExtra("sessionId") ?: return START_NOT_STICKY
        if (!Api.signedIn || !allowed() || !settingsEnabled()) { stopSelf(); return START_NOT_STICKY }
        sampleMs = intent.getLongExtra("sampleMs", 5_000).coerceIn(3_000, 30_000)
        uploadMs = intent.getLongExtra("uploadMs", 15_000).coerceIn(15_000, 60_000)
        accuracyText = "—"
        lastUploadText = "—"
        lease = Lease(Duty(kind, tripId, intent.getStringExtra("title") ?: "Duty", "", true), sessionId)
        stopping = false
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(7, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION)
            else startForeground(7, notification())
            val priority = if (currentPermissionMode() == PermissionMode.PRECISE)
                Priority.PRIORITY_HIGH_ACCURACY else Priority.PRIORITY_BALANCED_POWER_ACCURACY
            val request = LocationRequest.Builder(priority, sampleMs).setMinUpdateIntervalMillis(sampleMs).build()
            callback = object : LocationCallback() {
                override fun onLocationResult(result: LocationResult) {
                    result.locations.forEach { location ->
                        if (!location.hasAccuracy() || !location.accuracy.isFinite() || location.accuracy < 0 || !location.latitude.isFinite() || !location.longitude.isFinite()) return@forEach
                        if (location.time > System.currentTimeMillis() + 1_000 || System.currentTimeMillis() - location.time > 60_000) return@forEach
                        val observation = Observation(location.latitude, location.longitude, location.accuracy.toDouble(),
                            location.time, if (location.hasBearing()) location.bearing.toDouble() else null,
                            if (location.hasSpeed()) location.speed.toDouble() else null)
                        accuracyText = "${observation.quality} · ±${location.accuracy.toInt()} m"
                        buffer.offer(observation)
                    }
                    sendNewest()
                }
            }
            fused.requestLocationUpdates(request, callback!!, Looper.getMainLooper())
                .addOnFailureListener { shutdown("Location provider unavailable") }
            localLease.acknowledge(SystemClock.elapsedRealtime())
            active = true
            statusText = "Sharing ${lease!!.duty.title}"
            connectionText = "Connecting"
            main.post(pulse)
        } catch (_: SecurityException) { shutdown("Location permission lost") }
        catch (_: Exception) { shutdown("Could not start GPS sharing") }
        return START_NOT_STICKY
    }

    private fun sendNewest() {
        val current = lease ?: return
        val now = SystemClock.elapsedRealtime()
        if (stopping || uploadBusy || now - lastUploadElapsed < uploadMs || now < nextAttemptElapsed) return
        val point = buffer.peek(System.currentTimeMillis()) ?: return
        uploadBusy = true
        io.execute {
            if (stopping || lease != current) { main.post { uploadBusy = false }; return@execute }
            try {
                val answer = Api.upload(current, point)
                main.post {
                    if (lease == current && !stopping) {
                        if (!answer.optBoolean("sharing") || answer.optString("sessionId") != current.sessionId) shutdown("Sharing stopped by server")
                        else {
                            buffer.acknowledge(point.requestId); backoff.reset()
                            lastUploadElapsed = SystemClock.elapsedRealtime()
                            lastUploadText = java.text.DateFormat.getTimeInstance().format(java.util.Date())
                            connectionText = "Connected"
                        }
                    }
                }
            } catch (e: ApiFailure) {
                main.post {
                    if (lease == current && !stopping) {
                        connectionText = "Disconnected"
                        when {
                            e.status == 401 || e.status == 403 || e.status == 404 || e.code == "SESSION_REVOKED" -> shutdown("Session or duty unavailable")
                            e.status == 429 -> { nextAttemptElapsed = SystemClock.elapsedRealtime() + 15_000; buffer.acknowledge(point.requestId) }
                            e.code == "LOCATION_STALE" || e.code == "LOCATION_JUMP" || e.code == "LOCATION_OUT_OF_ORDER" || e.code == "VALIDATION_ERROR" -> buffer.acknowledge(point.requestId)
                            else -> nextAttemptElapsed = SystemClock.elapsedRealtime() + backoff.nextDelayMs()
                        }
                    }
                }
            } catch (_: Exception) { main.post { if (lease == current && !stopping) { connectionText = "Disconnected"; nextAttemptElapsed = SystemClock.elapsedRealtime() + backoff.nextDelayMs() } } }
            finally { main.post { uploadBusy = false } }
        }
    }

    private fun currentPermissionMode() = permissionMode(
        checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED,
        checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED)
    private fun allowed() = currentPermissionMode() != PermissionMode.NONE
    private fun settingsEnabled(): Boolean {
        val manager = getSystemService(LOCATION_SERVICE) as LocationManager
        return manager.isProviderEnabled(LocationManager.GPS_PROVIDER) || manager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
    }
    private fun notification(): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val stop = PendingIntent.getService(this, 1, Intent(this, SharingService::class.java).setAction(STOP), PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL).setSmallIcon(android.R.drawable.ic_menu_mylocation)
            .setContentTitle("SafeRide GPS sharing / GPS साझा है").setContentText(lease?.duty?.title ?: "Assigned duty")
            .setContentIntent(open).setOngoing(true).addAction(android.R.drawable.ic_media_pause, "Stop / बंद करें", stop).build()
    }
    private fun shutdown(message: String) {
        val old = lease ?: run { stopSelf(); return }
        stopping = true
        lease = null
        active = false
        statusText = "$message · server stop pending"
        connectionText = "Disconnected"
        main.removeCallbacks(pulse)
        callback?.let { fused.removeLocationUpdates(it) }
        callback = null
        buffer.clear()
        Api.cancelActiveUpload()
        val queued = try { Api.queueStop(old); true } catch (_: Exception) { false }
        io.execute {
            if (!queued) { statusText = "$message · server lease expiry pending"; return@execute }
            repeat(3) { attempt ->
                try {
                    statusText = if (Api.flushPendingStop()) "$message · server confirmed" else "$message · server lease expiry pending"
                    return@execute
                } catch (_: Exception) {
                    if (attempt < 2) Thread.sleep((1_000L shl attempt))
                }
            }
            statusText = "$message · server lease expiry pending"
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }
    override fun onTaskRemoved(rootIntent: Intent?) { /* Foreground service remains visible until Stop or lease expiry. */ }
    override fun onDestroy() { if (lease != null) shutdown("Sharing interrupted"); instance = null; io.shutdown(); super.onDestroy() }
    override fun onBind(intent: Intent?): IBinder? = null
}
