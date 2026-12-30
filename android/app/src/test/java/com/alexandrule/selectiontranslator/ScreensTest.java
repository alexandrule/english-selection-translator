package com.alexandrule.selectiontranslator;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNotSame;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.robolectric.Shadows.shadowOf;

import android.app.Activity;
import android.content.ComponentCallbacks2;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Looper;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebSettings;
import android.webkit.WebView;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.Robolectric;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.RuntimeEnvironment;
import org.robolectric.android.controller.ActivityController;
import org.robolectric.annotation.Config;
import org.robolectric.shadows.ShadowWebView;

/** Runs on Android's own code of these versions, but with a WebView that shows nothing. */
@RunWith(RobolectricTestRunner.class)
@Config(sdk = {26, 34, 36}, shadows = ShadowServiceWorkers.class)
public final class ScreensTest {
    private final App app = (App) RuntimeEnvironment.getApplication();
    private final PackageManager packages = app.getPackageManager();

    // What other apps can start.

    @Test
    public void isInTheTextMenuAndAmongSharingApps() {
        List<ResolveInfo> menu = packages.queryIntentActivities(
            new Intent(Intent.ACTION_PROCESS_TEXT).setType("text/plain"), 0);
        assertEquals(1, menu.size());
        assertEquals(SheetActivity.class.getName(), menu.get(0).activityInfo.name);
        assertEquals("Translate offline", menu.get(0).loadLabel(packages).toString());

        List<ResolveInfo> sharing = packages.queryIntentActivities(
            new Intent(Intent.ACTION_SEND).setType("text/plain"), 0);
        assertEquals(1, sharing.size());
        assertEquals(ShareActivity.class.getName(), sharing.get(0).activityInfo.name);
        assertEquals(0, packages.queryIntentActivities(
            new Intent(Intent.ACTION_SEND).setType("image/png"), 0).size());
    }

    @Test
    public void asksForTheInternetOnlyAndKeepsTheReaderToItself() throws Exception {
        PackageInfo info = packages.getPackageInfo(app.getPackageName(),
            PackageManager.GET_PERMISSIONS | PackageManager.GET_ACTIVITIES
                | PackageManager.GET_SERVICES | PackageManager.GET_PROVIDERS | PackageManager.GET_RECEIVERS);
        assertArrayEquals(new String[] {android.Manifest.permission.INTERNET}, info.requestedPermissions);
        for (ActivityInfo activity : info.activities) {
            assertEquals(activity.name, !activity.name.equals(ReaderActivity.class.getName()), activity.exported);
        }
        assertEquals(4, info.activities.length);
        assertNull(info.services);
        assertNull(info.providers);
        assertNull(info.receivers);
    }

    // Shared text.

    @Test
    public void sharedAddressOpensTheReader() {
        Intent next = share("A headline https://example.com/a");
        assertEquals(ReaderActivity.class.getName(), next.getComponent().getClassName());
        assertEquals("https://example.com/a", next.getStringExtra("address"));
    }

    @Test
    public void sharedTextIsTranslated() {
        Intent next = share("Prices are likely to rise.");
        assertEquals(SheetActivity.class.getName(), next.getComponent().getClassName());
        assertEquals("Prices are likely to rise.", next.getStringExtra(Intent.EXTRA_PROCESS_TEXT));
        assertNull(share("  "));
        assertNull(share(null));
    }

