package com.alazzi.invoice;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.print.PrintAttributes;
import android.print.PrintManager;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.OutputStream;
import java.nio.charset.StandardCharsets;

public final class MainActivity extends Activity {
    private static final int REQ_FILE_CHOOSER = 1001;
    private static final int REQ_EXPORT_BACKUP = 1002;

    private FrameLayout root;
    private WebView web;
    private ValueCallback<Uri[]> filePathCallback;
    private String pendingBackupJson;

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.parseColor("#0B346B"));

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#F1F5FA"));
        web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setAllowFileAccess(true);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDisplayZoomControls(false);
        settings.setTextZoom(100);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String scheme = uri.getScheme();
                if ("file".equals(scheme)) {
                    return false;
                }
                if ("tel".equals(scheme) || "mailto".equals(scheme) || "https".equals(scheme) || "http".equals(scheme)) {
                    try {
                        Intent intent = new Intent("tel".equals(scheme) ? Intent.ACTION_DIAL : Intent.ACTION_VIEW, uri);
                        startActivity(intent);
                    } catch (Exception ignored) {
                        Toast.makeText(MainActivity.this, "تعذر فتح الرابط", Toast.LENGTH_SHORT).show();
                    }
                    return true;
                }
                return true;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;
                try {
                    Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("*/*");
                    intent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/json", "text/plain", "application/octet-stream"});
                    startActivityForResult(intent, REQ_FILE_CHOOSER);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    Toast.makeText(MainActivity.this, "تعذر فتح منتقي الملفات", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        web.addJavascriptInterface(new AlazziBridge(), "AlazziNative");

        root.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        applySystemBarInsets();
        setContentView(root);
        web.loadUrl("file:///android_asset/index.html");
    }

    private void applySystemBarInsets() {
        root.setOnApplyWindowInsetsListener((view, windowInsets) -> {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                Insets sys = windowInsets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                Insets ime = windowInsets.getInsets(WindowInsets.Type.ime());
                int bottom = Math.max(sys.bottom, ime.bottom);
                view.setPadding(sys.left, sys.top, sys.right, bottom);
            } else {
                view.setPadding(
                        windowInsets.getSystemWindowInsetLeft(),
                        windowInsets.getSystemWindowInsetTop(),
                        windowInsets.getSystemWindowInsetRight(),
                        windowInsets.getSystemWindowInsetBottom()
                );
            }
            return windowInsets;
        });
        root.requestApplyInsets();
    }

    private void updateSystemBars(boolean darkMode) {
        Window window = getWindow();
        int statusColor = Color.parseColor(darkMode ? "#0A121F" : "#0B346B");
        int navColor = Color.parseColor(darkMode ? "#111B2B" : "#FFFFFF");
        window.setStatusBarColor(statusColor);
        window.setNavigationBarColor(navColor);
        root.setBackgroundColor(statusColor);
        if (web != null) {
            web.setBackgroundColor(Color.parseColor(darkMode ? "#0D1522" : "#F1F5FA"));
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) {
                controller.setSystemBarsAppearance(
                        darkMode ? 0 : WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
                        WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS
                );
            }
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            View decor = window.getDecorView();
            int flags = decor.getSystemUiVisibility();
            if (darkMode) {
                flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            } else {
                flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            }
            decor.setSystemUiVisibility(flags);
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_FILE_CHOOSER) {
            if (filePathCallback == null) return;
            Uri[] results = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        } else if (requestCode == REQ_EXPORT_BACKUP) {
            String json = pendingBackupJson;
            pendingBackupJson = null;
            if (resultCode == RESULT_OK && data != null && data.getData() != null && json != null) {
                try (OutputStream out = getContentResolver().openOutputStream(data.getData())) {
                    if (out != null) {
                        out.write(json.getBytes(StandardCharsets.UTF_8));
                        out.flush();
                        notifyBackupResult(true, "تم حفظ النسخة الاحتياطية بنجاح");
                    } else {
                        notifyBackupResult(false, "تعذر الكتابة إلى الملف المحدد");
                    }
                } catch (Exception e) {
                    notifyBackupResult(false, "تعذر حفظ النسخة الاحتياطية");
                }
            }
        }
    }

    private void notifyBackupResult(boolean ok, String message) {
        if (web == null) return;
        String safeMsg = JSONObject.quote(message);
        web.post(() -> {
            if (web != null) {
                web.evaluateJavascript(
                        "window.onAlazziBackupSaved && window.onAlazziBackupSaved(" + ok + "," + safeMsg + ");",
                        null
                );
            }
        });
    }

    private final class AlazziBridge {
        @JavascriptInterface
        public void printInvoice() {
            printInvoiceWithTitle("فاتورة العزي");
        }

        @JavascriptInterface
        public void printInvoiceWithTitle(String title) {
            runOnUiThread(() -> {
                if (web == null) return;
                PrintManager manager = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                if (manager == null) return;
                String jobTitle = (title == null || title.trim().isEmpty()) ? "فاتورة العزي" : title.trim();
                PrintAttributes.MediaSize roll80 = new PrintAttributes.MediaSize(
                        "ALAZZI_80MM", "Thermal 80 mm", 3150, 11000
                );
                PrintAttributes attributes = new PrintAttributes.Builder()
                        .setMediaSize(roll80)
                        .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                        .setColorMode(PrintAttributes.COLOR_MODE_MONOCHROME)
                        .build();
                manager.print(jobTitle, web.createPrintDocumentAdapter(jobTitle), attributes);
            });
        }

        @JavascriptInterface
        public void exportBackup(String filename, String jsonContent) {
            runOnUiThread(() -> {
                pendingBackupJson = jsonContent;
                try {
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("application/json");
                    intent.putExtra(Intent.EXTRA_TITLE,
                            (filename == null || filename.trim().isEmpty()) ? "alazzi-backup.json" : filename.trim());
                    startActivityForResult(intent, REQ_EXPORT_BACKUP);
                } catch (Exception e) {
                    pendingBackupJson = null;
                    shareText("نسخة احتياطية - فاتورة العزي", jsonContent);
                }
            });
        }

        @JavascriptInterface
        public void shareText(String title, String text) {
            runOnUiThread(() -> {
                if (text == null || text.isEmpty()) return;
                try {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("text/plain");
                    send.putExtra(Intent.EXTRA_SUBJECT, title == null ? "فاتورة العزي" : title);
                    send.putExtra(Intent.EXTRA_TEXT, text);
                    startActivity(Intent.createChooser(send, title == null ? "مشاركة" : title));
                } catch (Exception e) {
                    Toast.makeText(MainActivity.this, "تعذرت المشاركة", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void copyText(String text) {
            runOnUiThread(() -> {
                ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                if (cm != null && text != null) {
                    cm.setPrimaryClip(ClipData.newPlainText("alazzi", text));
                    Toast.makeText(MainActivity.this, "تم النسخ إلى الحافظة", Toast.LENGTH_SHORT).show();
                }
            });
        }

        @JavascriptInterface
        public void setDarkMode(boolean darkMode) {
            runOnUiThread(() -> updateSystemBars(darkMode));
        }

        @JavascriptInterface
        public String getAppVersion() {
            return "2.0.0";
        }
    }

    @SuppressWarnings("deprecation")
    @Override
    public void onBackPressed() {
        if (web != null) {
            web.evaluateJavascript(
                    "(function(){ return window.AlazziHandleBack ? window.AlazziHandleBack() : false; })()",
                    value -> {
                        if ("true".equals(value)) {
                            return;
                        }
                        if (web != null && web.canGoBack()) {
                            web.goBack();
                        } else {
                            MainActivity.super.onBackPressed();
                        }
                    }
            );
        } else {
            super.onBackPressed();
        }
    }

    @Override
    protected void onDestroy() {
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(null);
            filePathCallback = null;
        }
        if (web != null) {
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
