package com.patternprojector.app;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

@CapacitorPlugin(name = "NativeFilePicker")
public class NativeFilePicker extends Plugin {

    private String pendingSaveData = null;

    @PluginMethod
    public void pickFile(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("*/*");
        String[] mimeTypes = new String[] {
            "application/pdf",
            "image/svg+xml",
            "image/png",
            "image/jpeg",
            "image/webp"
        };
        intent.putExtra(Intent.EXTRA_MIME_TYPES, mimeTypes);
        startActivityForResult(call, intent, "pickFileResult");
    }

    @ActivityCallback
    private void pickFileResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("User cancelled file selection");
            return;
        }

        Uri uri = result.getData().getData();
        if (uri == null) {
            call.reject("No file chosen");
            return;
        }

        try {
            call.resolve(readUri(uri));
        } catch (Exception e) {
            call.reject("Failed to read file: " + e.getMessage());
        }
    }

    /** Reads a content URI as { name, mimeType, data (base64) }. */
    private JSObject readUri(Uri uri) throws Exception {
        ContentResolver resolver = getContext().getContentResolver();
        String displayName = "pattern";
        Cursor cursor = resolver.query(uri, null, null, null, null);
        if (cursor != null) {
            if (cursor.moveToFirst()) {
                int nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (nameIndex >= 0) {
                    String name = cursor.getString(nameIndex);
                    if (name != null) displayName = name;
                }
            }
            cursor.close();
        }

        String mimeType = resolver.getType(uri);
        if (mimeType == null) {
            String lowerName = displayName.toLowerCase();
            if (lowerName.endsWith(".pdf")) mimeType = "application/pdf";
            else if (lowerName.endsWith(".svg")) mimeType = "image/svg+xml";
            else if (lowerName.endsWith(".png")) mimeType = "image/png";
            else if (lowerName.endsWith(".jpg") || lowerName.endsWith(".jpeg")) mimeType = "image/jpeg";
            else if (lowerName.endsWith(".webp")) mimeType = "image/webp";
            else mimeType = "application/octet-stream";
        }

        InputStream is = resolver.openInputStream(uri);
        if (is == null) throw new Exception("Unable to open input stream for selected file");

        ByteArrayOutputStream buffer = new ByteArrayOutputStream();
        byte[] data = new byte[8192];
        int nRead;
        while ((nRead = is.read(data, 0, data.length)) != -1) {
            buffer.write(data, 0, nRead);
        }
        buffer.flush();
        is.close();

        JSObject ret = new JSObject();
        ret.put("name", displayName);
        ret.put("mimeType", mimeType);
        ret.put("data", Base64.encodeToString(buffer.toByteArray(), Base64.NO_WRAP));
        return ret;
    }

    // Files opened from outside the app ("Open with" / "Share").

    @Override
    public void load() {
        // A file that launched the app.
        if (getActivity() != null) handleOpenIntent(getActivity().getIntent());
    }

    @Override
    protected void handleOnNewIntent(Intent intent) {
        super.handleOnNewIntent(intent);
        handleOpenIntent(intent);
    }

    @SuppressWarnings("deprecation")
    private void handleOpenIntent(Intent intent) {
        if (intent == null) return;
        Uri uri = null;
        if (Intent.ACTION_VIEW.equals(intent.getAction())) {
            uri = intent.getData();
        } else if (Intent.ACTION_SEND.equals(intent.getAction())) {
            Object stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (stream instanceof Uri) uri = (Uri) stream;
        }
        if (uri == null) return;
        try {
            // Retained until the web app adds its listener, so a file that launched the app isn't lost.
            notifyListeners("fileOpened", readUri(uri), true);
        } catch (Exception e) {
            android.util.Log.w("NativeFilePicker", "Could not read opened file: " + e.getMessage());
        }
        // Don't open the same file again if the activity is recreated.
        intent.setAction(null);
        intent.setData(null);
    }

    @PluginMethod
    public void saveFile(PluginCall call) {
        String name = call.getString("name", "pattern");
        String mimeType = call.getString("mimeType", "application/octet-stream");
        String base64Data = call.getString("data", "");

        this.pendingSaveData = base64Data;

        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(mimeType);
        intent.putExtra(Intent.EXTRA_TITLE, name);

        startActivityForResult(call, intent, "saveFileResult");
    }

    @ActivityCallback
    private void saveFileResult(PluginCall call, ActivityResult result) {
        if (call == null) return;
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            this.pendingSaveData = null;
            call.reject("User cancelled file save");
            return;
        }

        Uri uri = result.getData().getData();
        if (uri == null) {
            this.pendingSaveData = null;
            call.reject("No destination selected");
            return;
        }

        try {
            byte[] bytes = Base64.decode(this.pendingSaveData != null ? this.pendingSaveData : "", Base64.NO_WRAP);
            this.pendingSaveData = null;

            ContentResolver resolver = getContext().getContentResolver();
            OutputStream os = resolver.openOutputStream(uri);
            if (os == null) {
                call.reject("Unable to open output stream");
                return;
            }
            os.write(bytes);
            os.flush();
            os.close();

            JSObject ret = new JSObject();
            ret.put("success", true);
            ret.put("uri", uri.toString());
            call.resolve(ret);
        } catch (Exception e) {
            this.pendingSaveData = null;
            call.reject("Failed to save file: " + e.getMessage());
        }
    }
}