    private Intent share(String text) {
        ShareActivity activity = Robolectric.buildActivity(ShareActivity.class,
            new Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_TEXT, text)).create().get();
        assertTrue(activity.isFinishing());
        return shadowOf(activity).getNextStartedActivity();
    }

    // The sheet.

    @Test
    public void sheetHandsTheTextToItsPageAsItIs() {
        String text = "</script>\"); alert(1) \u2028";
        SheetActivity sheet = openSheet(new Intent().putExtra(Intent.EXTRA_PROCESS_TEXT, text)).get();
        ShadowWebView view = shadowOf(findWebView(sheet));
        assertEquals(SheetActivity.PAGE, view.getLastLoadedUrl());
        assertEquals(text.trim(), call(view, "getText"));
        assertFalse(sheet.isFinishing());
        call(view, "close");
        assertTrue(sheet.isFinishing());
    }

    @Test
    public void sheetLimitsTheTextAndSurvivesOddIntents() {
        SheetActivity sheet = openSheet(new Intent().putExtra(Intent.EXTRA_PROCESS_TEXT, "a".repeat(50_000))).get();
        assertEquals(SheetActivity.MAX_TEXT_LENGTH, ((String) call(shadowOf(findWebView(sheet)), "getText")).length());
        assertTrue(openSheet(new Intent()).get().isFinishing());
        assertTrue(openSheet(new Intent().putExtra(Intent.EXTRA_PROCESS_TEXT, 7)).get().isFinishing());
        assertTrue(openSheet(new Intent().putExtra(Intent.EXTRA_PROCESS_TEXT, " \n ")).get().isFinishing());
    }

    @Test
    public void tapNextToTheSheetClosesIt() {
        SheetActivity sheet = openSheet(new Intent().putExtra(Intent.EXTRA_PROCESS_TEXT, "bank"))
            .start().resume().visible().get();
        TouchArea area = (TouchArea) findWebView(sheet).getParent();
        area.setPlaces("[[0,300,320,470]]");
        area.layout(0, 0, 320, 470);
        tap(area, 10, 400);
        assertFalse(sheet.isFinishing());
        tap(area, 10, 100);
        shadowOf(Looper.getMainLooper()).idle();
        assertTrue(sheet.isFinishing());
    }

    private ActivityController<SheetActivity> openSheet(Intent intent) {
        return Robolectric.buildActivity(SheetActivity.class, intent.setAction(Intent.ACTION_PROCESS_TEXT)).create();
    }

    // The reader.

    @Test
    public void pageHasNoWayToTheApp() {
        ReaderActivity reader = openReader("https://example.com/").get();
        WebView page = findPage(reader);
        WebView overlay = findOverlay(reader);
        assertEquals("https://example.com/", shadowOf(page).getLastLoadedUrl());
        assertEquals(ReaderActivity.OVERLAY, shadowOf(overlay).getLastLoadedUrl());
        assertNull(shadowOf(page).getJavascriptInterface("android"));
        assertNotNull(shadowOf(overlay).getJavascriptInterface("android"));

        for (WebView view : new WebView[] {page, overlay}) {
            WebSettings settings = view.getSettings();
            assertFalse(settings.getAllowFileAccess());
            assertFalse(settings.getAllowContentAccess());
            assertEquals(WebSettings.MIXED_CONTENT_NEVER_ALLOW, settings.getMixedContentMode());
        }
        assertFalse(overlay.isFocusable());
        assertFalse(ShadowServiceWorkers.SETTINGS.getAllowFileAccess());
        assertFalse(ShadowServiceWorkers.SETTINGS.getAllowContentAccess());
    }

    @Test
    public void readerOpensOnlyWebAddresses() {
        for (String address : new String[] {"file:///data/x", "javascript:alert(1)", "example.com", null}) {
            assertTrue(openReader(address).get().isFinishing());
        }
    }

    @Test
    public void pageIsAskedOnlyAfterATouch() {
        ReaderActivity reader = openReader("https://example.com/").get();
        ShadowWebView page = shadowOf(findPage(reader));
        ShadowWebView overlay = shadowOf(findOverlay(reader));
        PageArea area = reader.findViewById(R.id.page);
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofSeconds(5));
        assertNotSame(ReaderActivity.READ, page.getLastEvaluatedJavascript());

        area.dispatchTouchEvent(touch(MotionEvent.ACTION_DOWN, 10, 10));
        assertEquals(ReaderActivity.READ, page.getLastEvaluatedJavascript());
        page.getLastEvaluatedJavascriptCallback().onReceiveValue(JSONObject.quote("{\"kind\":\"none\"}"));
        assertEquals("window.overlay && overlay.update(\"{\\\"kind\\\":\\\"none\\\"}\",\"https:\\/\\/example.com\\/\",true); undefined",
            overlay.getLastEvaluatedJavascript());

        // An answer after the time is over does not count.
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(ReaderActivity.TOUCH_MS));
        Web.call(findOverlay(reader), "mark");
        page.getLastEvaluatedJavascriptCallback().onReceiveValue(JSONObject.quote("late"));
        assertEquals("window.mark && mark(); undefined", overlay.getLastEvaluatedJavascript());

        // Nor does one of the page before.
        area.dispatchTouchEvent(touch(MotionEvent.ACTION_DOWN, 10, 10));
        android.webkit.ValueCallback<String> old = page.getLastEvaluatedJavascriptCallback();
        reader.pageStarted("https://example.org/");
        old.onReceiveValue(JSONObject.quote("old"));
        assertEquals("window.overlay && overlay.pageChanged(); undefined", overlay.getLastEvaluatedJavascript());
    }

    @Test
    public void answersOfThePageStayText() {
        assertEquals("a\"b", ReaderActivity.readString("\"a\\\"b\""));
        for (String answer : new String[] {"null", "{}", "1", "[\"a\"]", "", "\"", "true"}) {
            assertEquals("", ReaderActivity.readString(answer));
        }
    }

    @Test
    public void touchesReachThePageExceptOnThePopup() {
        ReaderActivity reader = openReader("https://example.com/").get();
        ViewGroup content = reader.findViewById(R.id.content);
        // The WebViews of these tests take no touches, so other views stand in for them.
        int[] touches = new int[2];
        View page = new View(app);
        page.setOnTouchListener((view, event) -> ++touches[0] > 0);
        ((ViewGroup) findPage(reader).getParent()).addView(page);
        View popup = new View(app);
        popup.setOnTouchListener((view, event) -> ++touches[1] > 0);
        ((ViewGroup) findOverlay(reader).getParent()).addView(popup);
        content.measure(View.MeasureSpec.makeMeasureSpec(320, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(400, View.MeasureSpec.EXACTLY));
        content.layout(0, 0, 320, 400);

        tap(content, 100, 350);
        assertArrayEquals(new int[] {2, 0}, touches);
        call(shadowOf(findOverlay(reader)), "setTouchArea", "[[0,300,320,400]]", true);
        shadowOf(Looper.getMainLooper()).idle();
        tap(content, 100, 350);
        assertArrayEquals(new int[] {2, 2}, touches);
        tap(content, 100, 200);
        assertArrayEquals(new int[] {4, 2}, touches);
        assertTrue(shadowOf(findOverlay(reader)).getLastEvaluatedJavascript().contains("pageTapped"));

        // Back closes the popup first.
        reader.goBack();
        assertTrue(shadowOf(findOverlay(reader)).getLastEvaluatedJavascript().contains("overlay.close()"));
        assertFalse(reader.isFinishing());
    }

    private ActivityController<ReaderActivity> openReader(String address) {
        return Robolectric.buildActivity(ReaderActivity.class, ReaderActivity.open(app, address)).create();
    }

    private static WebView findPage(Activity reader) {
        return (WebView) ((ViewGroup) reader.findViewById(R.id.page)).getChildAt(0);
    }

    private static WebView findOverlay(Activity reader) {
        return (WebView) ((ViewGroup) ((ViewGroup) reader.findViewById(R.id.content)).getChildAt(1)).getChildAt(0);
    }

    // The first screen.

    @Test
    public void ownPagesOpenLinksInTheReader() {
        MainActivity main = Robolectric.buildActivity(MainActivity.class).create().get();
        ShadowWebView view = shadowOf(findWebView(main));
        assertEquals(MainActivity.PAGE, view.getLastLoadedUrl());
        assertEquals(true, call(view, "openAddress", "example.com/a"));
        shadowOf(Looper.getMainLooper()).idle();
        assertEquals("https://example.com/a", shadowOf(main).getNextStartedActivity().getStringExtra("address"));
        assertEquals(false, call(view, "openAddress", "javascript:alert(1)"));
        shadowOf(Looper.getMainLooper()).idle();
        assertNull(shadowOf(main).getNextStartedActivity());
    }

    @Test
    public void exportsAndImportsAFile() throws Exception {
        MainActivity main = Robolectric.buildActivity(MainActivity.class).create().get();
        ShadowWebView view = shadowOf(findWebView(main));
        Uri file = Uri.parse("content://files/words.json");

        ByteArrayOutputStream written = new ByteArrayOutputStream();
        shadowOf(main.getContentResolver()).registerOutputStream(file, written);
        call(view, "saveFile", "words.json", "{\"a\":\"ș\"}");
        shadowOf(Looper.getMainLooper()).idle();
        Intent save = shadowOf(main).getNextStartedActivityForResult().intent;
        assertEquals(Intent.ACTION_CREATE_DOCUMENT, save.getAction());
        assertEquals("words.json", save.getStringExtra(Intent.EXTRA_TITLE));
        main.onActivityResult(MainActivity.SAVE_FILE, Activity.RESULT_OK, new Intent().setData(file));
        waitFor(view, "window.fileSaved && fileSaved(true); undefined");
        assertEquals("{\"a\":\"ș\"}", new String(written.toByteArray(), StandardCharsets.UTF_8));

        shadowOf(main.getContentResolver()).registerInputStream(file,
            new ByteArrayInputStream("{\"b\":\"ț\"}".getBytes(StandardCharsets.UTF_8)));
        main.onActivityResult(MainActivity.OPEN_FILE, Activity.RESULT_OK, new Intent().setData(file));
        waitFor(view, "window.fileOpened && fileOpened(); undefined");
        assertEquals("{\"b\":\"ț\"}", call(view, "takeFile"));
        assertEquals("", call(view, "takeFile"));
    }

    private static void waitFor(ShadowWebView view, String script) throws InterruptedException {
        for (int i = 0; i < 200 && !script.equals(view.getLastEvaluatedJavascript()); i++) {
            Thread.sleep(10);
            shadowOf(Looper.getMainLooper()).idle();
        }
        assertEquals(script, view.getLastEvaluatedJavascript());
    }

    // The background page with the engine.

    @Test
    public void oneEngineForAllScreensUntilTheyAreGone() {
        Background background = App.background(app);
        assertFalse(background.isRunning());
        ActivityController<MainActivity> main = Robolectric.buildActivity(MainActivity.class).setup();
        assertTrue(background.isRunning());
        ActivityController<SheetActivity> sheet = openSheet(new Intent()
            .putExtra(Intent.EXTRA_PROCESS_TEXT, "bank")).start().resume();
        main.pause().stop();
        app.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND);
        idle(2 * Background.LINGER_MS);
        assertTrue("in use by the sheet", background.isRunning());

        sheet.pause().stop().destroy();
        idle(Background.LINGER_MS - 1_000);
        assertTrue("for the next word", background.isRunning());
        main.restart();
        idle(2 * Background.LINGER_MS);
        assertTrue("came back", background.isRunning());

        main.stop();
        idle(Background.LINGER_MS + 1);
        assertFalse(background.isRunning());
        main.restart();
        call(shadowOf(findWebView(main.get())), "startBackground");
        shadowOf(Looper.getMainLooper()).idle();
        assertTrue("a page can start it again", background.isRunning());

        main.stop();
        app.onTrimMemory(ComponentCallbacks2.TRIM_MEMORY_BACKGROUND);
        assertFalse("Android needs the memory", background.isRunning());
    }

    private static void idle(long milliseconds) {
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(milliseconds));
    }

    @Test
    public void oldWebViewsAreNoticed() {
        assertTrue(Screen.isTooOld("115.0.5790.166"));
        assertFalse(Screen.isTooOld("116.0.0.0"));
        assertFalse(Screen.isTooOld("143.0.7499.52"));
        assertFalse(Screen.isTooOld(null));
        assertFalse(Screen.isTooOld("unknown"));
    }

    // Helpers.

    private static WebView findWebView(Activity activity) {
        return findWebView(activity.getWindow().getDecorView());
    }

    private static WebView findWebView(View view) {
        if (view instanceof WebView) {
            return (WebView) view;
        }
        if (view instanceof ViewGroup) {
            for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) {
                WebView found = findWebView(((ViewGroup) view).getChildAt(i));
                if (found != null) {
                    return found;
                }
            }
        }
        return null;
    }

    /** Does what the page does with the app's object. */
    private static Object call(ShadowWebView view, String name, Object... values) {
        Object bridge = view.getJavascriptInterface("android");
        for (java.lang.reflect.Method method : bridge.getClass().getMethods()) {
            if (method.getName().equals(name)
                && method.isAnnotationPresent(android.webkit.JavascriptInterface.class)) {
                try {
                    method.setAccessible(true);
                    Object result = method.invoke(bridge, values);
                    shadowOf(Looper.getMainLooper()).idle();
                    return result;
                } catch (ReflectiveOperationException error) {
                    throw new AssertionError(error);
                }
            }
        }
        throw new AssertionError("No " + name);
    }

    private static void tap(View view, float x, float y) {
        view.dispatchTouchEvent(touch(MotionEvent.ACTION_DOWN, x, y));
        view.dispatchTouchEvent(touch(MotionEvent.ACTION_UP, x, y));
    }

    private static MotionEvent touch(int action, float x, float y) {
        long now = SystemClock.uptimeMillis();
        return MotionEvent.obtain(now, now, action, x, y, 0);
    }
}
