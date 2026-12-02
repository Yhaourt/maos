package com.maos.launcher;

/** For tools/ci/CodesTest.java only: Codes is package-private, as in the console. */
public final class CodesAccess {
    private CodesAccess() { }
    public static String normalize(String s) { return Codes.normalize(s); }
    public static String hash(String c, String p, int r) throws Exception { return Codes.hash(c, p, r); }
    public static boolean matches(String c, String p, String h) { return Codes.matches(c, p, h); }
}
