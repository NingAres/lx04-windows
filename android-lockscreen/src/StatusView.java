package local.lx04.statusscreen;

import android.content.Context;
import android.net.Uri;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

final class StatusView extends WebView {
    private String requestedUrl;
    private final GestureDetector gestures;
    private boolean doubleTapEnded;
    private boolean destroyed;

    StatusView(Context context) {
        super(context);
        setBackgroundColor(0xff101216);
        setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION);
        getSettings().setJavaScriptEnabled(true);
        getSettings().setDomStorageEnabled(true);
        getSettings().setUseWideViewPort(true);
        getSettings().setLoadWithOverviewMode(true);
        getSettings().setSupportZoom(false);
        getSettings().setMediaPlaybackRequiresUserGesture(false);
        getSettings().setAllowFileAccess(false);
        getSettings().setAllowContentAccess(false);
        setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                String host = url.getHost();
                return !"http".equals(url.getScheme()) || url.getPort() != 8477
                        || !("127.0.0.1".equals(host) || StatusLanConfig.HOST.equals(host));
            }

            @Override
            public void onPageCommitVisible(WebView view, String url) {
                if (url.equals(requestedUrl)) setVisibility(VISIBLE);
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request,
                    WebResourceError error) {
                if (request.isForMainFrame()) pageFailed(request.getUrl().toString());
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request,
                    WebResourceResponse response) {
                if (request.isForMainFrame()) pageFailed(request.getUrl().toString());
            }
        });
        gestures = new GestureDetector(context, new GestureDetector.SimpleOnGestureListener() {
            @Override
            public boolean onDown(MotionEvent event) {
                return true;
            }

            @Override
            public boolean onDoubleTapEvent(MotionEvent event) {
                if (event.getActionMasked() == MotionEvent.ACTION_UP) {
                    doubleTapEnded = true;
                    HomeSwitchActivity.openXiaomiHome(context);
                }
                return true;
            }
        });
        gestures.setIsLongpressEnabled(false);
        setVisibility(INVISIBLE);
    }

    void openStatus(String url) {
        if (url.equals(requestedUrl)) return;
        requestedUrl = url;
        if (url.equals(HostConnection.LAN_URL)) {
            CookieManager.getInstance().setCookie(url,
                    "lx04_pair=" + StatusLanConfig.TOKEN + "; Path=/; HttpOnly; SameSite=Strict",
                    accepted -> {
                        if (destroyed || !url.equals(requestedUrl)) return;
                        if (Boolean.TRUE.equals(accepted)) loadUrl(url);
                        else pageFailed(url);
                    });
        } else {
            loadUrl(url);
        }
    }

    private void pageFailed(String url) {
        if (!url.equals(requestedUrl)) return;
        requestedUrl = null;
        setVisibility(INVISIBLE);
        HostConnection.pageFailed(url);
    }

    @Override
    public boolean onTouchEvent(MotionEvent event) {
        doubleTapEnded = false;
        gestures.onTouchEvent(event);
        return doubleTapEnded || super.onTouchEvent(event);
    }

    @Override
    public void destroy() {
        destroyed = true;
        super.destroy();
    }
}
