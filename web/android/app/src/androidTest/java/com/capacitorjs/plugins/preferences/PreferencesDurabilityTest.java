package com.capacitorjs.plugins.preferences;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.ContextWrapper;
import android.content.SharedPreferences;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.lang.reflect.Field;
import java.lang.reflect.Proxy;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public class PreferencesDurabilityTest {
    @Test
    public void synchronousSetPersistsTheValueBeforeReturning() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Preferences preferences = new Preferences(context, PreferencesConfiguration.DEFAULTS);
        String key = "donelog.durability.test";

        assertTrue(preferences.setSync(key, "persisted"));
        assertEquals("persisted", new Preferences(context, PreferencesConfiguration.DEFAULTS).get(key));

        preferences.remove(key);
    }

    @Test
    public void synchronousSetReportsAFailedDiskCommit() {
        Preferences preferences = new Preferences(failingContext(), PreferencesConfiguration.DEFAULTS);

        assertFalse(preferences.setSync("donelog.durability.test", "not-persisted"));
    }

    @Test
    public void synchronousRemovePersistsTheDeletionBeforeReturning() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Preferences preferences = new Preferences(context, PreferencesConfiguration.DEFAULTS);
        String key = "donelog.durability.remove.test";

        assertTrue(preferences.setSync(key, "saved-token"));
        assertTrue(preferences.removeSync(key));
        assertNull(new Preferences(context, PreferencesConfiguration.DEFAULTS).get(key));

        preferences.remove(key);
    }

    @Test
    public void synchronousRemoveReportsAFailedDiskCommit() {
        Preferences preferences = new Preferences(failingContext(), PreferencesConfiguration.DEFAULTS);

        assertFalse(preferences.removeSync("donelog.durability.remove.test"));
    }

    @Test
    public void pluginMethodRemovesTheKeyBeforeResolving() throws ReflectiveOperationException {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        Preferences preferences = new Preferences(context, PreferencesConfiguration.DEFAULTS);
        String key = "donelog.durability.plugin.test";
        assertTrue(preferences.setSync(key, "saved-token"));
        PreferencesPlugin plugin = pluginWith(preferences);
        boolean[] resolved = { false };
        String[] rejection = { null };

        plugin.removeSync(pluginCall(key, resolved, rejection));

        assertTrue(resolved[0]);
        assertNull(rejection[0]);
        assertNull(preferences.get(key));
    }

    @Test
    public void pluginMethodRejectsAFailedRemoval() throws ReflectiveOperationException {
        PreferencesPlugin plugin = pluginWith(new Preferences(failingContext(), PreferencesConfiguration.DEFAULTS));
        boolean[] resolved = { false };
        String[] rejection = { null };

        plugin.removeSync(pluginCall("donelog.durability.remove.test", resolved, rejection));

        assertFalse(resolved[0]);
        assertEquals("Unable to remove preferences", rejection[0]);
    }

    @Test
    public void pluginMethodRejectsAMissingKey() {
        PreferencesPlugin plugin = new PreferencesPlugin();
        boolean[] resolved = { false };
        String[] rejection = { null };

        plugin.removeSync(pluginCall(null, resolved, rejection));

        assertFalse(resolved[0]);
        assertEquals("Must provide key", rejection[0]);
    }

    private static PreferencesPlugin pluginWith(Preferences preferences) throws ReflectiveOperationException {
        PreferencesPlugin plugin = new PreferencesPlugin();
        Field field = PreferencesPlugin.class.getDeclaredField("preferences");
        field.setAccessible(true);
        field.set(plugin, preferences);
        return plugin;
    }

    private static PluginCall pluginCall(String key, boolean[] resolved, String[] rejection) {
        JSObject data = new JSObject();
        if (key != null) data.put("key", key);
        return new PluginCall(null, "Preferences", "durability-test", "removeSync", data) {
            @Override
            public void resolve() {
                resolved[0] = true;
            }

            @Override
            public void reject(String message) {
                rejection[0] = message;
            }
        };
    }

    private static Context failingContext() {
        SharedPreferences.Editor editor = (SharedPreferences.Editor) Proxy.newProxyInstance(
            SharedPreferences.Editor.class.getClassLoader(),
            new Class<?>[] { SharedPreferences.Editor.class },
            (proxy, method, args) -> {
                if (method.getName().equals("putString")) return proxy;
                if (method.getName().equals("remove")) return proxy;
                if (method.getName().equals("commit")) return false;
                throw new UnsupportedOperationException(method.getName());
            }
        );
        SharedPreferences failingStorage = (SharedPreferences) Proxy.newProxyInstance(
            SharedPreferences.class.getClassLoader(),
            new Class<?>[] { SharedPreferences.class },
            (proxy, method, args) -> {
                if (method.getName().equals("edit")) return editor;
                throw new UnsupportedOperationException(method.getName());
            }
        );
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        return new ContextWrapper(context) {
            @Override
            public SharedPreferences getSharedPreferences(String name, int mode) {
                return failingStorage;
            }
        };
    }
}
