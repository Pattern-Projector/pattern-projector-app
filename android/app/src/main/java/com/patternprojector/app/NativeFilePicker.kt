package com.patternprojector.app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import android.util.Log
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import java.io.IOException

@CapacitorPlugin(name = "NativeFilePicker")
class NativeFilePicker : Plugin() {

    private var pendingSaveData: String? = null

    @PluginMethod
    fun pickFile(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(
                Intent.EXTRA_MIME_TYPES,
                arrayOf("application/pdf", "image/svg+xml", "image/png", "image/jpeg", "image/webp"),
            )
        }
        startActivityForResult(call, intent, "pickFileResult")
    }

    // Found by name by Capacitor (see startActivityForResult above).
    @ActivityCallback
    private fun pickFileResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            call.reject("User cancelled file selection")
            return
        }
        val uri = data.data
        if (uri == null) {
            call.reject("No file chosen")
            return
        }
        try {
            call.resolve(readUri(uri))
        } catch (e: Exception) {
            call.reject("Failed to read file: ${e.message}")
        }
    }

    /** Reads a content URI as { name, mimeType, data (base64) }. */
    private fun readUri(uri: Uri): JSObject {
        val resolver = context.contentResolver
        var displayName = "pattern"
        resolver.query(uri, null, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (nameIndex >= 0) cursor.getString(nameIndex)?.let { displayName = it }
            }
        }

        val mimeType = resolver.getType(uri) ?: run {
            val lowerName = displayName.lowercase()
            when {
                lowerName.endsWith(".pdf") -> "application/pdf"
                lowerName.endsWith(".svg") -> "image/svg+xml"
                lowerName.endsWith(".png") -> "image/png"
                lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg") -> "image/jpeg"
                lowerName.endsWith(".webp") -> "image/webp"
                else -> "application/octet-stream"
            }
        }

        val bytes = resolver.openInputStream(uri)?.use { it.readBytes() }
            ?: throw IOException("Unable to open input stream for selected file")

        return JSObject().apply {
            put("name", displayName)
            put("mimeType", mimeType)
            put("data", Base64.encodeToString(bytes, Base64.NO_WRAP))
        }
    }

    // Files opened from outside the app ("Open with" / "Share").

    override fun load() {
        // A file that launched the app.
        activity?.let { handleOpenIntent(it.intent) }
    }

    override fun handleOnNewIntent(intent: Intent) {
        super.handleOnNewIntent(intent)
        handleOpenIntent(intent)
    }

    @Suppress("DEPRECATION")
    private fun handleOpenIntent(intent: Intent?) {
        if (intent == null) return
        val uri: Uri? = when (intent.action) {
            Intent.ACTION_VIEW -> intent.data
            Intent.ACTION_SEND -> intent.getParcelableExtra<android.os.Parcelable>(Intent.EXTRA_STREAM) as? Uri
            else -> null
        }
        if (uri == null) return
        try {
            // Retained until the web app adds its listener, so a file that launched the app isn't lost.
            notifyListeners("fileOpened", readUri(uri), true)
        } catch (e: Exception) {
            Log.w("NativeFilePicker", "Could not read opened file: ${e.message}")
        }
        // Don't open the same file again if the activity is recreated.
        intent.action = null
        intent.data = null
    }

    @PluginMethod
    fun saveFile(call: PluginCall) {
        val name = call.getString("name", "pattern") ?: "pattern"
        val mimeType = call.getString("mimeType", "application/octet-stream") ?: "application/octet-stream"
        pendingSaveData = call.getString("data", "") ?: ""

        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mimeType
            putExtra(Intent.EXTRA_TITLE, name)
        }
        startActivityForResult(call, intent, "saveFileResult")
    }

    @ActivityCallback
    private fun saveFileResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            pendingSaveData = null
            call.reject("User cancelled file save")
            return
        }
        val uri = data.data
        if (uri == null) {
            pendingSaveData = null
            call.reject("No destination selected")
            return
        }
        try {
            val bytes = Base64.decode(pendingSaveData ?: "", Base64.NO_WRAP)
            pendingSaveData = null
            val os = context.contentResolver.openOutputStream(uri)
            if (os == null) {
                call.reject("Unable to open output stream")
                return
            }
            os.use {
                it.write(bytes)
                it.flush()
            }
            call.resolve(JSObject().apply {
                put("success", true)
                put("uri", uri.toString())
            })
        } catch (e: Exception) {
            pendingSaveData = null
            call.reject("Failed to save file: ${e.message}")
        }
    }
}
