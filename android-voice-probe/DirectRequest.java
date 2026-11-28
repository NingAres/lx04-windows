package lx04.probe;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.util.Arrays;
import java.util.UUID;
import javax.net.ssl.HttpsURLConnection;

public final class DirectRequest {
    public volatile boolean finished;
    public volatile int status;
    public volatile String response;
    public volatile String error;
    private static boolean syncingHistory;
    private static String lastSyncedHistory;

    public static String exchangeId() {
        return UUID.randomUUID().toString();
    }

    public static void saveExchange(File appFiles, long at, String id, String json) throws Exception {
        File history = new File(appFiles, "lx04-voice-history");
        if (!history.isDirectory() && !history.mkdir()) throw new IllegalStateException("history directory unavailable");
        File pending = new File(history, "pending");
        File entry = new File(history, at + "-" + id + ".json");
        Files.write(pending.toPath(), json.getBytes(StandardCharsets.UTF_8));
        Files.move(pending.toPath(), entry.toPath(), StandardCopyOption.ATOMIC_MOVE);
        String[] names = history.list((directory, name) -> name.endsWith(".json"));
        if (names == null) return;
        Arrays.sort(names);
        for (int i = 0; i < names.length - 20; i++) new File(history, names[i]).delete();
    }

    public static synchronized void syncHistory(File appFiles, String host, String token) {
        if (syncingHistory) return;
        File history = new File(appFiles, "lx04-voice-history");
        String[] names = history.list((directory, name) -> name.endsWith(".json"));
        if (names == null || names.length == 0) return;
        Arrays.sort(names);
        String newest = names[names.length - 1];
        if (newest.equals(lastSyncedHistory)) return;
        syncingHistory = true;
        new Thread(() -> syncHistoryBatch(history, names, newest, host, token), "LX04-history-sync").start();
    }

    private static void syncHistoryBatch(File history, String[] names, String newest, String host, String token) {
        boolean saved = false;
        try {
            StringBuilder batch = new StringBuilder("[");
            for (int i = Math.max(0, names.length - 20); i < names.length; i++) {
                byte[] row = Files.readAllBytes(new File(history, names[i]).toPath());
                if (batch.length() > 1) batch.append(',');
                batch.append(new String(row, StandardCharsets.UTF_8));
            }
            byte[] body = batch.append(']').toString().getBytes(StandardCharsets.UTF_8);
            saved = postToHost(host, token, "/api/device/voice-history", body) == 200;
        } catch (Exception ignored) {
            // Keep the local journal and retry when the LAN host comes back.
        } finally {
            synchronized (DirectRequest.class) {
                if (saved) lastSyncedHistory = newest;
                syncingHistory = false;
            }
        }
    }

    private static int postToHost(String host, String token, String path, byte[] body) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL("http://" + host + ":8477" + path).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(3000);
            connection.setReadTimeout(5000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Cookie", "lx04_pair=" + token);
            connection.setRequestProperty("X-LX04-Action", "1");
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(body.length);
            try (OutputStream stream = connection.getOutputStream()) {
                stream.write(body);
            }
            return connection.getResponseCode();
        } finally {
            connection.disconnect();
        }
    }

    public static void reportModelRequest(String host, String token) {
        new Thread(() -> {
            try {
                postToHost(host, token, "/api/device/model-request", new byte[0]);
            } catch (Exception ignored) {
                // Page updates can be skipped when Windows is offline.
            }
        }, "LX04-model-follow").start();
    }

    /** Returns the Windows media response or a transport failure for native fallback. */
    public static String routeMedia(String host, String token, String command, int timeout) {
        HttpURLConnection connection = null;
        try {
            byte[] body = command.getBytes(StandardCharsets.UTF_8);
            connection = (HttpURLConnection) new URL("http://" + host + ":8477/api/device/media").openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(700);
            connection.setReadTimeout(timeout);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Connection", "close");
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setRequestProperty("Cookie", "lx04_pair=" + token);
            connection.setRequestProperty("X-LX04-Action", "1");
            connection.setDoOutput(true);
            connection.setFixedLengthStreamingMode(body.length);
            try (OutputStream stream = connection.getOutputStream()) {
                stream.write(body);
            }
            int status = connection.getResponseCode();
            if (status != 200) return "{\"ok\":false,\"status\":" + status + "}";
            try (InputStream stream = connection.getInputStream(); ByteArrayOutputStream data = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[512];
                int count;
                while ((count = stream.read(buffer)) != -1) {
                    if (data.size() + count > 4096) return null;
                    data.write(buffer, 0, count);
                }
                return new String(data.toByteArray(), StandardCharsets.UTF_8);
            }
        } catch (Exception failure) {
            return "{\"ok\":false,\"failure\":\"" + failure.getClass().getSimpleName() + "\"}";
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    public static DirectRequest start(String json, String token) {
        DirectRequest request = new DirectRequest();
        new Thread(() -> request.run("https://api.deepseek.com/chat/completions", json, token),
                "LX04-model-request").start();
        return request;
    }

    public static DirectRequest search(String query) {
        DirectRequest request = new DirectRequest();
        new Thread(() -> {
            try {
                String encoded = URLEncoder.encode(query, "UTF-8");
                request.run("https://cn.bing.com/search?format=rss&q=" + encoded, null, null);
            } catch (Exception failure) {
                request.error = failure.getClass().getSimpleName();
                request.finished = true;
            }
        }, "LX04-search-request").start();
        return request;
    }

    private void run(String url, String json, String token) {
        HttpsURLConnection connection = null;
        try {
            connection = (HttpsURLConnection) new URL(url).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(25000);
            connection.setRequestProperty("Accept", json != null ? "application/json" : "application/rss+xml, text/xml");
            if (json != null) {
                connection.setRequestMethod("POST");
                connection.setRequestProperty("Authorization", "Bearer " + token);
                connection.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                connection.setDoOutput(true);
                byte[] request = json.getBytes(StandardCharsets.UTF_8);
                connection.setFixedLengthStreamingMode(request.length);
                try (OutputStream stream = connection.getOutputStream()) {
                    stream.write(request);
                }
            } else {
                connection.setRequestProperty("User-Agent", "LX04VoiceAssistant/1.0 (user-operated speaker)");
            }
            status = connection.getResponseCode();
            if (status == 200) {
                try (InputStream stream = connection.getInputStream(); ByteArrayOutputStream responseBytes = new ByteArrayOutputStream()) {
                    byte[] buffer = new byte[4096];
                    int size;
                    while ((size = stream.read(buffer)) >= 0) {
                        if (responseBytes.size() + size > 131072) throw new IllegalStateException("response too large");
                        responseBytes.write(buffer, 0, size);
                    }
                    response = new String(responseBytes.toByteArray(), StandardCharsets.UTF_8);
                }
            }
        } catch (Exception failure) {
            error = failure.getClass().getSimpleName();
        } finally {
            if (connection != null) connection.disconnect();
            finished = true;
        }
    }
}
