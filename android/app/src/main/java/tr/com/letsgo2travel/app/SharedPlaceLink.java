package tr.com.letsgo2travel.app;

import java.net.URI;
import java.net.URISyntaxException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** A single text share. No redirects, metadata fetches or file access. */
final class SharedPlaceLink {
    private static final Pattern LINK = Pattern.compile("(?i)\\bhttps?://[^\\s<>\"“”]+");
    private static final Pattern UNSAFE_LINK = Pattern.compile("[\\\\\\p{Cf}]");
    private static final Pattern UNSAFE_TEXT = Pattern.compile("[\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f\\u202a-\\u202e\\u2066-\\u2069]");
    final String host;
    final String url;
    final String caption;

    private SharedPlaceLink(String host, String url, String caption) {
        this.host = host;
        this.url = url;
        this.caption = caption;
    }

    static SharedPlaceLink parse(String text) {
        if (text == null || text.length() > 4096 || UNSAFE_TEXT.matcher(text).find()) return null;
        Matcher matches = LINK.matcher(text);
        if (!matches.find()) return null;
        String raw = matches.group().replaceFirst("[.,;!]+$", "");
        String caption = (text.substring(0, matches.start()) + text.substring(matches.end())).trim();
        if (matches.find() || UNSAFE_LINK.matcher(raw).find()
                || raw.getBytes(StandardCharsets.UTF_8).length > 2048) return null;
        try {
            URI uri = new URI(raw);
            if (uri.getHost() == null || uri.getUserInfo() != null || uri.getPort() > 65535) return null;
            String host = uri.getHost().toLowerCase(Locale.ROOT);
            if (!host.contains(".") || host.endsWith(".")) return null;
            String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
            boolean social = host.equals("instagram.com") || host.endsWith(".instagram.com")
                    || host.equals("tiktok.com") || host.endsWith(".tiktok.com");
            if (social && !scheme.equals("https")) return null;
            String port = uri.getPort() == -1 || (uri.getPort() == 443 && scheme.equals("https"))
                    || (uri.getPort() == 80 && scheme.equals("http")) ? "" : ":" + uri.getPort();
            String query = social || uri.getRawQuery() == null ? "" : "?" + uri.getRawQuery();
            String path = uri.getRawPath();
            String url = scheme + "://" + host + port + (path.isEmpty() ? "/" : path) + query;
            int end = Math.min(240, caption.length());
            if (end > 0 && Character.isHighSurrogate(caption.charAt(end - 1))) end--;
            return new SharedPlaceLink(host, url, caption.substring(0, end));
        } catch (URISyntaxException invalid) {
            return null;
        }
    }
}
