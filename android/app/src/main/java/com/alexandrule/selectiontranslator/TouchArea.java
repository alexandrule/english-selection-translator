package com.alexandrule.selectiontranslator;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Rect;
import android.view.MotionEvent;
import android.webkit.WebView;
import android.widget.FrameLayout;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;

/**
 * Holds the transparent WebView with the button and the popup, and gives it only the
 * touches that start on those. All others belong to what is below.
 */
@SuppressLint("ViewConstructor")
final class TouchArea extends FrameLayout {
    private List<Rect> places = new ArrayList<>();
    private boolean isInside;

    TouchArea(Context context, WebView view) {
        super(context);
        addView(view, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
    }

    /** @param json [[left, top, right, bottom], ...] in pixels of the screen. */
    void setPlaces(String json) {
        List<Rect> next = new ArrayList<>();
        try {
            JSONArray list = new JSONArray(json);
            for (int i = 0; i < list.length(); i++) {
                JSONArray place = list.getJSONArray(i);
                next.add(new Rect(place.getInt(0), place.getInt(1), place.getInt(2), place.getInt(3)));
            }
        } catch (JSONException error) {
            next.clear();
        }
        places = next;
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
            isInside = isInside(event.getX(), event.getY());
        }
        // Without a click listener this leaves the touch to the view below.
        return isInside ? super.dispatchTouchEvent(event) : onTouchEvent(event);
    }

    boolean hasPlaces() {
        return !places.isEmpty();
    }

    private boolean isInside(float x, float y) {
        for (Rect place : places) {
            if (place.contains((int) x, (int) y)) {
                return true;
            }
        }
        return false;
    }
}
