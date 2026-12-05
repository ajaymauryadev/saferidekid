package com.saferide.driver

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val worker = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private val root by lazy { LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(24, 24, 24, 32) } }
    private var message: TextView? = null
    private var statusView: TextView? = null
    private var selected: Duty? = null
    private var duties = emptyList<Duty>()
    private var hindi = false
    private var sampleInput: EditText? = null
    private var uploadInput: EditText? = null
    private var visible = false
    private val refresh = object : Runnable { override fun run() { if (!isFinishing) { showStatus(); handler.postDelayed(this, 2_000) } } }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        Api.init(this)
        hindi = getPreferences(MODE_PRIVATE).getBoolean("hindi", false)
        setContentView(ScrollView(this).apply { addView(root) })
        draw()
        if (!Api.signedIn && Api.hasSavedSession()) restoreSession()
        handler.post(refresh)
    }
    override fun onResume() { super.onResume(); visible = true }
    override fun onPause() { visible = false; super.onPause() }
    private fun label(en: String, hi: String) = if (hindi) hi else en
    private fun text(value: String, size: Float = 17f): TextView = TextView(this).apply {
        text = value; textSize = size; setTextColor(Color.rgb(21, 46, 54)); setPadding(0, 10, 0, 10)
    }
    private fun button(value: String, action: () -> Unit) = Button(this).apply { text = value; setOnClickListener { action() }; root.addView(this) }
    private fun field(hintText: String, numeric: Boolean = false): EditText = EditText(this).apply {
        hint = hintText
        if (numeric) inputType = android.text.InputType.TYPE_CLASS_NUMBER
        root.addView(this)
    }
    private fun draw() {
        root.removeAllViews()
        root.addView(text("SafeRide Driver", 25f))
        button(if (hindi) "English" else "हिन्दी") { hindi = !hindi; getPreferences(MODE_PRIVATE).edit().putBoolean("hindi", hindi).apply(); draw() }
        message = text("").also { root.addView(it) }
        if (!Api.signedIn) {
            root.addView(text(label("Driver sign in", "ड्राइवर लॉगिन"), 21f))
            val identifier = field(label("Mobile or email", "मोबाइल या ईमेल"))
            val password = field(label("Password", "पासवर्ड")).apply { inputType = 129 }
            button(label("Sign in", "लॉगिन करें")) {
                val id = identifier.text.toString().trim(); val pass = password.text.toString()
                if (id.isBlank() || pass.isBlank()) { note(label("Enter your login details", "लॉगिन जानकारी भरें")); return@button }
                runWork { Api.login(id, pass); duties = Api.duties(); runOnUiThread { draw() } }
            }
            if (Api.hasSavedSession()) button(label("Retry saved session", "सहेजा सत्र फिर जांचें")) { restoreSession() }
            root.addView(text(label("Use the account activated by your operator. No GPS is shared at login.", "ऑपरेटर द्वारा चालू किए गए खाते का उपयोग करें। लॉगिन पर GPS साझा नहीं होता।"), 14f))
            return
        }
        button(label("Refresh assignments", "ड्यूटी फिर से देखें")) { loadDuties() }
        root.addView(text(label("Today's assigned duties", "आज की निर्धारित ड्यूटी"), 21f))
        if (duties.isEmpty()) root.addView(text(label("No duties loaded. Refresh to check.", "ड्यूटी नहीं दिखी। फिर से जांचें।")))
        duties.forEach { duty ->
            val suffix = if (duty.active) label("Active", "सक्रिय") else label("Start or complete in driver portal", "ड्राइवर पोर्टल में शुरू या पूरा करें")
            button("${duty.title} · ${duty.detail}\n$suffix") {
                selected = duty
                note(if (duty.active) label("Selected active duty", "सक्रिय ड्यूटी चुनी गई") else label("This duty is not active yet", "यह ड्यूटी अभी सक्रिय नहीं है"))
            }
        }
        button(label("Open existing driver duty portal", "मौजूदा ड्राइवर पोर्टल खोलें")) {
            startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(BuildConfig.WEB_ORIGIN + "/driver")))
        }
        root.addView(text(label("GPS sharing", "GPS साझा करना"), 21f))
        root.addView(text(label("Select an active duty, then choose Start Sharing. Location is shared only for that duty.", "सक्रिय ड्यूटी चुनें, फिर साझा करना शुरू करें दबाएं। स्थान केवल उसी ड्यूटी के लिए भेजा जाएगा।"), 14f))
        val prefs = getPreferences(MODE_PRIVATE)
        sampleInput = field(label("Sampling seconds (3–30)", "स्थान जांच अंतराल सेकंड (3–30)"), true).also { it.setText(prefs.getInt("sample", 5).toString()) }
        uploadInput = field(label("Upload seconds (15–60)", "स्थान भेजने का अंतराल सेकंड (15–60)"), true).also { it.setText(prefs.getInt("upload", 15).toString()) }
        button(label("Start Sharing", "साझा करना शुरू करें")) { startSharing() }
        button(label("Stop Sharing", "साझा करना बंद करें")) {
            SharingService.stopImmediately(this)
            note(label("Stopping sharing", "साझा करना बंद हो रहा है"))
        }
        button(label("Location settings", "स्थान सेटिंग")) { startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)) }
        button(label("Log out", "लॉग आउट")) {
            SharingService.stopImmediately(this)
            runWork { try { Api.logout() } finally { duties = emptyList(); selected = null; runOnUiThread { draw() } } }
        }
        statusView = text("").also { root.addView(it) }
        showStatus()
    }
    private fun loadDuties() = runWork { Api.me(); duties = Api.duties(); runOnUiThread { draw() } }
    private fun restoreSession() = runWork {
        if (Api.restoreAndValidate()) {
            runOnUiThread { draw(); note(label("Session restored. Sharing remains stopped.", "सत्र चालू है। स्थान साझा करना बंद है।")) }
            duties = Api.duties()
            Api.closeOrphanedSessions(duties)
            runOnUiThread { draw(); note(label("Session restored. Sharing remains stopped.", "सत्र चालू है। स्थान साझा करना बंद है।")) }
        } else runOnUiThread { draw(); note(label("Sign in again", "फिर लॉगिन करें")) }
    }
    private fun startSharing() {
        val duty = selected
        if (duty == null || !duty.active) { note(label("Select an active duty first", "पहले सक्रिय ड्यूटी चुनें")); return }
        if (SharingService.active) { note(label("Stop the current sharing first", "पहले मौजूदा साझा करना बंद करें")); return }
        val sample = sampleInput?.text.toString().toIntOrNull()
        val upload = uploadInput?.text.toString().toIntOrNull()
        if (sample == null || sample !in 3..30 || upload == null || upload !in 15..60) {
            note(label("Check sampling and upload intervals", "दोनों अंतराल जांचें")); return
        }
        getPreferences(MODE_PRIVATE).edit().putInt("sample", sample).putInt("upload", upload).apply()
        val locationManager = getSystemService(LOCATION_SERVICE) as LocationManager
        val enabled = locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER) || locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)
        if (!enabled) { note(label("Turn on device location first", "पहले फोन का स्थान चालू करें")); startActivity(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)); return }
        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) != PackageManager.PERMISSION_GRANTED &&
            checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION), 10)
            return
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 11)
            note(label("Allow notifications, then tap Start Sharing again", "सूचनाओं की अनुमति दें, फिर साझा करना शुरू करें दबाएं"))
            return
        }
        runWork {
            Api.me()
            val confirmed = Api.duties().any { it.kind == duty.kind && it.tripId == duty.tripId && it.active }
            check(confirmed) { "Duty is no longer active. Refresh assignments." }
            val lease = Api.start(duty)
            runOnUiThread {
                if (!visible) { runWork { Api.stop(lease) }; note(label("Return to the app and start sharing again", "ऐप में लौटकर साझा करना फिर शुरू करें")); return@runOnUiThread }
                try {
                    val intent = Intent(this, SharingService::class.java).setAction(SharingService.START)
                        .putExtra("kind", duty.kind).putExtra("tripId", duty.tripId).putExtra("sessionId", lease.sessionId)
                        .putExtra("title", duty.title).putExtra("sampleMs", sample * 1_000L).putExtra("uploadMs", upload * 1_000L)
                    ContextCompat.startForegroundService(this, intent)
                    note(label("Starting visible GPS sharing", "दिखाई देने वाला GPS साझा करना शुरू हो रहा है"))
                } catch (e: Exception) { runWork { Api.stop(lease) }; note(e.message ?: "Service failed") }
            }
        }
    }
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode == 10 || requestCode == 11) note(label("Permission updated. Tap Start Sharing again.", "अनुमति बदल गई। साझा करना शुरू करें फिर दबाएं।"))
    }
    private fun runWork(work: () -> Unit) = worker.execute {
        try { work() } catch (e: Exception) {
            if (e is ApiFailure && e.status == 401) { Api.clear(); duties = emptyList(); selected = null; runOnUiThread { draw() } }
            runOnUiThread { note(e.message ?: "Request failed") }
        }
    }
    private fun note(value: String) { message?.text = value }
    private fun showStatus() {
        if (!Api.signedIn) return
        val value = label("Sharing", "साझा") + ": " + SharingService.statusText + "\n" +
            label("Accuracy", "सटीकता") + ": " + SharingService.accuracyText + "\n" +
            label("Last upload", "आखिरी भेजा") + ": " + SharingService.lastUploadText + "\n" +
            label("Connection", "कनेक्शन") + ": " + SharingService.connectionText
        statusView?.text = value
    }
    override fun onDestroy() { handler.removeCallbacks(refresh); worker.shutdown(); super.onDestroy() }
}
