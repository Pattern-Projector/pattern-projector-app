package com.patternprojector.app

import android.content.pm.ActivityInfo
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.util.Log
import android.view.Display
import android.view.WindowManager
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.getcapacitor.BridgeActivity

class MainActivity : BridgeActivity(), DisplayManager.DisplayListener {

    private var displayManager: DisplayManager? = null
    private var activePresentation: ExtendedDisplayPresentation? = null
    private var activeDisplayId: Int? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        registerPlugin(NativeFilePicker::class.java)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes.layoutInDisplayCutoutMode =
                WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
        }
        window.apply {
            addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS)
            addFlags(WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN)
            // Keep the screen on: you're cutting, not touching the phone, while it projects.
            addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }

        displayManager = getSystemService(DISPLAY_SERVICE) as? DisplayManager
        super.onCreate(savedInstanceState)
        displayManager?.registerDisplayListener(this, null)

        applyFullscreen()
    }

    override fun load() {
        super.load()
        applyFullscreen()
        checkExistingDisplays()
    }

    private fun applyFullscreen() {
        try {
            WindowCompat.setDecorFitsSystemWindows(window, false)
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            controller.hide(
                WindowInsetsCompat.Type.systemBars() or
                        WindowInsetsCompat.Type.captionBar() or
                        WindowInsetsCompat.Type.statusBars() or
                        WindowInsetsCompat.Type.navigationBars()
            )
            controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        } catch (e: Exception) {
            Log.w(TAG, "Failed to apply fullscreen", e)
        }
    }

    override fun onResume() {
        super.onResume()
        requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        applyFullscreen()
        checkExistingDisplays()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            applyFullscreen()
        }
    }

    private fun checkExistingDisplays() {
        val dm = displayManager ?: return
        if (activePresentation != null && activePresentation?.isShowing == true) return

        val allDisplays = dm.displays
        val presDisplays = dm.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)

        Log.i(TAG, "checkExistingDisplays: Total=${allDisplays.size}, PresentationCategory=${presDisplays.size}")

        // Prioritize presentation displays; fallback to any non-default valid display
        val candidateDisplay = if (presDisplays.isNotEmpty()) {
            presDisplays.firstOrNull { it.displayId != Display.DEFAULT_DISPLAY && it.isValid }
        } else {
            allDisplays.firstOrNull { it.displayId != Display.DEFAULT_DISPLAY && it.isValid }
        }

        if (candidateDisplay != null) {
            showPresentation(candidateDisplay)
        }
    }

    private fun showPresentation(display: Display?) {
        if (display == null) return
        val displayId = display.displayId
        if (displayId == Display.DEFAULT_DISPLAY) return

        if (activePresentation != null && activePresentation?.isShowing == true) {
            Log.i(TAG, "Presentation already active on display $activeDisplayId")
            return
        }

        Log.i(TAG, "Launching ExtendedDisplayPresentation on display $displayId (\"${display.name}\")")
        try {
            val presentation = ExtendedDisplayPresentation(this, display, bridge)
            presentation.setOnDismissListener {
                Log.i(TAG, "Presentation dismissed on display $displayId")
                if (activeDisplayId == displayId) {
                    activePresentation = null
                    activeDisplayId = null
                }
            }
            activePresentation = presentation
            activeDisplayId = displayId
            presentation.show()
            Log.i(TAG, "Successfully showed ExtendedDisplayPresentation on display $displayId")
        } catch (ex: Exception) {
            Log.e(TAG, "Failed to launch presentation on display $displayId", ex)
        }
    }

    private fun dismissPresentation(displayId: Int) {
        if (activeDisplayId == displayId) {
            Log.i(TAG, "Dismissing presentation on display $displayId")
            try {
                activePresentation?.dismiss()
            } catch (ex: Exception) {
                Log.w(TAG, "Error dismissing presentation", ex)
            }
            activePresentation = null
            activeDisplayId = null
        }
    }

    // --- DisplayManager.DisplayListener Callbacks ---

    override fun onDisplayAdded(displayId: Int) {
        Log.i(TAG, "onDisplayAdded: displayId=$displayId")
        if (displayId != Display.DEFAULT_DISPLAY && activePresentation == null) {
            displayManager?.getDisplay(displayId)?.let { display ->
                showPresentation(display)
            }
        }
    }

    override fun onDisplayRemoved(displayId: Int) {
        Log.i(TAG, "onDisplayRemoved: displayId=$displayId")
        dismissPresentation(displayId)
    }

    override fun onDisplayChanged(displayId: Int) {
        Log.i(TAG, "onDisplayChanged: displayId=$displayId")
        if (displayId != Display.DEFAULT_DISPLAY && activePresentation == null) {
            displayManager?.getDisplay(displayId)?.let { display ->
                showPresentation(display)
            }
        }
    }

    override fun onDestroy() {
        displayManager?.unregisterDisplayListener(this)
        try {
            activePresentation?.dismiss()
        } catch (_: Exception) {}
        activePresentation = null
        activeDisplayId = null
        super.onDestroy()
    }

    companion object {
        private const val TAG = "MewMainActivity"
    }
}
