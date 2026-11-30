package com.donelog.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.capacitorjs.plugins.localnotifications.LocalNotification;
import com.capacitorjs.plugins.localnotifications.LocalNotificationManager;
import com.capacitorjs.plugins.localnotifications.LocalNotificationsPlugin;
import com.capacitorjs.plugins.localnotifications.NotificationStorage;
import com.capacitorjs.plugins.localnotifications.TimedNotificationPublisher;
import com.getcapacitor.CapConfig;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.lang.reflect.Field;
import java.lang.reflect.Proxy;
import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONArray;
import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class ReminderDeliveryReceiptTest {
    private static final int TEST_NOTIFICATION_ID = 12042;
    private static final String TEST_CHANNEL_ID = "com.donelog.app.reminder_receipt_test";
    private static final String RECEIPT_STORE = "NOTIFICATION_DELIVERY_RECEIPTS";
    private static final String NOTIFICATION_STORE = "NOTIFICATION_STORE";

    private Context context;
    private Context receiptContext;
    private Context storageContext;
    private NotificationManager notificationManager;
    private NotificationStorage storage;
    private final Set<Integer> publishedIds = new HashSet<>();

    @Before
    public void setUp() throws Exception {
        context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        receiptContext = InstrumentationRegistry.getInstrumentation().getContext();
        storageContext = new ContextWrapper(context) {
            @Override
            public SharedPreferences getSharedPreferences(String name, int mode) {
                return receiptContext.getSharedPreferences(name, mode);
            }
        };
        notificationManager = context.getSystemService(NotificationManager.class);
        storage = new NotificationStorage(storageContext);
        clearReceipts();
        notificationManager.cancel(TEST_NOTIFICATION_ID);
    }

    @After
    public void tearDown() throws Exception {
        notificationManager.cancel(TEST_NOTIFICATION_ID);
        for (int id : publishedIds) notificationManager.cancel(id);
        storageContext.getSharedPreferences(NOTIFICATION_STORE, Context.MODE_PRIVATE).edit().remove(String.valueOf(TEST_NOTIFICATION_ID)).commit();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            notificationManager.deleteNotificationChannel(TEST_CHANNEL_ID);
        }
        clearReceipts();
    }

    @Test
    public void retainsDeliveryEvidenceAfterTheNotificationRecordIsDismissed() throws Exception {
        JSObject notification = notification(42, "registration-1");

        storage.recordDelivery(notification);
        storage.deleteNotification("42");

        JSArray receipts = storage.getDeliveryReceipts();
        assertEquals(1, receipts.length());
        assertEquals(42, receipts.getJSONObject(0).getInt("id"));
        assertEquals("registration-1", receipts.getJSONObject(0).getString("registrationId"));
    }

    @Test
    public void deduplicatesRepeatedDeliveryOfTheSameRegistration() throws Exception {
        JSObject notification = notification(42, "registration-1");

        storage.recordDelivery(notification);
        storage.recordDelivery(notification);

        assertEquals(1, storage.getDeliveryReceipts().length());
    }

    @Test
    public void replacesOldEvidenceWhenTheNotificationIdIsScheduledAgain() throws Exception {
        storage.recordDelivery(notification(42, "registration-1"));

        storage.recordDelivery(notification(42, "registration-2"));

        JSArray receipts = storage.getDeliveryReceipts();
        assertEquals(1, receipts.length());
        assertEquals("registration-2", receipts.getJSONObject(0).getString("registrationId"));
    }

    @Test
    public void boundsTheJournalByEvictingTheOldestDelivery() throws Exception {
        for (int id = 1; id <= 257; id++) {
            storage.recordDelivery(notification(id, "registration-" + id));
        }

        JSArray receipts = storage.getDeliveryReceipts();
        assertEquals(256, receipts.length());
        assertEquals(2, receipts.getJSONObject(0).getInt("id"));
        assertEquals(257, receipts.getJSONObject(receipts.length() - 1).getInt("id"));
    }

    @Test
    public void clearsOnlyTheAcknowledgedReceipts() throws Exception {
        storage.recordDelivery(notification(42, "registration-1"));
        storage.recordDelivery(notification(43, "registration-2"));
        String firstReceiptId = storage.getDeliveryReceipts().getJSONObject(0).getString("receiptId");

        storage.clearDeliveryReceipts(java.util.Collections.singletonList(firstReceiptId));

        JSArray remaining = storage.getDeliveryReceipts();
        assertEquals(1, remaining.length());
        assertEquals(43, remaining.getJSONObject(0).getInt("id"));
    }

    @Test
    public void rejectsDeliveryTimestampsWithTrailingJunk() throws Exception {
        JSObject extra = new JSObject()
            .put("taskId", 42)
            .put("scope", "https://mock.example|id:1")
            .put("remindAt", "2026-11-23T10:00:00.000Zjunk")
            .put("registrationId", "registration-1");

        storage.recordDelivery(new JSObject().put("id", 42).put("extra", extra));

        assertEquals(0, storage.getDeliveryReceipts().length());
    }

    @Test
    public void reportsWhenDeliveryEvidenceCannotBeCommitted() throws Exception {
        NotificationStorage failingStorage = new NotificationStorage(failingReceiptContext("[]"));

        Boolean result = failingStorage.recordDelivery(notification(TEST_NOTIFICATION_ID, "registration-1"));

        assertEquals(Boolean.FALSE, result);
    }

    @Test
    public void reportsWhenAcknowledgedReceiptsCannotBeCommitted() throws Exception {
        storage.recordDelivery(notification(TEST_NOTIFICATION_ID, "registration-1"));
        String raw = storageContext.getSharedPreferences(RECEIPT_STORE, Context.MODE_PRIVATE).getString("receipts", "[]");
        NotificationStorage failingStorage = new NotificationStorage(failingReceiptContext(raw));

        boolean result = failingStorage.clearDeliveryReceipts(
            Collections.singletonList(TEST_NOTIFICATION_ID + ":registration-1")
        );

        assertFalse(result);
    }

    @Test
    public void timedReminderIsNotPostedWhenDeliveryEvidenceCannotBeCommitted() throws Exception {
        assertTrue(notificationManager.areNotificationsEnabled());
        createTestChannel();
        JSObject source = notification(TEST_NOTIFICATION_ID, "registration-1");
        storageContext.getSharedPreferences(NOTIFICATION_STORE, Context.MODE_PRIVATE).edit()
            .putString(String.valueOf(TEST_NOTIFICATION_ID), source.toString()).commit();
        Notification notification = new Notification.Builder(context, TEST_CHANNEL_ID)
            .setSmallIcon(android.R.drawable.ic_dialog_info)
            .build();
        Intent intent = new Intent()
            .putExtra(TimedNotificationPublisher.NOTIFICATION_KEY, notification)
            .putExtra(LocalNotificationManager.NOTIFICATION_INTENT_KEY, TEST_NOTIFICATION_ID);

        new TimedNotificationPublisher().onReceive(storageContext, intent);

        assertFalse(isNotificationActive(TEST_NOTIFICATION_ID));
    }

    @Test
    public void immediateReminderIsNotPostedWhenDeliveryEvidenceCannotBeCommitted() throws Exception {
        assertTrue(notificationManager.areNotificationsEnabled());
        createTestChannel();
        Context failingContext = failingReceiptContext("[]");
        LocalNotificationManager manager = new LocalNotificationManager(
            new NotificationStorage(failingContext),
            null,
            failingContext,
            new CapConfig.Builder(failingContext).create()
        );
        LocalNotification localNotification = LocalNotification.Companion.buildNotificationFromJSObject(
            notification(TEST_NOTIFICATION_ID, "registration-1")
                .put("title", "Reminder")
                .put("body", "Reminder body")
                .put("channelId", TEST_CHANNEL_ID)
        );
        RecordingPluginCall call = new RecordingPluginCall(new JSObject());
        JSONArray ids = manager.schedule(call, Collections.singletonList(localNotification));

        assertNull(ids);
        assertFalse(call.resolved);
        assertEquals("OS-PLUG-LNOT-0020", call.rejectionCode);
        assertFalse(isNotificationActive(TEST_NOTIFICATION_ID));
    }

    @Test
    public void invalidColorKeepsItsSpecificSchedulingRejection() throws Exception {
        assertTrue(notificationManager.areNotificationsEnabled());
        LocalNotificationManager manager = new LocalNotificationManager(
            storage,
            null,
            storageContext,
            new CapConfig.Builder(storageContext).create()
        );
        LocalNotification localNotification = LocalNotification.Companion.buildNotificationFromJSObject(
            new JSObject()
                .put("id", TEST_NOTIFICATION_ID)
                .put("title", "Invalid color")
                .put("iconColor", "not-a-color")
                .put("channelId", TEST_CHANNEL_ID)
        );
        RecordingPluginCall call = new RecordingPluginCall(new JSObject());

        JSONArray ids = manager.schedule(call, Collections.singletonList(localNotification));

        assertNull(ids);
        assertFalse(call.resolved);
        assertEquals("OS-PLUG-LNOT-0006", call.rejectionCode);
    }

    @Test
    public void legacyImmediateNotificationStillPublishesWithoutReceiptMetadata() throws Exception {
        assertTrue(notificationManager.areNotificationsEnabled());
        createTestChannel();
        Context failingContext = failingReceiptContext("[]");
        LocalNotificationManager manager = new LocalNotificationManager(
            new NotificationStorage(failingContext),
            null,
            failingContext,
            new CapConfig.Builder(failingContext).create()
        );
        LocalNotification localNotification = LocalNotification.Companion.buildNotificationFromJSObject(
            new JSObject()
                .put("id", TEST_NOTIFICATION_ID)
                .put("title", "Legacy notification")
                .put("body", "Legacy body")
                .put("channelId", TEST_CHANNEL_ID)
        );
        publishedIds.add(TEST_NOTIFICATION_ID);

        JSONArray ids = manager.schedule(null, Collections.singletonList(localNotification));

        assertNotNull(ids);
        assertTrue(isNotificationActive(TEST_NOTIFICATION_ID));
    }

    @Test
    public void pendingQueryExcludesRestoredStorageWithoutAnOsAlarm() throws Exception {
        long triggerAt = System.currentTimeMillis() + 60 * 60 * 1000;
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        JSObject source = notification(TEST_NOTIFICATION_ID, "registration-1")
            .put("title", "Restored reminder")
            .put("schedule", new JSObject().put("at", format.format(new java.util.Date(triggerAt))));
        storage.appendNotifications(Collections.singletonList(
            LocalNotification.Companion.buildNotificationFromJSObject(source)
        ));
        LocalNotificationManager manager = new LocalNotificationManager(
            storage,
            null,
            context,
            new CapConfig.Builder(context).create()
        );
        LocalNotificationsPlugin plugin = new LocalNotificationsPlugin();
        setPluginField(plugin, "notificationStorage", storage);
        setPluginField(plugin, "manager", manager);

        RecordingPluginCall missingAlarmCall = new RecordingPluginCall(new JSObject());
        plugin.getPending(missingAlarmCall);

        assertTrue(missingAlarmCall.resolved);
        assertEquals(0, missingAlarmCall.result.getJSONArray("notifications").length());

        AlarmManager alarmManager = context.getSystemService(AlarmManager.class);
        Intent intent = new Intent(context, TimedNotificationPublisher.class);
        int flags = PendingIntent.FLAG_CANCEL_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
        PendingIntent pendingIntent = PendingIntent.getBroadcast(context, TEST_NOTIFICATION_ID, intent, flags);
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pendingIntent);
        try {
            RecordingPluginCall presentAlarmCall = new RecordingPluginCall(new JSObject());
            plugin.getPending(presentAlarmCall);

            assertTrue(presentAlarmCall.resolved);
            assertEquals(1, presentAlarmCall.result.getJSONArray("notifications").length());
        } finally {
            alarmManager.cancel(pendingIntent);
            pendingIntent.cancel();
        }
    }

    @Test
    public void clearBridgeRejectsWhenReceiptDeletionCannotBeCommitted() throws Exception {
        LocalNotificationsPlugin plugin = new LocalNotificationsPlugin();
        Field storageField = LocalNotificationsPlugin.class.getDeclaredField("notificationStorage");
        storageField.setAccessible(true);
        storageField.set(plugin, new NotificationStorage(failingReceiptContext("[]")));
        RecordingPluginCall call = new RecordingPluginCall(new JSObject()
            .put("receiptIds", new JSArray().put(TEST_NOTIFICATION_ID + ":registration-1")));

        plugin.clearDeliveryReceipts(call);

        assertFalse(call.resolved);
        assertEquals("OS-PLUG-LNOT-0020", call.rejectionCode);
    }

    private Context failingReceiptContext(String storedReceipts) {
        SharedPreferences.Editor editor = (SharedPreferences.Editor) Proxy.newProxyInstance(
            SharedPreferences.Editor.class.getClassLoader(),
            new Class<?>[] { SharedPreferences.Editor.class },
            (proxy, method, args) -> {
                if (method.getName().equals("putString")) return proxy;
                if (method.getName().equals("commit")) return false;
                throw new UnsupportedOperationException(method.getName());
            }
        );
        SharedPreferences failingStorage = (SharedPreferences) Proxy.newProxyInstance(
            SharedPreferences.class.getClassLoader(),
            new Class<?>[] { SharedPreferences.class },
            (proxy, method, args) -> {
                if (method.getName().equals("getString")) return storedReceipts;
                if (method.getName().equals("edit")) return editor;
                throw new UnsupportedOperationException(method.getName());
            }
        );
        return new ContextWrapper(storageContext) {
            @Override
            public SharedPreferences getSharedPreferences(String name, int mode) {
                if (RECEIPT_STORE.equals(name)) return failingStorage;
                return super.getSharedPreferences(name, mode);
            }
        };
    }

    private void setPluginField(LocalNotificationsPlugin plugin, String name, Object value) throws Exception {
        Field field = LocalNotificationsPlugin.class.getDeclaredField(name);
        field.setAccessible(true);
        field.set(plugin, value);
    }

    private void createTestChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager service = context.getSystemService(NotificationManager.class);
        NotificationChannel channel = new NotificationChannel(
            TEST_CHANNEL_ID,
            "DoneLog reminder receipt tests",
            NotificationManager.IMPORTANCE_HIGH
        );
        channel.setSound(null, null);
        channel.enableVibration(false);
        channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        service.createNotificationChannel(channel);
    }

    private boolean isNotificationActive(int id) {
        long deadline = System.currentTimeMillis() + 2_000;
        while (System.currentTimeMillis() < deadline) {
            for (android.service.notification.StatusBarNotification active : notificationManager.getActiveNotifications()) {
                if (active.getId() == id) return true;
            }
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                break;
            }
        }
        return false;
    }

    private static final class RecordingPluginCall extends PluginCall {
        private boolean resolved;
        private JSObject result;
        private String rejectionCode;

        private RecordingPluginCall(JSObject data) {
            super(null, "LocalNotifications", "test", "clearDeliveryReceipts", data);
        }

        @Override
        public void resolve(JSObject data) {
            resolved = true;
            result = data;
        }

        @Override
        public void resolve() {
            resolved = true;
        }

        @Override
        public void reject(String message, String code) {
            rejectionCode = code;
        }
    }

    private void clearReceipts() throws Exception {
        JSArray receipts = storage.getDeliveryReceipts();
        java.util.ArrayList<String> receiptIds = new java.util.ArrayList<>();
        for (int i = 0; i < receipts.length(); i++) {
            receiptIds.add(receipts.getJSONObject(i).getString("receiptId"));
        }
        if (!receiptIds.isEmpty()) storage.clearDeliveryReceipts(receiptIds);
    }

    private JSObject notification(int id, String registrationId) {
        JSObject extra = new JSObject()
            .put("taskId", id)
            .put("scope", "https://mock.example|id:1")
            .put("remindAt", "2026-11-23T10:00:00.000Z")
            .put("registrationId", registrationId);
        return new JSObject().put("id", id).put("extra", extra);
    }
}
