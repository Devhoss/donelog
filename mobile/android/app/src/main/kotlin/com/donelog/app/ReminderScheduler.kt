package com.donelog.app

import android.app.AlarmManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import org.json.JSONArray
import org.json.JSONObject

/**
 * Schedules the phone's own alarms for task reminders and posts the
 * notification when one fires. Alarms are stored as JSON so a reboot can put
 * them back without waiting for the app or the server.
 */
object ReminderScheduler {
    private const val PREFS = "donelog_reminders"
    private const val KEY = "items"
    private const val CHANNEL_ID = "donelog_reminders"

    fun schedule(context: Context, items: List<Map<String, Any?>>) {
        cancelAll(context)
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val stored = JSONArray()
        val now = System.currentTimeMillis()
        for (item in items) {
            val id = (item["id"] as? Number)?.toInt() ?: continue
            val at = (item["at"] as? Number)?.toLong() ?: continue
            if (at <= now) continue
            val title = item["title"] as? String ?: "DoneLog"
            val body = item["body"] as? String ?: ""
            setAlarm(context, alarmManager, id, at, title, body)
            stored.put(
                JSONObject()
                    .put("id", id)
                    .put("title", title)
                    .put("body", body)
                    .put("at", at)
            )
        }
        prefs(context).edit().putString(KEY, stored.toString()).apply()
    }

    private fun setAlarm(
        context: Context,
        alarmManager: AlarmManager,
        id: Int,
        at: Long,
        title: String,
        body: String,
    ) {
        val intent = Intent(context, ReminderReceiver::class.java).apply {
            putExtra("id", id)
            putExtra("title", title)
            putExtra("body", body)
        }
        val pending = PendingIntent.getBroadcast(
            context,
            id,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        try {
            when {
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !alarmManager.canScheduleExactAlarms() ->
                    alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ->
                    alarmManager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
                else ->
                    alarmManager.setExact(AlarmManager.RTC_WAKEUP, at, pending)
            }
        } catch (_: SecurityException) {
            alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending)
        }
    }

    fun cancelAll(context: Context) {
        val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        for (item in stored(context)) {
            val id = item.optInt("id", 0)
            if (id == 0) continue
            val intent = Intent(context, ReminderReceiver::class.java)
            val pending = PendingIntent.getBroadcast(
                context,
                id,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            alarmManager.cancel(pending)
            pending.cancel()
        }
        prefs(context).edit().remove(KEY).apply()
    }

    fun count(context: Context): Int {
        val now = System.currentTimeMillis()
        return stored(context).count { it.optLong("at", 0) > now }
    }

    fun nextAt(context: Context): Long? {
        val now = System.currentTimeMillis()
        return stored(context)
            .map { it.optLong("at", 0) }
            .filter { it > now }
            .minOrNull()
    }

    /** Put every stored alarm back after a reboot. */
    fun rescheduleAfterBoot(context: Context) {
        val items = stored(context).map {
            mapOf<String, Any?>(
                "id" to it.optInt("id", 0),
                "title" to it.optString("title", "DoneLog"),
                "body" to it.optString("body", ""),
                "at" to it.optLong("at", 0),
            )
        }
        if (items.isEmpty()) return
        schedule(context, items)
    }

    fun notifyNow(context: Context, id: Int, title: String, body: String) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Reminders",
                NotificationManager.IMPORTANCE_HIGH,
            )
            channel.description = "DoneLog task reminders"
            manager.createNotificationChannel(channel)
        }
        if (Build.VERSION.SDK_INT >= 33 &&
            context.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) !=
            PackageManager.PERMISSION_GRANTED
        ) {
            return
        }
        val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
        val contentIntent = if (launch != null) {
            PendingIntent.getActivity(
                context,
                id,
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
        } else {
            null
        }
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(context, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(context)
        }
        builder
            .setSmallIcon(android.R.drawable.ic_popup_reminder)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(Notification.BigTextStyle().bigText(body))
            .setAutoCancel(true)
        if (contentIntent != null) builder.setContentIntent(contentIntent)
        manager.notify(id, builder.build())
    }

    private fun stored(context: Context): List<JSONObject> {
        val raw = prefs(context).getString(KEY, null) ?: return emptyList()
        return try {
            val array = JSONArray(raw)
            buildList {
                for (i in 0 until array.length()) {
                    array.optJSONObject(i)?.let { add(it) }
                }
            }
        } catch (_: Exception) {
            emptyList()
        }
    }

    private fun prefs(context: Context) =
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
}
