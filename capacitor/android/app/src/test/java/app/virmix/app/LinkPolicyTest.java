package app.virmix.app;

import static org.junit.Assert.assertEquals;

import app.virmix.app.LinkPolicy.Target;
import org.junit.Test;

public class LinkPolicyTest {

    @Test
    public void onlyTheSiteOverHttpsStaysInTheApp() {
        assertEquals(Target.APP, LinkPolicy.of("https", "virmix.app"));
        assertEquals(Target.APP, LinkPolicy.of("HTTPS", "VIRMIX.app"));
        assertEquals(Target.APP, LinkPolicy.of("blob", null));
        for (String host : new String[] { "example.com", "virmix.app.example.com", "evilvirmix.app", "www.virmix.app" }) {
            assertEquals(host, Target.BROWSER, LinkPolicy.of("https", host));
        }
        assertEquals(Target.BROWSER, LinkPolicy.of("http", "virmix.app"));
    }

    @Test
    public void mailAndPhoneLeaveTheAppAndOtherSchemesAreBlocked() {
        assertEquals(Target.MAIL_OR_PHONE, LinkPolicy.of("mailto", null));
        assertEquals(Target.MAIL_OR_PHONE, LinkPolicy.of("tel", null));
        for (String scheme : new String[] { null, "intent", "file", "content", "javascript", "data", "market", "whatsapp" }) {
            assertEquals(scheme, Target.BLOCKED, LinkPolicy.of(scheme, "virmix.app"));
        }
        assertEquals(Target.BLOCKED, LinkPolicy.of("https", ""));
    }
}
