package com.donelog.app

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** Posts the notification for an alarm the scheduler set. */
class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val id = intent.getIntExtra("id", 1)
        val title = intent.getStringExtra("title") ?: "DoneLog"
        val body = intent.getStringExtra("body") ?: ""
        ReminderScheduler.notifyNow(context, id, title, body)
    }
}

/** Alarms are cleared by a reboot; put the stored ones back. */
class ReminderBootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == Intent.ACTION_BOOT_COMPLETED ||
            intent.action == Intent.ACTION_MY_PACKAGE_REPLACED
        ) {
            ReminderScheduler.rescheduleAfterBoot(context)
        }
    }
}
