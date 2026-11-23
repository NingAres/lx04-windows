package local.lx04.statusscreen;

import android.util.Log;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicBoolean;

/** Starts the installed voice service through this firmware's local debug endpoint. */
final class DeviceVoiceStartup {
    private static final String TAG = "LX04VoiceStartup";
    private static final String START_SERVICE = "exec:/system/bin/sh /data/local/tmp/lx04-ai/start-device-voice.sh\0";
    private static final int CNXN = command("CNXN");
    private static final int OPEN = command("OPEN");
    private static final int OKAY = command("OKAY");
    private static final int WRTE = command("WRTE");
    private static final int CLSE = command("CLSE");
    private static final int LOCAL_CHANNEL = 1;
    private static final byte[] EMPTY = new byte[0];
    private static final AtomicBoolean CHECKING = new AtomicBoolean();

    private DeviceVoiceStartup() {}

    static void check() {
        if (!CHECKING.compareAndSet(false, true)) return;
        new Thread(() -> {
            try {
                for (int attempt = 0; attempt < 6; attempt++) {
                    try {
                        String status = startService();
                        if ("startup-pending".equals(status)) {
                            Thread.sleep(1000);
                            continue;
                        }
                        Log.i(TAG, status);
                        return;
                    } catch (IOException error) {
                        Thread.sleep(1500);
                    }
                }
                Log.w(TAG, "Local voice startup did not respond");
            } catch (InterruptedException error) {
                Thread.currentThread().interrupt();
            } finally {
                CHECKING.set(false);
            }
        }, "lx04-voice-startup").start();
    }

    private static String startService() throws IOException {
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress("127.0.0.1", 5555), 1500);
            socket.setSoTimeout(3500);
            DataInputStream input = new DataInputStream(socket.getInputStream());
            OutputStream output = socket.getOutputStream();
            send(output, CNXN, 0x01000000, 4096, "host::\0".getBytes(StandardCharsets.US_ASCII));
            if (receive(input).type != CNXN) throw new IOException("Local ADB connection was not accepted");
            send(output, OPEN, LOCAL_CHANNEL, 0, START_SERVICE.getBytes(StandardCharsets.US_ASCII));
            int remoteChannel = 0;
            ByteArrayOutputStream response = new ByteArrayOutputStream();
            for (int received = 0; received < 12; received++) {
                Packet packet = receive(input);
                if (packet.target != LOCAL_CHANNEL) throw new IOException("Wrong ADB channel");
                if (packet.type == OKAY && remoteChannel == 0 && packet.source != 0) {
                    remoteChannel = packet.source;
                } else if (remoteChannel == 0 || packet.source != remoteChannel) {
                    throw new IOException("ADB command was not accepted");
                } else if (packet.type == WRTE && response.size() + packet.data.length <= 1024) {
                    response.write(packet.data);
                    send(output, OKAY, LOCAL_CHANNEL, remoteChannel, EMPTY);
                } else if (packet.type == CLSE) {
                    return validateStatus(new String(response.toByteArray(), StandardCharsets.US_ASCII).trim());
                } else {
                    throw new IOException("Unexpected ADB response");
                }
            }
            throw new IOException("Incomplete voice startup response");
        }
    }

    private static String validateStatus(String status) throws IOException {
        switch (status) {
            case "started":
            case "already-running":
            case "startup-pending":
            case "disabled":
            case "not-installed":
                return status;
            default:
                throw new IOException("Unexpected voice startup status");
        }
    }

    private static void send(OutputStream output, int type, int source, int target, byte[] data) throws IOException {
        byte[] header = ByteBuffer.allocate(24).order(ByteOrder.LITTLE_ENDIAN)
                .putInt(type).putInt(source).putInt(target).putInt(data.length)
                .putInt(checksum(data)).putInt(~type).array();
        output.write(header);
        output.write(data);
        output.flush();
    }

    private static Packet receive(DataInputStream input) throws IOException {
        byte[] bytes = new byte[24];
        input.readFully(bytes);
        ByteBuffer header = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN);
        int type = header.getInt();
        int source = header.getInt();
        int target = header.getInt();
        int length = header.getInt();
        int expectedChecksum = header.getInt();
        if (header.getInt() != ~type || length < 0 || length > 4096) throw new IOException("Bad ADB packet");
        byte[] data = new byte[length];
        input.readFully(data);
        if (checksum(data) != expectedChecksum) throw new IOException("Bad ADB checksum");
        return new Packet(type, source, target, data);
    }

    private static int command(String name) {
        return ByteBuffer.wrap(name.getBytes(StandardCharsets.US_ASCII)).order(ByteOrder.LITTLE_ENDIAN).getInt();
    }

    private static int checksum(byte[] bytes) {
        int sum = 0;
        for (byte b : bytes) sum += b & 0xff;
        return sum;
    }

    private static final class Packet {
        final int type;
        final int source;
        final int target;
        final byte[] data;

        Packet(int type, int source, int target, byte[] data) {
            this.type = type;
            this.source = source;
            this.target = target;
            this.data = data;
        }
    }
}
