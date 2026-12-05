package com.saferide.driver

import android.content.Context
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

data class Duty(val kind: String, val tripId: String, val title: String, val detail: String, val active: Boolean)
data class Lease(val duty: Duty, val sessionId: String)
class ApiFailure(val status: Int, val code: String, message: String) : Exception(message)

/** Existing browser contract: HTTPS, server cookie, Origin and CSRF remain mandatory. */
object Api {
    @Volatile private var cookie: String? = null
    @Volatile private var csrf: String? = null
    private lateinit var secureStore: SecureStore
    private var identity: String? = null
    private var pendingStart: Triple<String, String, Long>? = null
    @Volatile var signedIn = false
        private set

    fun init(context: Context) { if (!::secureStore.isInitialized) secureStore = SecureStore(context.applicationContext) }
    fun hasSavedSession() = secureStore.read().has("cookie")
    private fun authorized(user: JSONObject): Boolean {
        val role = user.optString("role")
        val abilities = user.optJSONArray("abilities")
        return role == "DRIVER" || role == "OWNER" && (0 until (abilities?.length() ?: 0)).any { abilities?.optString(it) == "DRIVER_DUTY" }
    }

    /** Restores credentials only after the server revalidates identity and role. Never restarts GPS. */
    @Synchronized fun restoreAndValidate(): Boolean {
        val saved = secureStore.read()
        cookie = saved.optString("cookie").takeIf { it.startsWith("sr_session=") }
        csrf = saved.optString("csrf").takeIf { it.isNotBlank() }
        identity = saved.optString("identity").takeIf { it.isNotBlank() }
        if (cookie == null || csrf == null || identity == null) { clear(); return false }
        val response = try { request("/auth/me") } catch (e: ApiFailure) {
            if (e.status == 401 || e.status == 403) clear()
            throw e
        }
        val user = response.getJSONObject("user")
        val current = user.optString("businessId") + ":" + user.optString("id")
        if (!authorized(user) || current != identity) { clear(); return false }
        csrf = response.getString("csrfToken")
        signedIn = true
        persistSession()
        try { flushPendingStop() } catch (_: Exception) { /* A later authenticated action can retry. */ }
        return true
    }

    private fun persistSession() = secureStore.update { it.put("cookie", cookie).put("csrf", csrf).put("identity", identity) }

    private fun request(path: String, body: JSONObject? = null): JSONObject {
        require(BuildConfig.API_BASE_URL.startsWith("https://")) { "Configure an HTTPS API URL for this build." }
        require(BuildConfig.WEB_ORIGIN.startsWith("https://")) { "Configure the server WEB_ORIGIN for this build." }
        val connection = URL(BuildConfig.API_BASE_URL + path).openConnection() as HttpURLConnection
        if (path == "/tracking/point") activeUpload = connection
        try {
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 8_000
        connection.readTimeout = 8_000
        connection.setRequestProperty("Accept", "application/json")
        cookie?.let { connection.setRequestProperty("Cookie", it) }
        if (body != null) {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setRequestProperty("Content-Type", "application/json")
            connection.setRequestProperty("Origin", BuildConfig.WEB_ORIGIN)
            csrf?.let { connection.setRequestProperty("x-csrf-token", it) }
            connection.outputStream.use { it.write(body.toString().toByteArray(Charsets.UTF_8)) }
        }
            val status = connection.responseCode
            val raw = (if (status < 400) connection.inputStream else connection.errorStream)
                ?.bufferedReader()?.use { it.readText() }.orEmpty()
            val result = if (raw.isBlank()) JSONObject() else JSONObject(raw)
            if (status !in 200..299) {
                val error = result.optJSONObject("error")
                throw ApiFailure(status, error?.optString("code").orEmpty(), error?.optString("message") ?: "Request failed")
            }
            if (path == "/auth/login") {
                cookie = connection.headerFields.entries.firstOrNull { it.key?.equals("Set-Cookie", true) == true }
                    ?.value?.firstOrNull { it.startsWith("sr_session=") }?.substringBefore(';')
                check(cookie != null) { "Server session cookie is missing." }
            }
            return result
        } finally {
            if (path == "/tracking/point" && activeUpload === connection) activeUpload = null
            connection.disconnect()
        }
    }

    @Synchronized fun login(identifier: String, password: String) {
        clear()
        val result = request("/auth/login", JSONObject().put("identifier", identifier).put("password", password))
        val user = result.getJSONObject("user")
        csrf = result.getString("csrfToken")
        if (!authorized(user)) {
            try { request("/auth/logout", JSONObject()) } catch (_: Exception) { }
            clear()
            throw IllegalStateException("This account has no driver duty access.")
        }
        identity = user.getString("businessId") + ":" + user.getString("id")
        signedIn = true
        persistSession()
    }

