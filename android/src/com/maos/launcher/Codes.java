package com.maos.launcher;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/**
 * The codes of packs (docs/MPACK.md): MAOS-XXXX-XXXX-XXXX, 12 symbols of
 * Crockford's base32. The console never makes one: it checks a code typed or
 * scanned against the hashes a pack carries (PBKDF2-SHA256 of the normalised
 * code, salt = the pack's id). The same rules as the server's
 * (normalize_code, code_hash) and maOS Admin's, held together by the test
 * vectors in server/tests/codes.tsv (tools/ci/CodesTest.java).
 *
 * Plain Java (no Android class): the CI runs its test on a PC's Java.
 */
final class Codes {

    static final String ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";   // no I, L, O, U
    private static final Pattern HASH = Pattern.compile("^pbkdf2\\$(\\d{1,7})\\$([0-9a-f]{64})$");

    private Codes() { }

    /** The code's 12 symbols whatever the case, dashes and spaces, O read as 0
     *  and I or L as 1, with or without "MAOS-" in front; null if not a code. */
    static String normalize(String text) {
        if (text == null) return null;
        String s = text.replaceAll("[^0-9A-Za-z]", "").toUpperCase(Locale.ROOT);
        if (s.length() == 16 && (s.startsWith("MAOS") || s.startsWith("MA0S"))) s = s.substring(4);
        s = s.replace('O', '0').replace('I', '1').replace('L', '1');
        if (s.length() != 12) return null;
        for (int i = 0; i < s.length(); i++) if (ALPHABET.indexOf(s.charAt(i)) < 0) return null;
        return s;
    }

    /** "pbkdf2$<rounds>$<hex>" of a code for a pack. */
    static String hash(String code, String packId, int rounds) throws Exception {
        String norm = normalize(code);
        if (norm == null) throw new IllegalArgumentException("not a maOS code");
        PBEKeySpec spec = new PBEKeySpec(norm.toCharArray(), packId.getBytes(StandardCharsets.UTF_8), rounds, 256);
        byte[] key = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        StringBuilder hex = new StringBuilder();
        for (byte b : key) hex.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return "pbkdf2$" + rounds + "$" + hex;
    }

    /** True when this code is the one a pack stores (its hash). */
    static boolean matches(String code, String packId, String stored) {
        Matcher m = HASH.matcher(stored == null ? "" : stored);
        if (!m.matches() || normalize(code) == null) return false;
        try {
            String mine = hash(code, packId, Integer.parseInt(m.group(1)));
            return MessageDigest.isEqual(mine.getBytes(StandardCharsets.US_ASCII), stored.getBytes(StandardCharsets.US_ASCII));
        } catch (Exception e) {
            return false;
        }
    }
}
