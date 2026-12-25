package vn.casla.casla_asset

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.EventChannel
import io.flutter.plugin.common.MethodChannel
import java.security.NoSuchAlgorithmException
import java.util.concurrent.Executors
import javax.crypto.Mac
import javax.crypto.SecretKeyFactory
import javax.crypto.spec.PBEKeySpec
import javax.crypto.spec.SecretKeySpec
import kotlin.text.Charsets.UTF_8

class MainActivity : FlutterActivity() {
    // PBKDF2 with 600,000 iterations takes around a second: keep it off the main thread.
    private val worker = Executors.newSingleThreadExecutor()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var scanReceiver: BroadcastReceiver? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        ensureDataWedgeProfile()
    }

    /**
     * Zebra only: asks DataWedge to create (or repair) this app's profile, so a new device
     * needs no manual set-up. Same values as the hand-made profile of the other CASLA app:
     * intent output as a broadcast with our action, keystroke output off. Sent on every
     * launch; DataWedge applies it only to the profile named here. Nothing is sent on a
     * device without DataWedge. If the app is already tied to another profile, DataWedge
     * refuses the association and that profile stays in charge.
     */
    private fun ensureDataWedgeProfile() {
        val installed = runCatching { packageManager.getPackageInfo(DATAWEDGE_PACKAGE, 0) }.isSuccess
        if (!installed) return

        fun plugin(name: String, reset: Boolean, params: Bundle) = Bundle().apply {
            putString("PLUGIN_NAME", name)
            putString("RESET_CONFIG", if (reset) "true" else "false")
            putBundle("PARAM_LIST", params)
        }
        val intentOutput = plugin("INTENT", true, Bundle().apply {
            putString("intent_output_enabled", "true")
            putString("intent_action", DATAWEDGE_SCAN_ACTION)
            putString("intent_category", "")
            putString("intent_delivery", "2") // broadcast
        })
        val keystroke = plugin("KEYSTROKE", false, Bundle().apply { putString("keystroke_output_enabled", "false") })
        // Merged, not reset. Asset labels are QR codes only: every other decoder is switched
        // off, since the imager tries each enabled one on every frame. With all of them on, a
        // frame that fails to decode a label took 40-160 ms and a read often needed 4-8 such
        // frames (TC22, 2026-12-10).
        val barcode = plugin("BARCODE", false, Bundle().apply {
            putString("scanner_input_enabled", "true")
            putString("scanner_selection", "auto")
            for (decoder in OTHER_DECODERS) putString(decoder, "false")
            putString("decoder_qrcode", "true")
            // Press and Release: a short press starts a read that goes on after the trigger is
            // let go, until a label is decoded or the beam timer ends. Users tap the trigger
            // (0.2 s) while a dense label can take up to 0.75 s to decode; in Trigger mode the
            // read stopped at release and they had to press again.
            putString("aim_type", "3")
            putString("beam_timer", "2000")
        })
        val profile = Bundle().apply {
            putString("PROFILE_NAME", DATAWEDGE_PROFILE)
            putString("PROFILE_ENABLED", "true")
            putString("CONFIG_MODE", "CREATE_IF_NOT_EXIST")
            putParcelableArray(
                "APP_LIST",
                arrayOf(Bundle().apply {
                    putString("PACKAGE_NAME", packageName)
                    putStringArray("ACTIVITY_LIST", arrayOf("*"))
                }),
            )
            putParcelableArrayList("PLUGIN_CONFIG", arrayListOf(intentOutput, keystroke, barcode))
        }
        runCatching {
            sendBroadcast(
                Intent("com.symbol.datawedge.api.ACTION")
                    .setPackage(DATAWEDGE_PACKAGE)
                    .putExtra("com.symbol.datawedge.api.SET_CONFIG", profile),
            )
        }
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "pbkdf2" -> {
                    val password = call.argument<ByteArray>("password")
                    val salt = call.argument<ByteArray>("salt")
                    val iterations = call.argument<Int>("iterations")
                    val length = call.argument<Int>("length")
                    if (password == null || salt == null || iterations == null || length == null) {
                        result.error("invalid_arguments", "password, salt, iterations and length are required", null)
                        return@setMethodCallHandler
                    }
                    worker.execute {
                        try {
                            val dk = pbkdf2Sha256(password, salt, iterations, length)
                            mainHandler.post { result.success(dk) }
                        } catch (e: Exception) {
                            mainHandler.post { result.error("pbkdf2_failed", e.javaClass.simpleName, null) }
                        } finally {
                            password.fill(0)
                        }
                    }
                }
                "deviceName" -> result.success("${Build.MANUFACTURER} ${Build.MODEL}".trim())
                // What is installed, for the update check: the build number is the versionCode.
                "appVersion" -> {
                    val info = packageManager.getPackageInfo(packageName, 0)
                    @Suppress("DEPRECATION")
                    val build = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode.toInt() else info.versionCode
                    result.success(mapOf("version" to (info.versionName ?: ""), "build" to build))
                }
                "openUrl" -> {
                    val uri = call.argument<String>("url")?.let(Uri::parse)
                    if (uri != null && !uri.host.isNullOrBlank() &&
                        (uri.scheme == "https" || uri.scheme == "http")
                    ) {
                        result.success(openBrowser(uri, "com.android.chrome") || openBrowser(uri, null))
                    } else {
                        result.success(false)
                    }
                }
                else -> result.notImplemented()
            }
        }
        // PDA scanners in "broadcast" output mode: each read arrives as an intent.
        EventChannel(flutterEngine.dartExecutor.binaryMessenger, SCAN_CHANNEL).setStreamHandler(
            object : EventChannel.StreamHandler {
                override fun onListen(arguments: Any?, events: EventChannel.EventSink) {
                    stopScanReceiver()
                    val receiver = object : BroadcastReceiver() {
                        override fun onReceive(context: Context, intent: Intent) {
                            scanText(intent)?.let { events.success(it) }
                        }
                    }
                    val filter = IntentFilter().apply { SCAN_ACTIONS.forEach { addAction(it) } }
                    // Exported: the scanner service is another app.
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                        registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED)
                    } else {
                        @Suppress("UnspecifiedRegisterReceiverFlag")
                        registerReceiver(receiver, filter)
                    }
                    scanReceiver = receiver
                }

                override fun onCancel(arguments: Any?) = stopScanReceiver()
            },
        )
    }

    private fun openBrowser(uri: Uri, browser: String?): Boolean = try {
        startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE).setPackage(browser))
        true
    } catch (_: android.content.ActivityNotFoundException) {
        false
    } catch (_: SecurityException) {
        false
    }

    private fun stopScanReceiver() {
        scanReceiver?.let { runCatching { unregisterReceiver(it) } }
        scanReceiver = null
    }

    override fun onDestroy() {
        stopScanReceiver()
        worker.shutdown()
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "vn.casla.asset/native"
        private const val SCAN_CHANNEL = "vn.casla.asset/scans"

        private const val DATAWEDGE_PACKAGE = "com.symbol.datawedge"
        private const val DATAWEDGE_PROFILE = "CASLA Kiem ke"
        private const val DATAWEDGE_SCAN_ACTION = "vn.casla.asset.SCAN"

        /** Every DataWedge decoder except `decoder_qrcode` (DataWedge 15 "Decoders" list). */
        private val OTHER_DECODERS = listOf(
            "decoder_australian_postal", "decoder_aztec", "decoder_canadian_postal", "decoder_chinese_2of5",
            "decoder_codabar", "decoder_codablock", "decoder_code11", "decoder_code32", "decoder_code39",
            "decoder_code93", "decoder_code128", "decoder_composite_ab", "decoder_composite_c",
            "decoder_datamatrix", "decoder_signature", "decoder_d2of5", "decoder_dotcode", "decoder_dutch_postal",
            "decoder_ean8", "decoder_ean13", "decoder_finnish_postal_4s", "decoder_grid_matrix",
            "decoder_gs1_databar", "decoder_gs1_databar_lim", "decoder_gs1_databar_exp", "decoder_gs1_datamatrix",
            "decoder_gs1_digitallink", "decoder_gs1_qrcode", "decoder_hanxin", "decoder_i2of5",
            "decoder_japanese_postal", "decoder_korean_3of5", "decoder_mailmark", "decoder_matrix_2of5",
            "decoder_maxicode", "decoder_micr_e13b", "decoder_micropdf", "decoder_microqr", "decoder_msi",
            "decoder_ocr_a", "decoder_ocr_b", "decoder_pdf417", "decoder_tlc39", "decoder_trioptic39",
            "decoder_uk_postal", "decoder_us_currency", "decoder_usplanet", "decoder_us_postal",
            "decoder_uspostnet", "decoder_upca", "decoder_upce0", "decoder_upce1", "decoder_us4state",
            "decoder_us4state_fics",
        )

        /** Default broadcast actions of common PDA brands, plus one to set in DataWedge-style tools. */
        private val SCAN_ACTIONS = listOf(
            DATAWEDGE_SCAN_ACTION, // Zebra DataWedge (profile made by ensureDataWedgeProfile) or any configurable scanner
            "com.cipherlab.barcodebaseapi.PASS_DATA_2_APP", // CipherLab (RS38): fixed by the reader service
            "android.intent.ACTION_DECODE_DATA", // Urovo
            "nlscan.action.SCANNER_RESULT", // Newland
            "android.intent.action.SCANRESULT", // iData
            "com.scanner.broadcast", // Chainway
            "com.sunmi.scanner.ACTION_DATA_CODE_RECEIVED", // Sunmi
            "scan.rcv.message", // Seuic
        )

        private val SCAN_EXTRAS = listOf(
            "com.symbol.datawedge.data_string",
            "Decoder_Data", // CipherLab
            "barcode_string",
            "SCAN_BARCODE1",
            "value",
            "data",
            "barocode",
            "barcode",
            "scannerdata",
        )

        fun scanText(intent: Intent): String? {
            for (key in SCAN_EXTRAS) {
                intent.getStringExtra(key)?.takeIf { it.isNotBlank() }?.let { return it }
            }
            // Some scanners send bytes only.
            intent.getByteArrayExtra("barocode")?.let { bytes ->
                val length = intent.getIntExtra("length", bytes.size).coerceIn(0, bytes.size)
                return String(bytes, 0, length, UTF_8)
            }
            return null
        }

        /**
         * PBKDF2-HMAC-SHA256 over the exact password bytes Dart sent (UTF-8 of the NFC form).
         *
         * SecretKeyFactory runs in native code but takes chars and encodes them as UTF-8
         * itself, which gives back the same bytes for valid UTF-8 input. It only exists from
         * API 26; older devices fall back to an HMAC loop over the raw bytes.
         */
        fun pbkdf2Sha256(password: ByteArray, salt: ByteArray, iterations: Int, length: Int): ByteArray {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                try {
                    val chars = String(password, UTF_8).toCharArray()
                    val spec = PBEKeySpec(chars, salt, iterations, length * 8)
                    try {
                        return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).encoded
                    } finally {
                        spec.clearPassword()
                        chars.fill('\u0000')
                    }
                } catch (_: NoSuchAlgorithmException) {
                    // Fall through to the HMAC loop.
                }
            }
            return pbkdf2WithMac(password, salt, iterations, length)
        }

        private fun pbkdf2WithMac(password: ByteArray, salt: ByteArray, iterations: Int, length: Int): ByteArray {
            val mac = Mac.getInstance("HmacSHA256")
            mac.init(SecretKeySpec(password, "HmacSHA256"))
            val hLen = mac.macLength
            val blocks = (length + hLen - 1) / hLen
            val out = ByteArray(length)
            for (block in 1..blocks) {
                mac.update(salt)
                mac.update(byteArrayOf((block ushr 24).toByte(), (block ushr 16).toByte(), (block ushr 8).toByte(), block.toByte()))
                var u = mac.doFinal()
                val t = u.copyOf()
                for (i in 1 until iterations) {
                    u = mac.doFinal(u)
                    for (j in t.indices) t[j] = (t[j].toInt() xor u[j].toInt()).toByte()
                }
                val offset = (block - 1) * hLen
                System.arraycopy(t, 0, out, offset, minOf(hLen, length - offset))
            }
            return out
        }
    }
}
