package local.lx04.statusscreen;

import java.util.Objects;

final class ConnectionStability {
    private static final int OFFLINE_CONFIRMATIONS = 3;
    private static final int ONLINE_CONFIRMATIONS = 2;
    private String selected;
    private String candidate;
    private int confirmations;
    private boolean observed;

    /** Returns the selected route after confirming a change in probe results. */
    String observe(String reachable) {
        if (!observed) {
            observed = true;
            selected = reachable;
        }
        if (Objects.equals(selected, reachable)) {
            confirmations = 0;
            return selected;
        }
        if (!Objects.equals(candidate, reachable)) {
            candidate = reachable;
            confirmations = 0;
        }
        int required = reachable == null ? OFFLINE_CONFIRMATIONS : ONLINE_CONFIRMATIONS;
        if (++confirmations >= required) {
            selected = reachable;
            confirmations = 0;
        }
        return selected;
    }
}
