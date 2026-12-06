package com.donelog.app

import android.Manifest
import android.app.AlarmManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val channelName = "com.donelog.app/reminders"
    private val permissionRequest = 4311
    private val askedKey = "notification_permission_asked"
    private var pendingPermission: MethodChannel.Result? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, channelName)
            .setMethodCallHandler { call, result ->
                when (call.method) {
                    "status" -> result.success(status())
                    "requestPermission" -> requestNotificationPermission(result)
                    "openExactAlarmSettings" -> {
                        openExactAlarmSettings()
                        result.success(true)
                    }
                    "openNotificationSettings" -> {
                        openNotificationSettings()
                        result.success(true)
                    }
                    "schedule" -> {
                        val items = call.argument<List<Map<String, Any?>>>("items") ?: emptyList()
                        ReminderScheduler.schedule(this, items)
                        result.success(ReminderScheduler.count(this))
                    }
                    "cancelAll" -> {
                        ReminderScheduler.cancelAll(this)
                        result.success(true)
                    }
                    "testNotification" -> {
                        ReminderScheduler.notifyNow(
                            this,
                            4242,
                            "DoneLog · reminder",
                            "This is how a task reminder arrives on this phone.",
                        )
                        result.success(true)
                    }
                    else -> result.notImplemented()
                }
            }
    }

    override fun onDestroy() {
        pendingPermission = null
        super.onDestroy()
    }

    private fun status(): Map<String, Any?> {
        val alarmManager = getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val exact = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            alarmManager.canScheduleExactAlarms()
        } else {
            true
        }
        return mapOf(
            "permission" to notificationPermission(),
            "exact" to exact,
            "scheduled" to ReminderScheduler.count(this),
            "nextAt" to ReminderScheduler.nextAt(this),
        )
    }

    private fun notificationPermission(): String {
        if (Build.VERSION.SDK_INT < 33) return "granted"
        val granted = checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        if (granted) return "granted"
        val asked = getSharedPreferences("donelog_reminders", Context.MODE_PRIVATE)
            .getBoolean(askedKey, false)
        return if (asked) "denied" else "prompt"
    }

    private fun requestNotificationPermission(result: MethodChannel.Result) {
        if (Build.VERSION.SDK_INT < 33 ||
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED
        ) {
            result.success(true)
            return
        }
        if (pendingPermission != null) {
            result.success(false)
            return
        }
        pendingPermission = result
        getSharedPreferences("donelog_reminders", Context.MODE_PRIVATE)
            .edit()
            .putBoolean(askedKey, true)
            .apply()
        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), permissionRequest)
    }

    override fun onRequestPermissionsResult(
        requestCode: Int,
        permissions: Array<out String>,
        grantResults: IntArray,
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != permissionRequest) return
        val granted = grantResults.isNotEmpty() && grantResults[0] == PackageManager.PERMISSION_GRANTED
        pendingPermission?.success(granted)
        pendingPermission = null
    }

    private fun openExactAlarmSettings() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return
        try {
            startActivity(
                Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM).apply {
                    data = Uri.parse("package:$packageName")
                }
            )
        } catch (_: Exception) {
            openAppSettings()
        }
    }

    private fun openNotificationSettings() {
        try {
            startActivity(
                Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).apply {
                    putExtra(Settings.EXTRA_APP_PACKAGE, packageName)
                }
            )
        } catch (_: Exception) {
            openAppSettings()
        }
    }

    private fun openAppSettings() {
        try {
            startActivity(
                Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
                    data = Uri.parse("package:$packageName")
                }
            )
        } catch (_: Exception) {
        }
    }
}
