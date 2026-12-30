package com.alexandrule.selectiontranslator;

import android.webkit.ServiceWorkerClient;
import android.webkit.ServiceWorkerController;
import android.webkit.ServiceWorkerWebSettings;
import org.robolectric.annotation.Implementation;
import org.robolectric.annotation.Implements;

/** Robolectric has none of its own. */
@Implements(ServiceWorkerController.class)
public final class ShadowServiceWorkers {
    static final Settings SETTINGS = new Settings();

    @Implementation
    protected static ServiceWorkerController getInstance() {
        return new ServiceWorkerController() {
            @Override
            public ServiceWorkerWebSettings getServiceWorkerWebSettings() {
                return SETTINGS;
            }

            @Override
            public void setServiceWorkerClient(ServiceWorkerClient client) {}
        };
    }

    static final class Settings extends ServiceWorkerWebSettings {
        private boolean contentAccess = true;
        private boolean fileAccess = true;

        @Override
        public void setCacheMode(int mode) {}

        @Override
        public int getCacheMode() {
            return 0;
        }

        @Override
        public void setAllowContentAccess(boolean allow) {
            contentAccess = allow;
        }

        @Override
        public boolean getAllowContentAccess() {
            return contentAccess;
        }

        @Override
        public void setAllowFileAccess(boolean allow) {
            fileAccess = allow;
        }

        @Override
        public boolean getAllowFileAccess() {
            return fileAccess;
        }

        @Override
        public void setBlockNetworkLoads(boolean flag) {}

        @Override
        public boolean getBlockNetworkLoads() {
            return false;
        }
    }
}
