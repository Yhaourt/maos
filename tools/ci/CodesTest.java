import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;
import java.util.List;

/**
 * The console's code rules (android/.../Codes.java) against the test vectors
 * shared with the server (server/tests/codes.tsv). Run by the CI:
 *   javac -d build-ci/codes android/src/com/maos/launcher/Codes.java tools/ci/CodesAccess.java tools/ci/CodesTest.java
 *   java -cp build-ci/codes CodesTest server/tests/codes.tsv
 * (Codes is package-private: CodesAccess, in its package, opens it to this test.)
 */
public class CodesTest {
    public static void main(String[] args) throws Exception {
        List<String> lines = Files.readAllLines(Paths.get(args[0]), StandardCharsets.UTF_8);
        int checked = 0, failed = 0;
        for (String line : lines) {
            if (line.trim().isEmpty() || line.startsWith("#")) continue;
            String[] f = line.split("\t", -1);
            String typed = f[0], norm = f[1], pack = f[2], stored = f[3];
            String got = com.maos.launcher.CodesAccess.normalize(typed);
            if (!(got == null ? "-" : got).equals(norm)) { System.out.println("FAIL normalize " + typed + ": " + got); failed++; }
            if (!norm.equals("-")) {
                if (!com.maos.launcher.CodesAccess.hash(typed, pack, 1000).equals(stored)) { System.out.println("FAIL hash " + typed); failed++; }
                if (!com.maos.launcher.CodesAccess.matches(typed, pack, stored)) { System.out.println("FAIL matches " + typed); failed++; }
                if (com.maos.launcher.CodesAccess.matches(typed, pack + "x", stored)) { System.out.println("FAIL other pack " + typed); failed++; }
            }
            checked++;
        }
        if (com.maos.launcher.CodesAccess.matches("MAOS-7KQ2-X9PF-3M8T", "p", "sha256$x")) { System.out.println("FAIL bad hash"); failed++; }
        System.out.println(checked + " vectors, " + failed + " failure(s)");
        if (checked < 8 || failed > 0) System.exit(1);
    }
}
