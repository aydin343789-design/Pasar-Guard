package ir.pasargad.nativebridge;

import java.util.regex.Pattern;

/**
 * Compile-time wire contract only. It deliberately has no Capacitor annotation,
 * service registration, radio permission, or persistence. Native BLE/Wi-Fi
 * transport remains disabled until physical-device validation is complete.
 */
final class PasargadNativeMeshContract {
    static final String VERSION = "pasargad-native-mesh-v1";
    static final int SESSION_ALIAS_BYTES = 16;
    static final long ACK_MAX_SKEW_MS = 5L * 60L * 1000L;
    private static final Pattern BASE64URL_16 = Pattern.compile("^[A-Za-z0-9_-]{22}$");

    private PasargadNativeMeshContract() { }

    static boolean validSessionAlias(String alias) {
        return alias != null && BASE64URL_16.matcher(alias).matches();
    }

    static boolean validAckEnvelope(String version, String packetDigest, String sessionAlias,
                                    String signer, String signature, long acceptedAt, long now) {
        return VERSION.equals(version)
            && packetDigest != null && packetDigest.length() >= 16
            && validSessionAlias(sessionAlias)
            && signer != null && !signer.isEmpty()
            && signature != null && !signature.isEmpty()
            && Math.abs(now - acceptedAt) <= ACK_MAX_SKEW_MS;
    }
}
