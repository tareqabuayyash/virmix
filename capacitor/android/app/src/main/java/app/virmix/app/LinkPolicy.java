package app.virmix.app;

import java.util.Locale;

/** Where a tapped link may open. Plain Java, so it runs in unit tests without a device. */
final class LinkPolicy {

    enum Target {
        APP,
        BROWSER,
        MAIL_OR_PHONE,
        BLOCKED
    }

    static final String HOST = "virmix.app";

    private LinkPolicy() {}

    static Target of(String scheme, String host) {
        if (scheme == null) return Target.BLOCKED;
        switch (scheme.toLowerCase(Locale.ROOT)) {
            case "https":
                return HOST.equalsIgnoreCase(host) ? Target.APP : hasHost(host) ? Target.BROWSER : Target.BLOCKED;
            case "http":
                return hasHost(host) ? Target.BROWSER : Target.BLOCKED;
            case "mailto":
            case "tel":
                return Target.MAIL_OR_PHONE;
            // A file the page made itself
            case "blob":
                return Target.APP;
            // intent:, file:, content:, javascript:, data: and custom schemes from user posts
            default:
                return Target.BLOCKED;
        }
    }

    private static boolean hasHost(String host) {
        return host != null && !host.isEmpty();
    }
}
