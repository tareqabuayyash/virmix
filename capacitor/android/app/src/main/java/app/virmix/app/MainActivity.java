package app.virmix.app;

import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.SystemBarStyle;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

public class MainActivity extends BridgeActivity {

    private String closeOverlay;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SafeLinksPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this, SystemBarStyle.dark(Color.TRANSPARENT), SystemBarStyle.dark(Color.TRANSPARENT));
        keepPageInsideSystemBars();
        closeOverlay = readRaw(R.raw.close_overlay);
        getOnBackPressedDispatcher().addCallback(
            this,
            new OnBackPressedCallback(true) {
                @Override
                public void handleOnBackPressed() {
                    goBack();
                }
            }
        );
    }

    /** Menu or dialog, then the previous page, then the home screen. The app stays in memory, so a draft is not lost. */
    private void goBack() {
        if (getBridge() == null) {
            moveTaskToBack(true);
            return;
        }
        WebView page = getBridge().getWebView();
        page.evaluateJavascript(closeOverlay, used -> {
            if ("true".equals(used)) return;
            // From the offline page, going back would only repeat the failed load
            boolean onSite = page.getUrl() != null && LinkPolicy.HOST.equals(Uri.parse(page.getUrl()).getHost());
            if (onSite && page.canGoBack()) page.goBack();
            else moveTaskToBack(true);
        });
    }

    /** Android 15+ draws apps behind the system bars. The site header has no top inset, so the space is reserved here. */
    private void keepPageInsideSystemBars() {
        View content = findViewById(android.R.id.content);
        content.setBackgroundColor(ContextCompat.getColor(this, R.color.header));
        int bars = WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout();
        int keyboard = WindowInsetsCompat.Type.ime();
        ViewCompat.setOnApplyWindowInsetsListener(content, (view, insets) -> {
            Insets space = insets.getInsets(bars | keyboard);
            view.setPadding(space.left, space.top, space.right, space.bottom);
            // Zero, not CONSUMED: the WebView would keep its old values (https://issues.chromium.org/issues/461332423)
            return new WindowInsetsCompat.Builder(insets).setInsets(bars, Insets.NONE).setInsets(keyboard, Insets.NONE).build();
        });
    }

    private String readRaw(int id) {
        try (InputStream in = getResources().openRawResource(id); java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            for (int n; (n = in.read(buffer)) > 0; ) out.write(buffer, 0, n);
            return out.toString(StandardCharsets.UTF_8.name());
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
    }
}
