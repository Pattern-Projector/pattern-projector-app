package com.patternprojector.app

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.provider.DocumentsContract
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
import java.io.File
import java.io.FileOutputStream
import java.io.IOException

@CapacitorPlugin(name = "NativeFilePicker")
class NativeFilePicker : Plugin() {

    private var pendingCreateData: String? = null

    /**
     * Data for the next create, sent in pieces with stage(). Capacitor keeps the last call's options
     * in the activity's saved state while the system save screen is open, and Android crashes the app
     * if that is over about 1 MB. Keeping the data out of the call's options avoids that.
     */
    private val stagedFile: File
        get() = File(context.cacheDir, "pending-create.bin")

    @PluginMethod
    fun stage(call: PluginCall) {
        val index = call.getInt("index")
        val chunk = call.getString("data")
        if (index == null || chunk == null) {
            call.reject("Missing index or data")
            return
        }
        try {
            val bytes = Base64.decode(chunk, Base64.NO_WRAP)
            FileOutputStream(stagedFile, index != 0).use { it.write(bytes) }
            call.resolve()
        } catch (e: Throwable) {
            stagedFile.delete()
            call.reject("Failed to stage file: ${e.message}")
        }
    }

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
        // Without data, the file was sent with stage().
        pendingCreateData = call.getString("data")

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
            clearPendingCreate()
            call.reject("User cancelled file save")
            return
        }
        val uri = data.data
        if (uri == null) {
            clearPendingCreate()
            call.reject("No destination selected")
            return
        }
        takePersistablePermission(uri, data.flags)
        try {
            val inline = pendingCreateData
            if (inline != null) {
                writeUriBytes(uri, Base64.decode(inline, Base64.NO_WRAP))
            } else {
                copyStagedTo(uri)
            }
            clearPendingCreate()
            val (savedUri, savedName) = keepExtension(uri, call.getString("name") ?: "pattern.svg")
            call.resolve(JSObject().apply {
                put("ref", savedUri.toString())
                put("name", savedName)
            })
        } catch (e: Throwable) {
            clearPendingCreate()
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

    /**
     * The name can be changed on the save screen, and Google Drive keeps it without its extension if
     * that was removed. Puts back the extension of the name the app asked for. The file is already
     * saved, so if it can't be renamed it's left with the name it has.
     */
    private fun keepExtension(uri: Uri, askedName: String): Pair<Uri, String> {
        val name = try {
            queryDisplayName(uri)
        } catch (e: Exception) {
            Log.w("NativeFilePicker", "Could not read the saved file's name: ${e.message}")
            null
        } ?: return Pair(uri, askedName)
        val extension = askedName.substringAfterLast('.', "")
        if (extension.isEmpty() || name.endsWith(".$extension", ignoreCase = true)) return Pair(uri, name)
        val fullName = "${name.trimEnd('.', ' ')}.$extension"
        val renamed = try {
            DocumentsContract.renameDocument(context.contentResolver, uri, fullName)
        } catch (e: Exception) {
            Log.w("NativeFilePicker", "Could not rename the saved file: ${e.message}")
            null
        } ?: return Pair(uri, name)
        // Some places give a renamed file a new address, which needs its own lasting permission.
        if (renamed != uri) takePersistablePermission(renamed, 0)
        val newName = try {
            queryDisplayName(renamed)
        } catch (e: Exception) {
            null
        }
        return Pair(renamed, newName ?: fullName)
    }

    private fun clearPendingCreate() {
        pendingCreateData = null
        stagedFile.delete()
    }

    private fun copyStagedTo(uri: Uri) {
        val file = stagedFile
        if (!file.exists()) throw IOException("Nothing to save")
        val os = context.contentResolver.openOutputStream(uri, "wt")
            ?: context.contentResolver.openOutputStream(uri)
            ?: throw IOException("Unable to open output stream")
        os.use { out -> file.inputStream().use { it.copyTo(out) } }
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
