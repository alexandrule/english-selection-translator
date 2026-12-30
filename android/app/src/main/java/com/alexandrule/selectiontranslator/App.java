package com.alexandrule.selectiontranslator;

import android.app.Activity;
import android.app.Application;
import android.content.ComponentCallbacks2;
import android.content.Context;
import android.os.Bundle;

/** Tells the background page when somebody uses the app. */
public final class App extends Application {
    private Background background;
    private int visibleActivities;

    static Background background(Context context) {
        return ((App) context.getApplicationContext()).background;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        background = new Background(this);
        registerActivityLifecycleCallbacks(new ActivityLifecycleCallbacks() {
            @Override
            public void onActivityStarted(Activity activity) {
                visibleActivities++;
                background.keep();
            }

            @Override
            public void onActivityStopped(Activity activity) {
                visibleActivities--;
                if (visibleActivities == 0) {
                    background.stopLater();
                }
            }

            @Override
            public void onActivityCreated(Activity activity, Bundle state) {}

            @Override
            public void onActivityResumed(Activity activity) {}

            @Override
            public void onActivityPaused(Activity activity) {}

            @Override
            public void onActivitySaveInstanceState(Activity activity, Bundle state) {}

            @Override
            public void onActivityDestroyed(Activity activity) {}
        });
    }

    @Override
    public void onTrimMemory(int level) {
        super.onTrimMemory(level);
        if (visibleActivities == 0 && level >= ComponentCallbacks2.TRIM_MEMORY_BACKGROUND) {
            background.stopNow();
        }
    }
}
