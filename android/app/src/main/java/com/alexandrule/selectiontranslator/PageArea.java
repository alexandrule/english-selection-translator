package com.alexandrule.selectiontranslator;

import android.content.Context;
import android.util.AttributeSet;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.widget.FrameLayout;

/**
 * Holds the page, also in full screen. Notices touches where the page cannot make them
 * up, and lets them through.
 */
public final class PageArea extends FrameLayout {
    private final GestureDetector detector;
    private Runnable onTouch = () -> {};
    private Runnable onTap = () -> {};

    public PageArea(Context context, AttributeSet attributes) {
        super(context, attributes);
        detector = new GestureDetector(context, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDown(MotionEvent event) {
                return true;
            }

            @Override
            public boolean onSingleTapUp(MotionEvent event) {
                onTap.run();
                return true;
            }
        });
    }

    void setListener(Runnable onTouch, Runnable onTap) {
        this.onTouch = onTouch;
        this.onTap = onTap;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN || action == MotionEvent.ACTION_UP
            || action == MotionEvent.ACTION_CANCEL) {
            onTouch.run();
        }
        detector.onTouchEvent(event);
        return super.dispatchTouchEvent(event);
    }
}
