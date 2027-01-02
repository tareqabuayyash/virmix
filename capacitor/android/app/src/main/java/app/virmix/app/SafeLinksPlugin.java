package app.virmix.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import androidx.browser.customtabs.CustomTabColorSchemeParams;
import androidx.browser.customtabs.CustomTabsIntent;
import androidx.core.content.ContextCompat;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Only virmix.app loads inside the app. Other sites open in a browser tab that shows their address and cannot reach the app. */
@CapacitorPlugin(name = "SafeLinks")
public class SafeLinksPlugin extends Plugin {

    @Override
    public Boolean shouldOverrideLoad(Uri url) {
        switch (LinkPolicy.of(url.getScheme(), url.getHost())) {
            case APP:
                return null;
            case BROWSER:
                open(() -> browser().launchUrl(getActivity(), url));
                return true;
            case MAIL_OR_PHONE:
                open(() -> getActivity().startActivity(new Intent("tel".equalsIgnoreCase(url.getScheme()) ? Intent.ACTION_DIAL : Intent.ACTION_SENDTO, url)));
                return true;
            default:
                return true;
        }
    }

    private CustomTabsIntent browser() {
        int header = ContextCompat.getColor(getContext(), R.color.header);
        return new CustomTabsIntent.Builder()
            .setDefaultColorSchemeParams(new CustomTabColorSchemeParams.Builder().setToolbarColor(header).build())
            .setShowTitle(true)
            .build();
    }

    private void open(Runnable action) {
        try {
            action.run();
        } catch (ActivityNotFoundException ignored) {
            // No browser, mail or phone app on this device
        }
    }
}
