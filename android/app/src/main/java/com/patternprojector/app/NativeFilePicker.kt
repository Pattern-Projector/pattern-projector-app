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

    private var pendingCreateData: String? = null

    @PluginMethod
    fun open(call: PluginCall) {
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
            )
            type = "*/*"
            putExtra(
                Intent.EXTRA_MIME_TYPES,
                arrayOf("application/pdf", "image/svg+xml", "image/png", "image/jpeg", "image/webp"),
            )
        }
        startActivityForResult(call, intent, "openResult")
    }

    @ActivityCallback
    private fun openResult(call: PluginCall?, result: ActivityResult) {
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
        takePersistablePermission(uri, data.flags)
        try {
            val res = readUri(uri)
            res.put("ref", uri.toString())
            call.resolve(res)
        } catch (e: Exception) {
            call.reject("Failed to read file: ${e.message}")
        }
    }

    @PluginMethod
    fun create(call: PluginCall) {
        val name = call.getString("name", "pattern") ?: "pattern"
        val mimeType = call.getString("mimeType", "application/octet-stream") ?: "application/octet-stream"
        pendingCreateData = call.getString("data", "") ?: ""

        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            addFlags(
                Intent.FLAG_GRANT_READ_URI_PERMISSION or
                    Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                    Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION,
            )
            type = mimeType
            putExtra(Intent.EXTRA_TITLE, name)
        }
        startActivityForResult(call, intent, "createResult")
    }

    @ActivityCallback
    private fun createResult(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        val data = result.data
        if (result.resultCode != Activity.RESULT_OK || data == null) {
            pendingCreateData = null
            call.reject("User cancelled file save")
            return
        }
        val uri = data.data
        if (uri == null) {
            pendingCreateData = null
            call.reject("No destination selected")
            return
        }
        takePersistablePermission(uri, data.flags)
        try {
            val bytes = Base64.decode(pendingCreateData ?: "", Base64.NO_WRAP)
            pendingCreateData = null
            writeUriBytes(uri, bytes)
            val displayName = queryDisplayName(uri) ?: "pattern.svg"
            call.resolve(JSObject().apply {
                put("ref", uri.toString())
                put("name", displayName)
            })
        } catch (e: Exception) {
            pendingCreateData = null
            call.reject("Failed to save file: ${e.message}")
        }
    }

    @PluginMethod
    fun read(call: PluginCall) {
        val ref = call.getString("ref")
        if (ref.isNullOrEmpty()) {
            call.reject("Missing ref")
            return
        }
        try {
            val uri = Uri.parse(ref)
            call.resolve(readUri(uri))
        } catch (e: Exception) {
            call.reject("Failed to read file: ${e.message}")
        }
    }

    @PluginMethod
    fun write(call: PluginCall) {
        val ref = call.getString("ref")
        val base64Data = call.getString("data")
        if (ref.isNullOrEmpty() || base64Data == null) {
            call.reject("Missing ref or data")
            return
        }
        try {
            val uri = Uri.parse(ref)
            val bytes = Base64.decode(base64Data, Base64.NO_WRAP)
            writeUriBytes(uri, bytes)
            call.resolve(JSObject().apply {
                put("lastModified", System.currentTimeMillis())
            })
        } catch (e: Exception) {
            call.reject("Failed to write file: ${e.message}")
        }
    }

    @PluginMethod
    fun release(call: PluginCall) {
        val ref = call.getString("ref")
        if (!ref.isNullOrEmpty()) {
            try {
                context.contentResolver.releasePersistableUriPermission(
                    Uri.parse(ref),
                    Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION,
                )
            } catch (e: Exception) {
                Log.w("NativeFilePicker", "Could not release persistable URI permission: ${e.message}")
            }
        }
        call.resolve()
    }

    private fun takePersistablePermission(uri: Uri, intentFlags: Int) {
        val modeFlags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        val takeFlags = if (intentFlags != 0) (intentFlags and modeFlags) else modeFlags
        try {
            context.contentResolver.takePersistableUriPermission(
                uri,
                if (takeFlags != 0) takeFlags else modeFlags,
            )
        } catch (e: Exception) {
            Log.w("NativeFilePicker", "Could not take persistable URI permission: ${e.message}")
        }
    }

    private fun writeUriBytes(uri: Uri, bytes: ByteArray) {
        val os = context.contentResolver.openOutputStream(uri, "wt")
            ?: context.contentResolver.openOutputStream(uri)
            ?: throw IOException("Unable to open output stream")
        os.use {
            it.write(bytes)
            it.flush()
        }
    }

    private fun queryDisplayName(uri: Uri): String? {
        context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
            if (cursor.moveToFirst()) {
                val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (nameIndex >= 0) return cursor.getString(nameIndex)
            }
        }
        return null
    }

    /** Reads a content URI as { name, mimeType, data (base64) }. */
    private fun readUri(uri: Uri): JSObject {
        val resolver = context.contentResolver
        val displayName = queryDisplayName(uri) ?: "pattern"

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
}