    @Synchronized fun clear() {
        cookie = null; csrf = null; identity = null; pendingStart = null; signedIn = false
        if (::secureStore.isInitialized) secureStore.update { it.remove("cookie"); it.remove("csrf"); it.remove("identity"); it.remove("pendingStop") }
    }
    fun logout() { try { request("/auth/logout", JSONObject()) } finally { clear() } }
    fun me() {
        val result = request("/auth/me")
        val user = result.getJSONObject("user")
        if (!authorized(user) || user.optString("businessId") + ":" + user.optString("id") != identity) {
            clear(); throw ApiFailure(403, "DRIVER_REVOKED", "Driver access changed")
        }
        csrf = result.getString("csrfToken")
        persistSession()
    }

    fun duties(): List<Duty> {
        val items = request("/driver/today").getJSONArray("items")
        return (0 until items.length()).map { i ->
            val x = items.getJSONObject(i)
            val kind = x.getString("kind")
            val runId = x.optString("runId")
            Duty(kind, if (kind == "run") runId else x.getString("id"), x.getString("title"),
                x.optString("summary") + " · " + x.optString("vehicleName") + " · " + x.optString("status"),
                if (kind == "run") runId.isNotBlank() && x.optString("status") == "ACTIVE" else x.optString("status") == "IN_PROGRESS")
        }
    }

    @Synchronized fun start(duty: Duty): Lease {
        flushPendingStop()
        val key = duty.kind + ":" + duty.tripId
        val previous = pendingStart
        val requestKey = if (previous?.first == key && System.currentTimeMillis() - previous.third < 40_000) previous.second
            else UUID.randomUUID().toString().also { pendingStart = Triple(key, it, System.currentTimeMillis()) }
        val result = try {
            request("/tracking/sharing", JSONObject().put("kind", duty.kind).put("tripId", duty.tripId)
                .put("enabled", true).put("idempotencyKey", requestKey))
        } catch (e: ApiFailure) {
            if (e.status < 500 && e.status != 429) pendingStart = null
            throw e
        }
        check(result.optBoolean("sharing") && result.optString("sessionId").isNotBlank()) { "Sharing was not acknowledged." }
        pendingStart = null
        return Lease(duty, result.getString("sessionId"))
    }
    fun stop(lease: Lease) = request("/tracking/sharing", fields(lease).put("enabled", false))
    fun queueStop(lease: Lease) = secureStore.update { it.put("pendingStop", fields(lease).put("createdAt", System.currentTimeMillis())) }
    @Volatile private var activeUpload: HttpURLConnection? = null
    fun cancelActiveUpload() { activeUpload?.disconnect() }
    fun flushPendingStop(): Boolean {
        val item = secureStore.read().optJSONObject("pendingStop") ?: return false
        if (System.currentTimeMillis() - item.optLong("createdAt") > 60_000) {
            secureStore.update { it.remove("pendingStop") }; return false
        }
        val lease = Lease(Duty(item.getString("kind"), item.getString("tripId"), "", "", true), item.getString("sessionId"))
        try {
            stop(lease)
            secureStore.update { it.remove("pendingStop") }
            return true
        } catch (e: ApiFailure) {
            if (e.status == 401 || e.status == 403 || e.status == 404 || e.code == "SESSION_REVOKED")
                secureStore.update { it.remove("pendingStop") }
            else throw e
            return false
        }
    }
    fun heartbeat(lease: Lease) = request("/tracking/heartbeat", fields(lease))
    fun status(lease: Lease) = request("/tracking/status/${lease.duty.kind}/${lease.duty.tripId}")
    /** After process recreation, close this cookie's old publisher; never resume GPS automatically. */
    fun closeOrphanedSessions(duties: List<Duty>) {
        duties.filter { it.active }.forEach { duty ->
            try {
                val state = status(Lease(duty, ""))
                val sessionId = state.optString("sessionId")
                if (shouldCloseOrphanedPublisher(state.optBoolean("sharing"), sessionId)) {
                    queueStop(Lease(duty, sessionId))
                    flushPendingStop()
                }
            } catch (_: Exception) { /* The server lease expires without a heartbeat. */ }
        }
    }
    fun upload(lease: Lease, location: Observation): JSONObject {
        val point = fields(lease).put("requestId", location.requestId)
            .put("latitude", location.latitude).put("longitude", location.longitude)
            .put("accuracy", location.accuracy)
            .put("observedAt", java.time.Instant.ofEpochMilli(location.observedAtMs).toString())
        location.heading?.let { point.put("heading", it) }
        location.speed?.let { point.put("speed", it) }
        return request("/tracking/point", point)
    }
    private fun fields(lease: Lease) = JSONObject().put("kind", lease.duty.kind)
        .put("tripId", lease.duty.tripId).put("sessionId", lease.sessionId)
}
